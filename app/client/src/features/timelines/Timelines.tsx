import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, BadgeCheck, Check, CheckCircle2, Clapperboard, FileQuestion, Film, Folder, HelpCircle, Image as ImageIcon, Link2,
  Music2, RefreshCw, Search, Sparkles, TrendingUp, Undo2, X,
} from 'lucide-react';
import { api, qs } from '../../lib/api';
import { EmptyState, Modal, RowSkeletons, useToast } from '../../components/ui';
import { PageTitle } from '../../components/InfoTip';
import { useSession } from '../../app/session';
import { pluralise, relative } from '../../lib/format';
import { formatTime } from '../../lib/timecode';
import {
  METHOD_LABEL, STATE_TONE, rangesText,
  type FolderBrief, type LinkBrief, type MatchedRef, type TimelineDetail, type TimelineList, type TimelineState, type TimelineStats,
  type TimelineSummary, type TopUsage,
} from '../../lib/timelines';
import { AssetDrawer } from '../assets/AssetDrawer';
import { FilePicker } from './FilePicker';
import { FinishedVideo } from './FinishedVideo';
import { AttachButton, SourcePicker, StatsLine, choiceText } from './SourcePicker';

// ── Edit timelines ──────────────────────────────────────────────────────────
// The timelines editors send back with their edits. Each is read when it
// reaches Google Drive; here it is attached to the folders its files are in, or
// the link they went out on, and the files the library could not place are
// settled. From then on it counts under Used in edits on every file it used,
// and under Usage once the edit is set to final.

const FILTERS: { key: string; label: string; states: TimelineState[] | null }[] = [
  { key: 'all', label: 'All', states: null },
  { key: 'link', label: 'Needs a source', states: ['NEEDS_LINK'] },
  { key: 'decide', label: 'Needs a decision', states: ['NEEDS_ATTENTION'] },
  { key: 'counted', label: 'Counted', states: ['LINKED'] },
  { key: 'replaced', label: 'Older versions', states: ['SUPERSEDED'] },
  { key: 'unread', label: 'Cannot be read', states: ['UNSUPPORTED', 'UNREADABLE', 'TOO_LARGE', 'EMPTY', 'PENDING'] },
];

export function StateBadge({ state, label }: { state: TimelineState; label: string }) {
  return (
    <span className="badge" data-tone={STATE_TONE[state]}>
      <span className="dot" />
      {label}
    </span>
  );
}

export function Timelines() {
  const [params, setParams] = useSearchParams();
  // In the address, so "Most used" can be linked to and Back goes where it should.
  const tab: 'timelines' | 'top' = params.get('tab') === 'top' ? 'top' : 'timelines';
  const setTab = (next: 'timelines' | 'top') => {
    const p = new URLSearchParams(params);
    if (next === 'top') p.set('tab', 'top'); else p.delete('tab');
    setParams(p);
  };
  const [filter, setFilter] = useState('all');
  const [text, setText] = useState('');
  const open = params.get('open');
  const setOpen = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('open', id); else next.delete('open');
    setParams(next, { replace: true });
  };

  const { data, isLoading, error } = useQuery({
    queryKey: ['timelines'],
    queryFn: () => api<TimelineList>('/timelines'),
    refetchInterval: 60_000,
  });

  const rows = useMemo(() => {
    const states = FILTERS.find((f) => f.key === filter)?.states ?? null;
    const q = text.trim().toLowerCase();
    return (data?.data ?? []).filter((t) => (!states || states.includes(t.state))
      && (!q || `${t.displayName} ${t.sequenceName ?? ''} ${t.output?.name ?? ''} ${sourceNames(t).join(' ')}`.toLowerCase().includes(q)));
  }, [data, filter, text]);
  const countOf = (key: string) => {
    const states = FILTERS.find((f) => f.key === key)?.states;
    if (!states) return data?.total ?? 0;
    return states.reduce((n, s) => n + (data?.counts[s] ?? 0), 0);
  };

  return (
    <div className="page stack-5">
      <section className="stack-3">
        <div className="spread" style={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
          <PageTitle
            title="Edit timelines"
            className="t-display"
            style={{ fontSize: 'clamp(28px, 3.4vw, 40px)' }}
            info={(
              <>
                <p>
                  When an editor sends back an edit, put the timeline export beside the final video in Google
                  Drive. <Link to="/help?faq=export-timeline">How to export it, app by app</Link> is ready to
                  send to the editor.
                </p>
                <p>
                  Then say where its files came from: the folders they are in, or the share link they went out
                  on. The library finds each video, sound and picture the edit used among those files — not the
                  whole library — and the exact stretch used.
                </p>
                <p>
                  <b>Used in edits</b> counts every version. <b>Usage</b> counts the final ones: the Content
                  stage of the finished video, or of the timeline file, is Final approved or Published. Set v1
                  and v2 both to final, and that is two.
                </p>
              </>
            )}
          />
          <div className="seg" role="tablist" aria-label="What to show">
            <button role="tab" aria-selected={tab === 'timelines'} className={tab === 'timelines' ? 'on' : ''} onClick={() => setTab('timelines')}>
              <Clapperboard size={15} /> Timelines
            </button>
            <button role="tab" aria-selected={tab === 'top'} className={tab === 'top' ? 'on' : ''} onClick={() => setTab('top')}>
              <TrendingUp size={15} /> Most used
            </button>
          </div>
        </div>
      </section>

      {tab === 'top' ? <TopUsagePanel /> : (
        <>
          <section className="spread" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div className="wrap-gap" role="tablist" aria-label="Filter timelines">
              {FILTERS.map((f) => (
                <button key={f.key} role="tab" aria-selected={filter === f.key} className={`chip ${filter === f.key ? 'on' : ''}`} onClick={() => setFilter(f.key)}>
                  {f.label}
                  <span className="count">{countOf(f.key)}</span>
                </button>
              ))}
            </div>
            <div className="searchbar" style={{ maxWidth: 320, flex: '1 1 220px' }}>
              <Search size={16} color="var(--ink-3)" />
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Find by name, folder or link" aria-label="Search timelines" />
            </div>
          </section>

          {error && <div className="note danger"><span className="grow">{(error as Error).message}</span></div>}

          {isLoading ? <RowSkeletons n={5} /> : (data?.total ?? 0) === 0 ? (
            <EmptyState
              icon={<Clapperboard size={26} />}
              title="No edit timelines yet"
              body="Put an editor’s timeline export (XML, FCPXML, EDL or OTIO) in Google Drive beside the final video. It shows up here after the next sync."
            />
          ) : rows.length === 0 ? (
            <div className="t-small muted">Nothing matches.</div>
          ) : (
            <div className="panel timeline-list">
              {rows.map((t) => <TimelineRow key={t.assetId} t={t} onOpen={() => setOpen(t.assetId)} />)}
            </div>
          )}
        </>
      )}

      {open && <TimelineDialog assetId={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** The folders and links a timeline was cut from, by name. */
const sourceNames = (t: TimelineSummary) => [...(t.folders ?? []).map((f) => f.name), ...t.links.map((l) => l.name)];

function TimelineRow({ t, onOpen }: { t: TimelineSummary; onOpen: () => void }) {
  return (
    <button type="button" className="timeline-row" onClick={onOpen}>
      <span className="timeline-icon"><Clapperboard size={17} /></span>
      <span className="timeline-main">
        <span className="timeline-name">{t.displayName}</span>
        <span className="t-small muted">
          {[t.kindLabel, t.refCount ? pluralise(t.refCount, 'source file') : null, t.arrivedAt ? `arrived ${relative(t.arrivedAt)}` : null]
            .filter(Boolean).join(' · ')}
        </span>
        {t.hasSources && (
          <span className="t-small timeline-links">
            {t.folders?.length ? <Folder size={12} /> : <Link2 size={12} />} {sourceNames(t).join(', ')}
          </span>
        )}
      </span>
      <span className="timeline-side">
        {t.final && <span className="badge" data-tone="ok"><BadgeCheck size={12} /> Final</span>}
        {t.stats && t.state !== 'SUPERSEDED' && (
          <span className="t-small muted">{t.stats.matched}/{t.stats.total - t.stats.external - t.stats.ignored} found</span>
        )}
        <StateBadge state={t.state} label={t.stateLabel} />
      </span>
    </button>
  );
}

// ── One timeline ────────────────────────────────────────────────────────────

function TimelineDialog({ assetId, onClose }: { assetId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const can = useSession((s) => s.can);
  const canEdit = can('asset:edit');
  const [picking, setPicking] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const key = ['timeline', assetId];
  const { data, isLoading, error } = useQuery({ queryKey: key, queryFn: () => api<TimelineDetail>(`/timelines/${assetId}`) });

  const settle = (next: TimelineDetail) => {
    qc.setQueryData(key, next);
    void qc.invalidateQueries({ queryKey: ['timelines'] });
    void qc.invalidateQueries({ queryKey: ['timeline-counts'] });
    void qc.invalidateQueries({ queryKey: ['usage'] });
  };
  const fail = (err: unknown) => toast({ kind: 'danger', title: 'That did not work', body: (err as Error).message });

  const resolve = useMutation({
    mutationFn: (body: { key: string; action: string; assetId?: string }) => api<TimelineDetail>(`/timelines/${assetId}/resolutions`, { method: 'PUT', body }),
    onSuccess: settle,
    onError: fail,
  });
  const deliverable = useMutation({
    mutationFn: (replaces: string | null) => api<TimelineDetail>(`/timelines/${assetId}/deliverable`, { method: 'PUT', body: { replaces } }),
    onSuccess: settle,
    onError: fail,
  });
  const rescan = useMutation({
    mutationFn: () => api<TimelineDetail>(`/timelines/${assetId}/scan`, { method: 'POST' }),
    onSuccess: (next) => { settle(next); toast({ kind: 'ok', title: 'Read again from Google Drive' }); },
    onError: fail,
  });

  const t = data?.timeline;
  const refs = data?.refs ?? data?.preview?.refs ?? null;
  const previewing = !data?.refs && Boolean(data?.preview);
  const picked = data?.suggestions?.pick ?? { folderIds: [], shareIds: [] };

  return (
    <Modal
      title={t?.displayName ?? 'Edit timeline'}
      subtitle={t ? [t.kindLabel, t.sequenceName ? `sequence “${t.sequenceName}”` : null, data?.fps ? `${data.fps} fps` : null].filter(Boolean).join(' · ') : undefined}
      onClose={onClose}
      width="cover"
      headExtra={t && <StateBadge state={t.state} label={t.stateLabel} />}
      footer={(
        <div className="spread" style={{ width: '100%', flexWrap: 'wrap', gap: 8 }}>
          <div className="row-tight">
            <button className="btn btn-ghost btn-sm" onClick={() => setViewing(assetId)}><Film size={13} /> Open the file</button>
            {canEdit && (
              <button className="btn btn-ghost btn-sm" disabled={rescan.isPending} onClick={() => rescan.mutate()} title="Read the timeline from Google Drive again">
                <RefreshCw size={13} className={rescan.isPending ? 'spin' : undefined} /> Read again
              </button>
            )}
          </div>
          <button className="btn btn-secondary" onClick={onClose}>Done</button>
        </div>
      )}
    >
      {isLoading || !data || !t ? (error ? <div className="note danger">{(error as Error).message}</div> : <RowSkeletons n={6} />) : (
        <div className="stack-5">
          {t.problem && (
            <div className="note danger"><AlertTriangle size={16} /><div>{t.problem}</div></div>
          )}

          {t.state === 'SUPERSEDED' && (
            <div className="note neutral">
              <Undo2 size={16} />
              <div>There is a later version of this edit. This one still counts under Used in edits, and under Usage if it is final.</div>
            </div>
          )}

          {t.problem == null && (
            <section className="stack-3">
              <div className="spread" style={{ flexWrap: 'wrap', gap: 8 }}>
                <h3 className="t-h3">Cut from</h3>
                {canEdit && (
                  <button className="btn btn-secondary btn-sm" onClick={() => setPicking(true)}>
                    <Folder size={13} /> {t.hasSources ? 'Change source' : 'Choose source'}
                  </button>
                )}
              </div>
              {t.hasSources ? (
                <div className="wrap-gap">
                  {(t.folders ?? []).map((f) => <FolderChip key={f.folderId} folder={f} />)}
                  {t.links.map((l) => <LinkChip key={l.shareId} link={l} />)}
                  {t.linkedByName && <span className="t-small muted">attached {relative(t.linkedAt)} · {t.linkedByName}</span>}
                </div>
              ) : data.suggestions && picked.folderIds.length + picked.shareIds.length > 0 ? (
                <div className="note indigo">
                  <Sparkles size={16} />
                  <div className="grow">
                    <b>Probably from:</b>{' '}
                    {[
                      ...data.suggestions.folders.filter((f) => picked.folderIds.includes(f.folderId)).map((f) => f.name),
                      ...data.suggestions.links.filter((l) => picked.shareIds.includes(l.shareId)).map((l) => l.name),
                    ].join(', ')}
                    {' '}— {data.preview?.stats.matched ?? 0} of {data.suggestions.totalRefs} files found there. The files below show what attaching gives.
                    {canEdit && (
                      <div className="row-tight" style={{ marginTop: 8, flexWrap: 'wrap' }}>
                        <AttachButton assetId={assetId} choice={picked} suggested onDone={settle} label={`Attach ${choiceText(picked)}`} />
                        <button className="btn btn-secondary btn-sm" onClick={() => setPicking(true)}>Choose others</button>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="note warn">
                  <HelpCircle size={16} />
                  <div className="grow">
                    No folder or share link holds files named like the ones this edit uses. Choose the folders by hand: files the editor renamed are then found by their length.
                    {canEdit && (
                      <div style={{ marginTop: 8 }}>
                        <button className="btn btn-secondary btn-sm" onClick={() => setPicking(true)}><Folder size={13} /> Choose source</button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          {refs && (
            <section className="stack-3">
              <div className="spread" style={{ flexWrap: 'wrap', gap: 8 }}>
                <h3 className="t-h3">
                  Files it uses {previewing && <span className="muted t-small">· preview, not saved</span>}
                </h3>
                {(data.stats ?? data.preview?.stats) && <StatsLine stats={(data.stats ?? data.preview?.stats) as TimelineStats} />}
              </div>
              <div className="panel">
                {refs.map((r) => (
                  <RefRow
                    key={r.key}
                    r={r}
                    canDecide={canEdit && !previewing}
                    busy={resolve.isPending}
                    onDecide={(action, id) => resolve.mutate({ key: r.key, action, ...(id ? { assetId: id } : {}) })}
                    onOpen={(id) => setViewing(id)}
                  />
                ))}
              </div>
            </section>
          )}

          {t.problem == null && (
            <section className="grid-2 timeline-extras">
              <FinishedVideo detail={data} canEdit={canEdit} onChange={settle} />
              <div className="stack-2">
                <h3 className="t-h3">Versions of this edit</h3>
                <p className="t-small muted" style={{ margin: 0 }}>
                  Each version counts once under Used in edits, and once under Usage when it is final.
                  {data.deliverableManual ? ' Set by hand.' : ' Worked out from the names.'}
                </p>
                {data.versions.length > 1 && (
                  <ul className="version-list">
                    {data.versions.map((v) => (
                      <li key={v.assetId} className={v.assetId === assetId ? 'on' : ''}>
                        {v.current ? <CheckCircle2 size={13} color="var(--ok)" /> : <Undo2 size={13} />}
                        <span className="grow">{v.name}</span>
                        <span className="t-small muted">{v.final ? 'final' : v.current ? 'newest' : 'older'}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {canEdit && (
                  <select
                    className="input"
                    value=""
                    disabled={deliverable.isPending}
                    onChange={(e) => { if (e.target.value) deliverable.mutate(e.target.value === '__own' ? null : e.target.value); }}
                    aria-label="Which edit this is a version of"
                  >
                    <option value="">Change…</option>
                    <option value="auto">Decide from the names</option>
                    <option value="__own">This is an edit of its own</option>
                    {data.otherTimelines.map((o) => (
                      <option key={o.assetId} value={o.assetId}>This replaces {o.name}{o.sameName ? ' (same name)' : ''}</option>
                    ))}
                  </select>
                )}
              </div>
            </section>
          )}
        </div>
      )}
      {picking && data && (
        <SourcePicker
          detail={data}
          onClose={() => setPicking(false)}
          onDetail={settle}
          onDone={(next) => { settle(next); setPicking(false); }}
        />
      )}
      {viewing && <AssetDrawer assetId={viewing} onClose={() => setViewing(null)} />}
    </Modal>
  );
}

function FolderChip({ folder }: { folder: FolderBrief }) {
  return (
    <span className="chip chip-static" title={folder.path}>
      <Folder size={13} /> {folder.name}
      {folder.missing && <span className="count">gone</span>}
    </span>
  );
}

function LinkChip({ link }: { link: LinkBrief }) {
  return (
    <span className="chip chip-static" title={link.recipients.length ? `Shared with ${link.recipients.join(', ')}` : undefined}>
      <Link2 size={13} /> {link.name}
      {!link.live && <span className="count">{link.revoked ? 'revoked' : 'expired'}</span>}
    </span>
  );
}

const STATUS_TEXT: Record<MatchedRef['status'], string> = {
  matched: 'Found',
  ambiguous: 'Which one?',
  unmatched: 'Not found',
  external: 'From outside',
  ignored: 'Not counted',
};

function RefRow({
  r, canDecide, busy, onDecide, onOpen,
}: {
  r: MatchedRef; canDecide: boolean; busy: boolean;
  onDecide: (action: 'asset' | 'external' | 'ignore' | 'clear', assetId?: string) => void;
  onOpen: (assetId: string) => void;
}) {
  const [finding, setFinding] = useState(false);
  const decided = r.method === 'manual' || r.status === 'external' || r.status === 'ignored';
  return (
    <div className={`ref-row ${r.status}`}>
      <span className="ref-icon">
        {r.status === 'matched' ? <Check size={15} /> : r.status === 'ambiguous' ? <HelpCircle size={15} /> : r.status === 'unmatched' ? <FileQuestion size={15} /> : <X size={15} />}
      </span>
      <div className="ref-main">
        <div className="row-tight" style={{ flexWrap: 'wrap' }}>
          <span className="ref-name">{r.name}</span>
          <span className={`ref-status ${r.status}`}>{STATUS_TEXT[r.status]}</span>
          {r.mediaDurationSec != null && <span className="t-small muted">{formatTime(r.mediaDurationSec)} long</span>}
        </div>
        {r.status === 'matched' && r.sourceAssetId && (
          <div className="t-small">
            is <button type="button" className="link-btn" onClick={() => onOpen(r.sourceAssetId as string)}>{r.sourceName}</button>
            {r.method && <span className="muted"> · by {METHOD_LABEL[r.method] ?? r.method}</span>}
            {r.inLinks === false && <span className="muted"> · not in the chosen folders or links</span>}
            {r.still && <span className="muted"> · picture</span>}
            {r.rangeKnown && r.ranges?.length ? <span className="t-mono muted"> · {rangesText(r.ranges)}</span> : null}
          </div>
        )}
        {r.note && <div className="t-small muted">{r.note}</div>}
        {r.rangeProblem && <div className="t-small" style={{ color: 'var(--warn-ink)' }}>{r.rangeProblem}</div>}
        {r.status === 'ambiguous' && canDecide && (
          <div className="wrap-gap" style={{ marginTop: 6 }}>
            {(r.candidates ?? []).map((c) => (
              <button
                key={c.assetId}
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={busy}
                onClick={() => onDecide('asset', c.assetId)}
                title={c.linkNames?.length ? `On ${c.linkNames.join(', ')}` : undefined}
              >
                {c.name}{c.durationSec != null ? ` · ${formatTime(c.durationSec)}` : ''}
                {c.folderName ? <span className="muted"> · in {c.folderName}</span> : null}
              </button>
            ))}
          </div>
        )}
        {r.status === 'unmatched' && canDecide && (r.suggestions?.length ?? 0) > 0 && (
          <div className="wrap-gap" style={{ marginTop: 6 }}>
            <span className="t-small muted">In the library, by {r.suggestions?.[0].why}:</span>
            {(r.suggestions ?? []).map((s) => (
              <button key={s.assetId} type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => onDecide('asset', s.assetId)}>
                {s.name}{s.folderName ? <span className="muted"> · in {s.folderName}</span> : null}
              </button>
            ))}
          </div>
        )}
        {finding && canDecide && (
          <FilePicker
            label="Find the file it means"
            busy={busy}
            onPick={(a) => { setFinding(false); onDecide('asset', a.assetId); }}
            onCancel={() => setFinding(false)}
          />
        )}
      </div>
      {canDecide && (
        <div className="ref-actions">
          {!decided && r.status !== 'matched' && !finding && (
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setFinding(true)} title="Find the file in the library by name">
              <Search size={13} /> Pick the file
            </button>
          )}
          {decided ? (
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onDecide('clear')} title="Let the library match it again">
              <Undo2 size={13} /> Undo
            </button>
          ) : (
            <>
              {r.status !== 'matched' && (
                <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onDecide('external')} title="Stock footage, music or anything that never came from the library">
                  From outside
                </button>
              )}
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onDecide('ignore')} title="Leave it out of the counts">
                Don&rsquo;t count
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ── Most used ───────────────────────────────────────────────────────────────

const KINDS: { key: string; label: string; icon: typeof Film | null }[] = [
  { key: '', label: 'Everything', icon: null },
  { key: 'Video', label: 'Videos', icon: Film },
  { key: 'Audio', label: 'Audio', icon: Music2 },
  { key: 'Image', label: 'Images', icon: ImageIcon },
];

function TopUsagePanel() {
  const [viewing, setViewing] = useState<string | null>(null);
  const [kind, setKind] = useState('');
  const { data, isLoading } = useQuery({
    queryKey: ['usage', 'top', kind],
    queryFn: () => api<TopUsage>(`/usage/top${qs({ family: kind })}`),
  });
  return (
    <div className="stack-4">
      <div className="wrap-gap" role="tablist" aria-label="Kind of file">
        {KINDS.map(({ key, label, icon: Icon }) => (
          <button key={key} type="button" role="tab" aria-selected={kind === key} className={`chip ${kind === key ? 'on' : ''}`} onClick={() => setKind(key)}>
            {Icon && <Icon size={13} />} {label}
          </button>
        ))}
      </div>
      {isLoading ? <RowSkeletons n={6} /> : !data?.files.length ? (
        <EmptyState
          icon={<TrendingUp size={26} />}
          title="Nothing counted yet"
          body="Once a timeline is attached to its folders or links, every file it uses is counted here."
        />
      ) : (
        <div className="grid-2 usage-top">
          <section className="stack-3">
            <h2 className="t-h2">Most used files</h2>
            <div className="panel">
              {data.files.map((f, i) => (
                <button key={f.assetId} type="button" className="top-row" onClick={() => setViewing(f.assetId)}>
                  <span className="top-rank">{i + 1}</span>
                  <span className="grow">{f.name}</span>
                  <span className="t-small muted top-counts">
                    <b>{f.usage} final</b> · {pluralise(f.edits, 'edit')}{f.still ? '' : ` · ${formatTime(f.usedSec)} used`}
                  </span>
                </button>
              ))}
            </div>
          </section>
          {kind !== 'Image' && (
            <section className="stack-3">
              <h2 className="t-h2">Most used time stamps</h2>
              <div className="panel">
                {data.chapters.length === 0 && <div className="panel-body t-small muted">No time stamp has been used yet.</div>}
                {data.chapters.map((c, i) => (
                  <button key={`${c.assetId}-${c.id}`} type="button" className="top-row" onClick={() => setViewing(c.assetId)}>
                    <span className="top-rank">{i + 1}</span>
                    <span className="grow">
                      {c.title} <span className="t-small muted">· {c.fileName} · {formatTime(c.startSec)}–{formatTime(c.endSec)}</span>
                    </span>
                    <span className="t-small muted top-counts"><b>{c.usage} final</b> · {pluralise(c.edits, 'edit')}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
      {viewing && <AssetDrawer assetId={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}
