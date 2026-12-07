import { useEffect, useMemo, useRef, useState } from 'react';
import type { ClipboardEvent, KeyboardEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, Check, ClipboardPaste, Clock, Copy, Crosshair, Download, Loader2, Pause, Pencil, Play, Plus, Trash2, X,
} from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { ConfirmDialog, Modal, useToast } from '../../components/ui';
import { InfoTip } from '../../components/InfoTip';
import { useSession } from '../../app/session';
import { useDurationStore } from '../../lib/durations';
import {
  CHAPTER_TITLE_MAX, chapterIssue, chapterLine, formatTime, ms, parseChapterList, parseTime,
} from '../../lib/timecode';
import type { ChapterField } from '../../lib/timecode';
import { bytes } from '../../lib/format';
import type { Asset, Chapter, ClipJob } from '../../lib/types';
import { saveFrom } from './assetActions';

/** How long a stretch lasts, said plainly: "27 s", "3 min 05 s". */
function span(seconds: number): string {
  const s = ms(seconds);
  if (s < 60) return `${Number.isInteger(s) ? s : s.toFixed(s < 10 ? 2 : 1)} s`;
  const m = Math.floor(s / 60);
  const rest = Math.round(s - m * 60);
  return `${m} min ${String(rest).padStart(2, '0')} s`;
}

/** Seek, once the player knows enough to; then play. */
function playFrom(media: HTMLMediaElement, at: number) {
  const go = () => {
    media.currentTime = at;
    const started = media.play();
    if (started) started.catch(() => {});
  };
  if (media.readyState >= 1) go();
  else media.addEventListener('loadedmetadata', go, { once: true });
}

/** Onto the clipboard, with the old way for a browser that will not. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    area.remove();
    return ok;
  }
}

type Draft = { title: string; start: string; end: string };
const EMPTY: Draft = { title: '', start: '', end: '' };
const FORMAT_EXAMPLE = '0:00 : 0:18.5 - Intro';

/**
 * Time stamps: named stretches of an audio or video file, written start, end,
 * name — "0:00 : 0:18.5 - Intro". Click one and the player plays just that
 * stretch and stops at its end; its download button cuts that stretch out of
 * the file, exactly, to save on its own. The whole list copies as text in the
 * same form, and a list in that form (or "0:00 Intro" lines) pastes back in.
 */
export function Chapters({ asset, media }: { asset: Asset; media: HTMLMediaElement | null }) {
  const qc = useQueryClient();
  const toast = useToast();
  const can = useSession((s) => s.can);
  const canEdit = can('asset:edit');
  const canDownload = can('asset:download')
    && ['AVAILABLE', 'MISMATCH', 'UNVERIFIED'].includes(asset.availability.status);
  const chapters = asset.chapters ?? [];
  const kind = asset.family === 'Video' ? 'video' : 'audio';

  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [tried, setTried] = useState(false);
  const [touched, setTouched] = useState<Record<ChapterField, boolean>>({ title: false, start: false, end: false });
  const [removing, setRemoving] = useState<Chapter | null>(null);
  const [pasting, setPasting] = useState<string | null>(null);
  const [active, setActive] = useState<Chapter | null>(null);
  const [paused, setPaused] = useState(true);
  const [jobs, setJobs] = useState<Record<string, ClipJob | { status: 'starting' }>>({});
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  // The player's own reading of the length — exact, and there as soon as it
  // has loaded, even for a file Drive gave no duration for.
  const [mediaLength, setMediaLength] = useState<number | null>(null);
  useEffect(() => {
    if (!media) { setMediaLength(null); return undefined; }
    const read = () => setMediaLength(Number.isFinite(media.duration) && media.duration > 0 ? media.duration : null);
    read();
    media.addEventListener('loadedmetadata', read);
    media.addEventListener('durationchange', read);
    return () => {
      media.removeEventListener('loadedmetadata', read);
      media.removeEventListener('durationchange', read);
    };
  }, [media]);
  const probed = useDurationStore((s) => s.known[asset.assetId]);
  const length = mediaLength
    ?? (asset.durationSec && asset.durationSec > 0 ? asset.durationSec : null)
    ?? (probed && probed > 0 ? probed : null);

  // Playing a chapter: stop on its last moment. Checked every frame, not on
  // "timeupdate" (four times a second), so it stops within a frame of the end.
  useEffect(() => {
    if (!media) { setActive(null); return undefined; }
    const onPlay = () => setPaused(false);
    const onPause = () => setPaused(true);
    setPaused(media.paused);
    media.addEventListener('play', onPlay);
    media.addEventListener('pause', onPause);
    return () => {
      media.removeEventListener('play', onPlay);
      media.removeEventListener('pause', onPause);
    };
  }, [media]);

  useEffect(() => {
    if (!media || !active) return undefined;
    let frame = 0;
    const tick = () => {
      if (media.currentTime >= active.endSec - 0.005) {
        media.pause();
        setActive(null);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    // Dragged somewhere else in the player: no longer playing this chapter.
    const onSeeked = () => {
      if (media.currentTime < active.startSec - 0.25 || media.currentTime > active.endSec + 0.25) setActive(null);
    };
    frame = requestAnimationFrame(tick);
    media.addEventListener('seeked', onSeeked);
    return () => {
      cancelAnimationFrame(frame);
      media.removeEventListener('seeked', onSeeked);
    };
  }, [media, active]);

  const play = (c: Chapter) => {
    if (!media) return;
    if (active?.id === c.id && !media.paused) { media.pause(); return; }
    if (active?.id === c.id && media.paused && media.currentTime >= c.startSec && media.currentTime < c.endSec - 0.05) {
      const resumed = media.play();
      if (resumed) resumed.catch(() => {});
      return;
    }
    setActive(c);
    playFrom(media, c.startSec);
  };

  const store = (list: Chapter[]) => {
    qc.setQueryData<Asset>(['asset', asset.assetId], (prev) => (prev ? { ...prev, chapters: list } : prev));
    void qc.invalidateQueries({ queryKey: ['asset', asset.assetId] });
  };

  // What the player read goes along, so the server holds a chapter to it even
  // when it has no length for the file yet.
  const seen: Record<string, number> = mediaLength ? { mediaDurationSec: mediaLength } : {};

  const save = useMutation({
    mutationFn: (d: Draft & { id?: string | null }) => api<{ chapters: Chapter[] }>(
      d.id ? `/assets/${asset.assetId}/chapters/${d.id}` : `/assets/${asset.assetId}/chapters`,
      {
        method: d.id ? 'PATCH' : 'POST',
        body: { title: d.title.trim(), startSec: parseTime(d.start), endSec: parseTime(d.end), ...seen },
      },
    ),
    onSuccess: (r, d) => {
      store(r.chapters);
      toast({
        kind: 'ok',
        title: d.id ? 'Time stamp updated' : 'Time stamp added',
        body: chapterLine({ title: d.title.trim(), startSec: parseTime(d.start) ?? 0, endSec: parseTime(d.end) ?? 0 }),
      });
      cancel();
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not save the time stamp', body: e.message }),
  });

  const remove = useMutation({
    mutationFn: (c: Chapter) => api<{ chapters: Chapter[] }>(`/assets/${asset.assetId}/chapters/${c.id}`, { method: 'DELETE' }),
    onSuccess: (r, c) => {
      store(r.chapters);
      if (active?.id === c.id) setActive(null);
      toast({ kind: 'ok', title: 'Time stamp removed', body: c.title });
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not remove the time stamp', body: e.message }),
  });

  // Cut on the server, watched until it is ready, then saved like any download.
  const download = async (c: Chapter) => {
    const current = jobs[c.id];
    if (current && current.status !== 'ready' && current.status !== 'failed') return;
    setJobs((j) => ({ ...j, [c.id]: { status: 'starting' } }));
    try {
      let job = await api<ClipJob>(`/assets/${asset.assetId}/chapters/${c.id}/clip`, { method: 'POST' });
      while (alive.current && (job.status === 'queued' || job.status === 'running')) {
        setJobs((j) => ({ ...j, [c.id]: job }));
        await new Promise((r) => { setTimeout(r, 700); });
        job = await api<ClipJob>(`/assets/${asset.assetId}/clips/${job.jobId}`);
      }
      if (!alive.current) return;
      setJobs((j) => ({ ...j, [c.id]: job }));
      if (job.status === 'ready' && job.url) {
        saveFrom(job.url, job.filename);
        toast({
          kind: 'ok',
          title: 'Chapter downloaded',
          body: `${job.filename}${job.sizeBytes ? ` · ${bytes(job.sizeBytes)}` : ''}`,
        });
      } else {
        toast({ kind: 'danger', title: 'Could not cut the chapter', body: job.error ?? 'Try again in a moment.' });
      }
    } catch (e) {
      if (!alive.current) return;
      setJobs((j) => {
        const next = { ...j };
        delete next[c.id];
        return next;
      });
      toast({ kind: 'danger', title: 'Could not cut the chapter', body: (e as ApiError).message });
    }
  };

  const copyAll = async () => {
    const text = chapters.map(chapterLine).join('\n');
    const ok = await copyText(text);
    toast(ok
      ? { kind: 'ok', title: `Copied ${chapters.length} time stamp${chapters.length === 1 ? '' : 's'}`, body: 'Paste them in a message to share, or into another file’s Paste list.' }
      : { kind: 'danger', title: 'Could not copy', body: 'This browser refused the clipboard. Select the times and copy them by hand.' });
  };

  const resetForm = () => {
    setTried(false);
    setTouched({ title: false, start: false, end: false });
  };
  const startEdit = (c: Chapter) => {
    setAdding(false);
    setEditingId(c.id);
    resetForm();
    setDraft({ title: c.title, start: formatTime(c.startSec), end: formatTime(c.endSec) });
  };
  const startAdd = () => {
    setEditingId(null);
    resetForm();
    const now = media ? ms(media.currentTime) : 0;
    setDraft({ title: '', start: formatTime(now), end: '' });
    setAdding(true);
  };
  function cancel() { setAdding(false); setEditingId(null); setDraft(EMPTY); resetForm(); }

  const issue = chapterIssue(draft, length, kind);
  // Past the end of the file, or an end before the start: said as soon as it
  // is typed. A time half written, or a missing name, waits for Add or for
  // leaving the box.
  const shown = issue && (issue.live || tried || touched[issue.field]) ? issue : null;
  const submit = () => {
    setTried(true);
    if (issue) return;
    save.mutate({ ...draft, id: editingId });
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') submit();
    if (e.key === 'Escape') { e.stopPropagation(); cancel(); }
  };
  // A line in the list form pasted into the form fills all three boxes; a
  // whole list opens Paste list with it.
  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!text) return;
    const rows = parseChapterList(text, length, kind);
    const lines = text.split(/\r?\n/).filter((l) => l.trim()).length;
    if (lines > 1 && !editingId && canEdit) {
      e.preventDefault();
      setPasting(text);
      return;
    }
    // One line with both times ("0:10 : 0:20 - Hook"): all three boxes at once.
    const [row] = rows;
    const times = text.match(/\d+:\d{1,2}(?::\d{1,2})?(?:\.\d+)?/g) ?? [];
    if (lines === 1 && row && times.length >= 2 && row.startSec != null && row.endSec != null) {
      e.preventDefault();
      const { startSec, endSec, title } = row;
      setDraft((d) => ({ title: title || d.title, start: formatTime(startSec), end: formatTime(endSec) }));
    }
  };

  const timeBox = (key: 'start' | 'end') => (
    <div className="chapter-time">
      <label className="t-small" htmlFor={`chapter-${key}`}>{key === 'start' ? 'Start at' : 'End at'}</label>
      <div className="row-tight">
        <input
          id={`chapter-${key}`}
          className={`input t-mono ${shown?.field === key ? 'invalid' : ''}`}
          value={draft[key]}
          placeholder="m:ss.ms"
          inputMode="decimal"
          spellCheck={false}
          aria-invalid={shown?.field === key}
          aria-describedby={shown?.field === key ? 'chapter-problem' : undefined}
          autoFocus={key === 'end' && !editingId}
          onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
          onBlur={() => setTouched((t) => ({ ...t, [key]: Boolean(draft[key].trim()) || t[key] }))}
          onKeyDown={onKey}
          onPaste={onPaste}
        />
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={!media}
          title={media ? `Use where the player is now (${formatTime(ms(media.currentTime))})` : 'The player is still loading'}
          onClick={() => media && setDraft((d) => ({ ...d, [key]: formatTime(ms(media.currentTime)) }))}
        >
          <Crosshair size={13} /> Now
        </button>
      </div>
    </div>
  );

  const form = (
    <div className="chapter-form" role="group" aria-label={editingId ? 'Edit time stamp' : 'New time stamp'}>
      <div className="chapter-fields">
        {timeBox('start')}
        <span className="chapter-sep" aria-hidden>:</span>
        {timeBox('end')}
        <span className="chapter-sep" aria-hidden>-</span>
        <div className="chapter-time chapter-name">
          <label className="t-small" htmlFor="chapter-title">Chapter name</label>
          <input
            id="chapter-title"
            className={`input ${shown?.field === 'title' ? 'invalid' : ''}`}
            value={draft.title}
            maxLength={CHAPTER_TITLE_MAX}
            placeholder="e.g. Chorus, Interview, Drone shot"
            aria-label="Chapter name"
            aria-invalid={shown?.field === 'title'}
            autoFocus={Boolean(editingId)}
            onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
            onBlur={() => setTouched((t) => ({ ...t, title: Boolean(draft.title.trim()) || t.title }))}
            onKeyDown={onKey}
            onPaste={onPaste}
          />
        </div>
      </div>
      <div className="spread chapter-form-foot">
        <div className="t-small muted">
          {length ? <>This {kind === 'video' ? 'video' : 'recording'} is <span className="t-mono">{formatTime(length)}</span> long.</> : 'Length not known yet — play it once.'}
        </div>
        <div className="row-tight" style={{ justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={cancel}><X size={13} /> Cancel</button>
          <button type="button" className="btn btn-primary btn-sm" disabled={save.isPending} onClick={submit}>
            {save.isPending ? <Loader2 size={13} /> : <Check size={13} />} {editingId ? 'Save time stamp' : 'Add time stamp'}
          </button>
        </div>
      </div>
      {shown && (
        <div id="chapter-problem" className="hint chapter-problem" role="alert">
          <AlertTriangle size={13} /> {shown.message}
        </div>
      )}
    </div>
  );

  return (
    <section className="chapters" aria-label="Time stamps">
      <div className="spread chapters-head">
        <div className="row-tight">
          <Clock size={14} />
          <span className="eyebrow">Time stamps</span>
          {chapters.length > 0 && <span className="t-small">{chapters.length}</span>}
          <InfoTip label="About time stamps" className="sm" size={12}>
            <p>
              Name a stretch of this {kind === 'video' ? 'video' : 'recording'} — a chorus, an interview,
              a shot — by where it starts and ends. Click it to play just that stretch; the download
              button beside it saves only that part, cut exactly at the times given.
            </p>
            <p>
              Each is written start, end, name: <span className="t-mono">{FORMAT_EXAMPLE}</span>. Times
              are 1:23, 1:23.5 or 1:02:03. “Now” takes the moment the player is at.
            </p>
            <p>
              Copy all puts the list on the clipboard in that form, to share. Paste list takes a list
              in the same form — or “0:00 Intro” lines, as in a YouTube description — and adds them all.
            </p>
          </InfoTip>
        </div>
        <div className="row-tight chapters-tools">
          {chapters.length > 0 && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void copyAll()} title="Copy every time stamp as text, to share">
              <Copy size={13} /> Copy all
            </button>
          )}
          {canEdit && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPasting('')} title={`Add several at once from lines like “${FORMAT_EXAMPLE}”`}>
              <ClipboardPaste size={13} /> Paste list
            </button>
          )}
          {canEdit && !adding && !editingId && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={startAdd}>
              <Plus size={13} /> Add time stamp
            </button>
          )}
        </div>
      </div>

      {adding && form}

      {chapters.length === 0 && !adding && (
        <div className="t-small muted">
          No time stamps yet.{canEdit ? ' Add one to jump straight to a moment, or to download just that part.' : ''}
        </div>
      )}

      {chapters.length > 0 && (
        <ol className="chapter-list">
          {chapters.map((c) => {
            const job = jobs[c.id];
            const busy = job && (job.status === 'starting' || job.status === 'queued' || job.status === 'running');
            const pct = job && 'progress' in job ? Math.round(job.progress * 100) : 0;
            const on = active?.id === c.id;
            if (editingId === c.id) return <li key={c.id} className="chapter-row editing">{form}</li>;
            return (
              <li key={c.id} className={`chapter-row ${on ? 'on' : ''}`}>
                <button
                  type="button"
                  className="chapter-play"
                  onClick={() => play(c)}
                  disabled={!media}
                  title={media ? `Play ${c.title} (${formatTime(c.startSec)} – ${formatTime(c.endSec)})` : 'The player is still loading'}
                  aria-label={`${on && !paused ? 'Pause' : 'Play'} ${c.title}`}
                >
                  <span className="chapter-icon">{on && !paused ? <Pause size={14} /> : <Play size={14} />}</span>
                  <span className="chapter-main">
                    <span className="chapter-line">
                      <span className="chapter-span t-mono">{formatTime(c.startSec)} : {formatTime(c.endSec)}</span>
                      <span className="chapter-dash" aria-hidden> - </span>
                      <span className="chapter-title">{c.title}</span>
                    </span>
                    <span className="t-small muted">{span(c.endSec - c.startSec)}</span>
                  </span>
                </button>
                <div className="chapter-actions">
                  {can('asset:download') && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={!canDownload || Boolean(busy)}
                      onClick={() => void download(c)}
                      title={canDownload ? `Download just ${c.title}` : 'The file is not available to download right now'}
                      aria-label={`Download ${c.title}`}
                    >
                      {busy ? <Loader2 size={13} /> : <Download size={13} />}
                      {busy ? (job.status === 'queued' ? 'Waiting…' : `Cutting ${pct}%`) : 'Download'}
                    </button>
                  )}
                  {canEdit && (
                    <>
                      <button type="button" className="btn btn-ghost btn-icon" onClick={() => startEdit(c)} aria-label={`Edit ${c.title}`} title="Edit">
                        <Pencil size={14} />
                      </button>
                      <button type="button" className="btn btn-ghost btn-icon" onClick={() => setRemoving(c)} aria-label={`Remove ${c.title}`} title="Remove">
                        <Trash2 size={14} />
                      </button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {removing && (
        <ConfirmDialog
          title="Remove this time stamp?"
          body={<>“{removing.title}” ({formatTime(removing.startSec)} – {formatTime(removing.endSec)}) comes off the file. The file itself is not touched.</>}
          confirmLabel="Remove"
          onConfirm={() => remove.mutate(removing)}
          onClose={() => setRemoving(null)}
        />
      )}
      {pasting != null && (
        <PasteChapters
          asset={asset}
          initial={pasting}
          length={length}
          kind={kind}
          extra={seen}
          onDone={(list) => { store(list); setPasting(null); }}
          onClose={() => setPasting(null)}
        />
      )}
    </section>
  );
}

/** Several time stamps at once, from text in the list form. */
function PasteChapters({
  asset, initial, length, kind, extra, onDone, onClose,
}: {
  asset: Asset;
  initial: string;
  length: number | null;
  kind: 'audio' | 'video';
  extra: Record<string, number>;
  onDone: (list: Chapter[]) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const [text, setText] = useState(initial);
  const rows = useMemo(() => parseChapterList(text, length, kind), [text, length, kind]);
  const bad = rows.filter((r) => r.problem);
  const good = rows.filter((r) => !r.problem);

  const add = useMutation({
    mutationFn: () => api<{ added: number; skipped: number; chapters: Chapter[] }>(`/assets/${asset.assetId}/chapters/bulk`, {
      method: 'POST',
      body: { chapters: good.map((r) => ({ title: r.title, startSec: r.startSec, endSec: r.endSec })), ...extra },
    }),
    onSuccess: (r) => {
      onDone(r.chapters);
      toast({
        kind: 'ok',
        title: r.added ? `Added ${r.added} time stamp${r.added === 1 ? '' : 's'}` : 'Nothing new to add',
        body: r.skipped ? `${r.skipped} ${r.skipped === 1 ? 'was' : 'were'} already on the file.` : asset.displayName,
      });
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not add the time stamps', body: e.message }),
  });

  return (
    <Modal
      title="Paste time stamps"
      subtitle={asset.displayName}
      onClose={onClose}
      info={<p>One a line, start, end, name: <span className="t-mono">{FORMAT_EXAMPLE}</span>. Lines with only a start (<span className="t-mono">0:00 Intro</span>) end where the next one starts, the last at the end of the file.</p>}
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={add.isPending || good.length === 0 || bad.length > 0}
            onClick={() => add.mutate()}
          >
            {add.isPending ? <Loader2 size={14} /> : <Check size={14} />}
            {` Add ${good.length || ''} time stamp${good.length === 1 ? '' : 's'}`}
          </button>
        </>
      )}
    >
      <div className="stack-3">
        <textarea
          className="input t-mono chapter-paste"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={8}
          spellCheck={false}
          autoFocus
          aria-label="Time stamps, one a line"
          placeholder={`${FORMAT_EXAMPLE}\n0:42 : 1:03.25 - Hook\n2:08 : 2:31 - Bridge`}
        />
        <div className="t-small muted">
          {length ? <>This {kind === 'video' ? 'video' : 'recording'} is <span className="t-mono">{formatTime(length)}</span> long. </> : null}
          {rows.length === 0 ? 'Nothing pasted yet.' : `${good.length} ready${bad.length ? `, ${bad.length} to fix` : ''}.`}
        </div>
        {rows.length > 0 && (
          <ol className="chapter-preview" aria-label="What will be added">
            {rows.map((r) => (
              <li key={r.line} className={r.problem ? 'bad' : 'ok'}>
                {r.problem ? <AlertTriangle size={13} /> : <Check size={13} />}
                <span className="t-mono">
                  {r.startSec != null && r.endSec != null && !r.problem
                    ? chapterLine({ title: r.title, startSec: r.startSec, endSec: r.endSec })
                    : r.text}
                </span>
                {r.problem && <span className="chapter-preview-problem">Line {r.line}: {r.problem}</span>}
              </li>
            ))}
          </ol>
        )}
      </div>
    </Modal>
  );
}
