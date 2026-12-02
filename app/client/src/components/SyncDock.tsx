import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { CircleCheck, CircleAlert, RefreshCw, X, History, Inbox } from 'lucide-react';
import {
  describePhase, describeSync, elapsedLabel, useElapsedSince, useSyncStore,
} from '../lib/sync';

const AUTO_HIDE_MS = 9000;

/**
 * The bottom-right popup for a sync somebody asked for — from the top bar,
 * Storage health or Review. It stays for as long as the sync runs, saying what
 * the server is doing and for how long, then says what came of it: what
 * changed, or that nothing had, or what went wrong. A result hides itself after
 * a few seconds; a failure stays until it is closed.
 */
export function SyncDock() {
  const {
    status, visible, full, startedAt, finishedAt, progress, summary, error, start, dismiss, openHistory,
  } = useSyncStore();
  const running = status === 'running';
  const seconds = useElapsedSince(startedAt, running);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (status !== 'done' || !visible) return undefined;
    const t = window.setTimeout(dismiss, AUTO_HIDE_MS);
    return () => window.clearTimeout(t);
  }, [status, visible, finishedAt, dismiss]);

  if (!visible || status === 'idle') return null;

  const waiting = (summary?.review?.files ?? 0) + (summary?.review?.folders ?? 0);
  const took = startedAt && finishedAt ? elapsedLabel(Math.max(0, Math.round((finishedAt - startedAt) / 1000))) : null;

  return (
    <div className={`sync-dock ${status}`} role="status" aria-live="polite">
      <div className="sync-dock-icon">
        {running && <RefreshCw size={18} className="spin" />}
        {status === 'done' && <CircleCheck size={18} />}
        {status === 'error' && <CircleAlert size={18} />}
      </div>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="sync-dock-title">
          {running && (
            <>
              {full ? 'Reading all of Google Drive' : 'Syncing with Google Drive'}
              <span className="sync-dock-time">{elapsedLabel(seconds)}</span>
            </>
          )}
          {status === 'done' && (summary && summary.changed > 0 ? 'Synced with Google Drive' : 'Already up to date')}
          {status === 'error' && 'The sync did not finish'}
        </div>
        <div className="sync-dock-body">
          {running && describePhase(progress, full)}
          {status === 'done' && summary && (
            <>
              {describeSync(summary)}
              {took && <span className="muted"> · took {took}</span>}
            </>
          )}
          {status === 'error' && error}
        </div>
        {running && <div className="sync-dock-bar" aria-hidden><i /></div>}
        {status !== 'running' && (
          <div className="row-tight" style={{ marginTop: 9, flexWrap: 'wrap' }}>
            {status === 'done' && waiting > 0 && location.pathname !== '/review' && (
              <button className="btn btn-primary btn-sm" onClick={() => { dismiss(); navigate('/review'); }}>
                <Inbox size={13} /> Review {waiting}
              </button>
            )}
            {status === 'done' && summary && summary.changed > 0 && (
              <button className="btn btn-secondary btn-sm" onClick={() => { dismiss(); openHistory(true); }}>
                <History size={13} /> What changed
              </button>
            )}
            {status === 'error' && (
              <button className="btn btn-secondary btn-sm" onClick={() => { void start({ full }); }}>
                <RefreshCw size={13} /> Try again
              </button>
            )}
          </div>
        )}
      </div>
      {/* Stays put while the sync runs: it is the only sign the press did anything. */}
      {!running && (
        <button className="btn btn-ghost btn-icon" onClick={dismiss} aria-label="Close" title="Close">
          <X size={14} />
        </button>
      )}
    </div>
  );
}
