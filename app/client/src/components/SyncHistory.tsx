import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  RefreshCw, X, ChevronDown, ChevronUp, FileText, Folder as FolderIcon, Loader2, AlertTriangle,
} from 'lucide-react';
import { api } from '../lib/api';
import { bytes, date, relative } from '../lib/format';
import {
  describeSync, elapsedLabel, useDriveSync, useSyncStore,
} from '../lib/sync';
import type { SyncHistoryItem, SyncRun, SyncStatus } from '../lib/sync';
import { InfoTip } from './InfoTip';

const KIND: Record<SyncHistoryItem['kind'], { label: string; tone: string }> = {
  ADDED: { label: 'Added', tone: 'ok' },
  RENAMED: { label: 'Renamed', tone: 'info' },
  MOVED: { label: 'Moved', tone: 'info' },
  CONTENT: { label: 'Replaced', tone: 'info' },
  RESTORED: { label: 'Restored', tone: 'ok' },
  TRASHED: { label: 'In the bin', tone: 'warn' },
  MISSING: { label: 'Gone from Drive', tone: 'danger' },
  DELETED: { label: 'Deleted in Drive', tone: 'danger' },
  MOVED_OUT: { label: 'Moved out', tone: 'warn' },
  REMOVED: { label: 'Removed', tone: 'warn' },
  MERGED: { label: 'Duplicate removed', tone: 'info' },
};

const TRIGGER: Record<string, string> = {
  manual: 'Asked for',
  scheduled: 'Automatic',
  'page-load': 'Automatic',
  lazy: 'Automatic',
  reconcile: 'Nightly check',
  import: 'Import',
};

function itemDetail(item: SyncHistoryItem): string | null {
  const q = (v: string | number | null | undefined) => `“${v ?? '—'}”`;
  if (item.kind === 'RENAMED') return `from ${q(item.from)}`;
  if (item.kind === 'MOVED') return `${q(item.from)} → ${q(item.to)}`;
  if (item.kind === 'MERGED') return `kept as ${q(item.to)}`;
  if (item.kind === 'ADDED' && item.to) return `in ${q(item.to)}${item.sizeBytes ? ` · ${bytes(item.sizeBytes)}` : ''}`;
  if (item.kind === 'CONTENT' && typeof item.from === 'number' && typeof item.to === 'number') {
    return `${bytes(item.from)} → ${bytes(item.to)}`;
  }
  return item.detail ?? null;
}

function ItemRow({ item, onNavigate }: { item: SyncHistoryItem; onNavigate: () => void }) {
  const kind = KIND[item.kind] ?? { label: item.kind, tone: 'info' };
  const Icon = item.entity === 'folder' ? FolderIcon : FileText;
  const to = item.id ? (item.entity === 'folder' ? `/folders/${item.id}` : `/?asset=${encodeURIComponent(item.id)}`) : null;
  const detail = itemDetail(item);
  return (
    <li className="sync-item">
      <Icon size={13} className="sync-item-icon" />
      <span className={`sync-kind ${kind.tone}`}>{kind.label}</span>
      <span className="grow" style={{ minWidth: 0 }}>
        {to ? <Link to={to} onClick={onNavigate} className="sync-item-name">{item.name ?? 'Untitled'}</Link>
          : <span className="sync-item-name">{item.name ?? 'Untitled'}</span>}
        {detail && <span className="sync-item-detail"> {detail}</span>}
      </span>
    </li>
  );
}

function RunRow({ run, onNavigate }: { run: SyncRun; onNavigate: () => void }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const full = useQuery({
    queryKey: ['sync-history', run._id],
    queryFn: () => api<SyncRun>(`/admin/storage/sync/history/${encodeURIComponent(run._id)}`),
    enabled: open && all,
  });
  const items = all && full.data ? full.data.items : run.items;
  const shown = items.length;
  const stored = Math.min(run.itemsTotal, 500);
  const who = run.trigger === 'manual' ? (run.userName ? `Asked for by ${run.userName}` : 'Asked for') : TRIGGER[run.trigger] ?? 'Automatic';

  return (
    <li className={`sync-run ${run.error ? 'failed' : ''}`}>
      <button className="sync-run-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="grow" style={{ minWidth: 0 }}>
          <span className="sync-run-when" title={date(run.finishedAt, true)}>{relative(run.finishedAt)}</span>
          <span className="sync-run-meta">
            {who} · {run.mode === 'full' ? 'whole Drive' : 'changes only'} · {elapsedLabel(Math.round(run.durationMs / 1000))}
          </span>
          <span className="sync-run-summary">
            {run.error
              ? <><AlertTriangle size={12} style={{ verticalAlign: -1 }} /> {run.error}</>
              : run.changed > 0 ? describeSync(run) : 'Nothing had changed.'}
          </span>
        </span>
        {run.itemsTotal > 0 && (open ? <ChevronUp size={15} /> : <ChevronDown size={15} />)}
      </button>
      {open && run.itemsTotal > 0 && (
        <div className="sync-run-items">
          <ul>
            {items.map((item, i) => <ItemRow key={`${item.id ?? item.name}-${item.kind}-${i}`} item={item} onNavigate={onNavigate} />)}
          </ul>
          {!all && run.itemsTotal > shown && (
            <button className="btn btn-ghost btn-sm" onClick={() => setAll(true)}>
              Show all {stored.toLocaleString()}{run.itemsTotal > stored ? ` of ${run.itemsTotal.toLocaleString()}` : ''}
            </button>
          )}
          {all && full.isLoading && <div className="t-small"><Loader2 size={12} className="spin" /> Loading…</div>}
          {all && full.data && run.itemsTotal > full.data.items.length && (
            <div className="t-small">
              The first {full.data.items.length.toLocaleString()} are kept for each sync; this one touched {run.itemsTotal.toLocaleString()}.
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * Behind "Last synced …" in the top bar: every sync that changed something, and
 * every one somebody asked for, with the files and folders it touched.
 */
export function SyncHistoryPanel({ status }: { status: SyncStatus | undefined }) {
  const open = useSyncStore((s) => s.historyOpen);
  const openHistory = useSyncStore((s) => s.openHistory);
  const sync = useDriveSync();
  const runs = useQuery({
    queryKey: ['sync-history'],
    queryFn: () => api<{ data: SyncRun[] }>('/admin/storage/sync/history?limit=25'),
    enabled: open,
    refetchInterval: open ? 30_000 : false,
  });

  if (!open) return null;
  const close = () => openHistory(false);

  return (
    <div className="panel sync-history" role="dialog" aria-label="Sync history">
      <div className="panel-head spread">
        <span className="t-h3 row-tight">
          Sync with Google Drive
          <InfoTip label="About syncing" className="sm" size={12}>
            <p>Checked automatically every {Math.round((status?.intervalSec ?? 120) / 60) || 1} min.</p>
            <p>Listed here: every sync that brought something in, and every one somebody asked for, with the files and folders it touched.</p>
          </InfoTip>
        </span>
        <button className="btn btn-ghost btn-icon" onClick={close} aria-label="Close"><X size={15} /></button>
      </div>
      <div className="sync-history-status">
        <div className="grow t-small">
          {status?.lastSyncedAt
            ? <>Last synced <b title={date(status.lastSyncedAt, true)}>{relative(status.lastSyncedAt)}</b>{status.lastMode ? ` (${status.lastMode === 'full' ? 'whole Drive' : 'changes only'})` : ''}.</>
            : 'Not synced since the server started.'}
          {status?.lastError && <div style={{ color: 'var(--danger)', marginTop: 4 }}>Last attempt failed: {status.lastError}</div>}
        </div>
        <button className="btn btn-secondary btn-sm" onClick={() => sync.mutate(false)} disabled={sync.isPending}>
          <RefreshCw size={13} className={sync.isPending ? 'spin' : undefined} />
          {sync.isPending ? sync.elapsed : 'Sync now'}
        </button>
      </div>
      <div className="sync-history-list">
        {runs.isLoading && <div className="t-small" style={{ padding: 16 }}><Loader2 size={13} className="spin" /> Loading the history…</div>}
        {runs.error && <div className="t-small" style={{ padding: 16, color: 'var(--danger)' }}>{(runs.error as Error).message}</div>}
        {runs.data && runs.data.data.length === 0 && (
          <div className="t-small" style={{ padding: 16 }}>
            No sync has changed anything yet.
          </div>
        )}
        {runs.data && runs.data.data.length > 0 && (
          <ul>
            {runs.data.data.map((run) => <RunRow key={run._id} run={run} onNavigate={close} />)}
          </ul>
        )}
      </div>
    </div>
  );
}
