import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { BadgeCheck, Clapperboard, Loader2, Search } from 'lucide-react';
import { api } from '../../lib/api';
import { InfoTip } from '../../components/InfoTip';
import { useToast } from '../../components/ui';
import type { TimelineDetail } from '../../lib/timelines';
import { FilePicker } from './FilePicker';

/**
 * The video that came of a timeline, and whether the edit is final.
 *
 * Final is a content stage, the one Edit file sets: "Final approved assets",
 * or "Published / used assets" — on the video, or on the timeline file itself.
 * It is what turns "used in an edit" into Usage on every file the edit used.
 */
export function FinishedVideo({
  detail, canEdit, onChange,
}: { detail: TimelineDetail; canEdit: boolean; onChange: (next: TimelineDetail) => void }) {
  const id = detail.timeline.assetId;
  const toast = useToast();
  const [searching, setSearching] = useState(false);
  const fail = (err: unknown) => toast({ kind: 'danger', title: 'That did not work', body: (err as Error).message });
  const choose = useMutation({
    mutationFn: (assetId: string | null) => api<TimelineDetail>(`/timelines/${id}/output`, { method: 'PUT', body: { assetId } }),
    onSuccess: (next) => { setSearching(false); onChange(next); },
    onError: fail,
  });
  const setFinal = useMutation({
    mutationFn: (final: boolean) => api<TimelineDetail>(`/timelines/${id}/final`, { method: 'PUT', body: { final } }),
    onSuccess: (next, final) => {
      onChange(next);
      toast(final
        ? { kind: 'ok', title: 'Set to final', body: next.timeline.hasSources ? 'Usage went up by one on every file this edit used.' : 'Choose its source, and every file it used gains one Usage.' }
        : { kind: 'info', title: 'Not final any more', body: 'It still counts under Used in edits.' });
    },
    onError: fail,
  });
  const busy = choose.isPending || setFinal.isPending;
  const video = detail.output;
  const final = detail.timeline.final ?? Boolean(video?.final);
  /** Kept final by a video that is gone: only choosing another, or restoring it, changes that. */
  const owns = detail.timeline.ownsOutput !== false;
  const fixed = Boolean(owns && video?.deleted && video.final);
  const counted = detail.timeline.hasSources ? 'counted in Usage' : 'counts in Usage once its source is chosen';
  const standing = !final
    ? video?.final && !owns ? 'Counted for the newer version it came from, not for this one' : `Not final yet — ${detail.timeline.hasSources ? 'counted in Used in edits only' : 'not counted until its source is chosen'}`
    : owns && video?.final ? `Final — ${counted}` : `Final by the timeline file’s Content stage — ${counted}`;
  // What arrived with the timeline is offered without a search; a file it uses is not its result.
  const used = new Set((detail.refs ?? detail.preview?.refs ?? []).map((r) => r.sourceAssetId).filter(Boolean));
  const near = detail.deliveryFiles.filter((f) => f.family === 'Video' && f.assetId !== video?.assetId && !used.has(f.assetId)).slice(0, 4);

  const finalButton = (
    <button type="button" className={`btn btn-sm ${final ? 'btn-ghost' : 'btn-primary'}`} disabled={busy} onClick={() => setFinal.mutate(!final)}>
      {setFinal.isPending ? <Loader2 size={13} className="spin" /> : !final && <BadgeCheck size={13} />}
      {final ? 'Not final' : 'Set as final'}
    </button>
  );

  return (
    <section className="stack-2 finished-video">
      <div className="row-tight">
        <h3 className="t-h3">The finished video</h3>
        <InfoTip label="About the finished video" className="sm" size={12}>
          <p>The video this timeline became. Set it to final once it is approved: every video, audio file and picture it used then gains one Usage.</p>
          <p>Final is a Content stage — Final approved, or Published. Setting that with ⋮ → Edit file, on this video or on the timeline file, does the same.</p>
        </InfoTip>
      </div>

      {video ? (
        <div className="finished-row">
          <Clapperboard size={17} />
          <span className="grow finished-name">
            <b>{video.name ?? 'A video that is gone'}</b>
            <span className="t-small muted">
              {standing}
              {video.deleted ? ' · deleted from the library, still counted' : ''}
            </span>
          </span>
          {final && <span className="badge" data-tone="ok"><BadgeCheck size={13} /> Final</span>}
          {canEdit && (
            <span className="row-tight" style={{ flexWrap: 'wrap' }}>
              {!fixed && finalButton}
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setSearching(true)}>Change</button>
            </span>
          )}
        </div>
      ) : (
        <div className="finished-row">
          <Clapperboard size={17} />
          <span className="grow finished-name">
            <b>Not chosen</b>
            <span className="t-small muted">{standing}</span>
          </span>
          {final && <span className="badge" data-tone="ok"><BadgeCheck size={13} /> Final</span>}
          {canEdit && finalButton}
        </div>
      )}

      {canEdit && !searching && !video && (
        <div className="wrap-gap">
          {near.map((f) => (
            <button key={f.assetId} type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => choose.mutate(f.assetId)}>
              {f.name}
            </button>
          ))}
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setSearching(true)}>
            <Search size={13} /> Choose the video
          </button>
        </div>
      )}
      {searching && (
        <>
          <FilePicker
            label="Find the finished video"
            family="Video"
            startWith={video ? '' : detail.timeline.displayName.replace(/\.[a-z0-9]{1,8}$/i, '')}
            busy={busy}
            onPick={(a) => choose.mutate(a.assetId)}
            onCancel={() => setSearching(false)}
          />
          {video && (
            <button type="button" className="link-btn t-small" disabled={busy} onClick={() => choose.mutate(null)}>
              This timeline has no finished video here
            </button>
          )}
        </>
      )}
    </section>
  );
}
