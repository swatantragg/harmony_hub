import { useCallback, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { api, ApiError } from './api';
import { queryClient } from '../app/queryClient';

/**
 * The library is served from the catalogue, not from Drive. Files are added in
 * Google Drive — drive.google.com, the desktop client, a phone — and this asks
 * the server to pull in whatever changed there, so it shows up here without
 * waiting for the background timer.
 */
export interface SyncSummary {
  runId?: string;
  mode: 'full' | 'incremental' | 'skipped';
  changed: number;
  adopted: number;
  durationMs: number;
  startedAt?: string;
  finishedAt?: string;
  counts: SyncCounts;
  /** Rows this pass left waiting for a person: new from Drive, or changed there. */
  review?: { files: number; folders: number; changedFiles: number; changedFolders: number };
  scanned?: { files: number; folders: number };
}

export interface SyncCounts {
  foldersAdopted: number;
  filesAdopted: number;
  renamed: number;
  refiled: number;
  foldersRenamed: number;
  foldersRefiled: number;
  trashed: number;
  missing: number;
  movedOut?: number;
  restored: number;
  undeleted?: number;
  contentChanged: number;
  foldersTrashed?: number;
  foldersRemoved?: number;
  foldersRestored?: number;
  /** The catalogue tidying itself to match Drive — not changes anybody made there. */
  foldersMerged?: number;
  filesMerged?: number;
  foldersNotInDrive?: number;
  foldersRelinked?: number;
  filesRelinked?: number;
  foldersRevived?: number;
}

/** What the server is doing in the run in flight. */
export interface SyncProgress {
  runId: string;
  phase: 'starting' | 'changes' | 'walking' | 'arrivals' | 'applying' | 'checking' | 'saving';
  startedAt: string;
  trigger: string;
  mode: string;
  files?: number;
  folders?: number;
  pages?: number;
  removed?: number;
  arriving?: number;
  checking?: number;
}

/** GET /admin/storage/sync */
export interface SyncStatus {
  running: boolean;
  enabled: boolean;
  intervalSec: number;
  staleAfterSec: number;
  fullEveryHours?: number;
  lastFinishedAt: string | null;
  lastSyncedAt: string | null;
  lastMode: 'full' | 'incremental' | null;
  lastError: string | null;
  lastTrigger: string | null;
  currentRunId: string | null;
  lastFinishedRunId: string | null;
  lastSummary: SyncSummary | null;
  progress: SyncProgress | null;
  driveReady: boolean;
}

/** One entry in GET /admin/storage/sync/history. */
export interface SyncHistoryItem {
  entity: 'file' | 'folder';
  kind: 'ADDED' | 'RENAMED' | 'MOVED' | 'CONTENT' | 'TRASHED' | 'MISSING' | 'MOVED_OUT' | 'RESTORED' | 'DELETED' | 'REMOVED' | 'MERGED';
  id: string | null;
  name: string | null;
  from?: string | number | null;
  to?: string | number | null;
  detail?: string;
  sizeBytes?: number;
}

export interface SyncRun {
  _id: string;
  runId: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  trigger: string;
  mode: string;
  userId: string;
  userName: string | null;
  error: string | null;
  counts: SyncCounts;
  changed: number;
  review: SyncSummary['review'] | null;
  scanned: { files: number; folders: number } | null;
  items: SyncHistoryItem[];
  itemsTotal: number;
}

export const syncStatus = () => api<SyncStatus>('/admin/storage/sync');

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function describeSync(s: Pick<SyncSummary, 'counts'>): string {
  const c = s.counts;
  const bits: string[] = [];
  if (c.filesAdopted) bits.push(`${plural(c.filesAdopted, 'new file')} added`);
  if (c.foldersAdopted) bits.push(`${plural(c.foldersAdopted, 'new folder')} added`);
  if (c.renamed + c.foldersRenamed) bits.push(`${plural(c.renamed + c.foldersRenamed, 'rename')} followed`);
  if (c.refiled + c.foldersRefiled) bits.push(`${plural(c.refiled + c.foldersRefiled, 'move')} followed`);
  if (c.restored + (c.undeleted ?? 0)) bits.push(`${plural(c.restored + (c.undeleted ?? 0), 'file')} back from the trash`);
  if (c.foldersRestored) bits.push(`${plural(c.foldersRestored, 'folder')} back in the library`);
  if (c.trashed) bits.push(`${plural(c.trashed, 'file')} now in the Drive trash`);
  if (c.foldersTrashed) bits.push(`${plural(c.foldersTrashed, 'folder')} now in the Drive trash`);
  if (c.missing) bits.push(`${plural(c.missing, 'file')} no longer in Drive`);
  if (c.movedOut) bits.push(`${plural(c.movedOut, 'file')} moved out of the library`);
  if (c.foldersRemoved) bits.push(`${plural(c.foldersRemoved, 'folder')} deleted or moved out of the library`);
  if (c.contentChanged) bits.push(`${plural(c.contentChanged, 'file')} replaced in Drive`);
  // Tidying: the library putting itself right, said after what changed in Drive.
  const merged = (c.foldersMerged ?? 0) + (c.filesMerged ?? 0);
  if (merged) bits.push(`${plural(merged, 'duplicate entry', 'duplicate entries')} removed`);
  if (c.foldersNotInDrive) bits.push(`${plural(c.foldersNotInDrive, 'folder')} that ${c.foldersNotInDrive === 1 ? 'was' : 'were'} never in Drive removed`);
  const relinked = (c.foldersRelinked ?? 0) + (c.filesRelinked ?? 0);
  if (relinked) bits.push(`${plural(relinked, 'item')} put back where Drive has ${relinked === 1 ? 'it' : 'them'}`);
  if (c.foldersRevived) bits.push(`${plural(c.foldersRevived, 'folder')} still in Drive put back on the lists`);
  return bits.length ? `${bits.join(', ')}.` : 'Everything here already matches Google Drive.';
}

/** What the run in flight is doing, in words. */
export function describePhase(p: SyncProgress | null, full: boolean): string {
  const n = (v: number | undefined) => (v ?? 0).toLocaleString();
  if (!p) return full ? 'Asking Google Drive for the whole library…' : 'Asking Google Drive what changed…';
  switch (p.phase) {
    case 'changes':
      return p.files != null || p.folders != null
        ? `Google Drive reported ${n((p.files ?? 0) + (p.folders ?? 0) + (p.removed ?? 0))} change${(p.files ?? 0) + (p.folders ?? 0) + (p.removed ?? 0) === 1 ? '' : 's'}`
        : 'Asking Google Drive what changed…';
    case 'walking':
      return `Reading the whole Drive — ${n(p.folders)} folders and ${n(p.files)} files so far`;
    case 'arrivals':
      return `Listing what is inside ${plural(p.arriving ?? 0, 'folder')} that arrived`;
    case 'applying':
      return 'Updating the library';
    case 'checking':
      return `Checking ${plural(p.checking ?? 0, 'file')} Drive no longer lists`;
    case 'saving':
      return 'Saving';
    default:
      return 'Starting…';
  }
}

/** `4s`, then `1m 04s`. Short enough to sit inside a button. */
export function elapsedLabel(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  return `${m}m ${String(seconds % 60).padStart(2, '0')}s`;
}

// ── One sync, shared by every button ───────────────────────────────────────
// The top bar, Storage health and Review each had their own copy of "is a sync
// running", so pressing one said nothing about the others — and the top bar's
// said nothing at all unless something had changed: a quick pass that found
// nothing flashed the spinner for half a second and showed no result, and a
// failed one was swallowed. Now there is one run, one popup, and every button
// shows the same state.

type Status = 'idle' | 'running' | 'done' | 'error';

interface SyncStore {
  status: Status;
  /** Whether the bottom-right popup is showing — false for a silent run. */
  visible: boolean;
  full: boolean;
  startedAt: number | null;
  finishedAt: number | null;
  runId: string | null;
  progress: SyncProgress | null;
  summary: SyncSummary | null;
  error: string | null;
  /** When this tab last saw a run finish cleanly. */
  lastSyncedAt: string | null;
  historyOpen: boolean;
  start: (opts?: { full?: boolean; silent?: boolean }) => Promise<SyncSummary | null>;
  dismiss: () => void;
  openHistory: (open?: boolean) => void;
}

const sleep = (ms: number) => new Promise((r) => { setTimeout(r, ms); });

let current: Promise<SyncSummary | null> | null = null;

export const useSyncStore = create<SyncStore>((set, get) => ({
  status: 'idle',
  visible: false,
  full: false,
  startedAt: null,
  finishedAt: null,
  runId: null,
  progress: null,
  summary: null,
  error: null,
  lastSyncedAt: null,
  historyOpen: false,

  start: ({ full = false, silent = false } = {}) => {
    // Already running: a button pressed now joins it, and shows the popup.
    if (current) {
      if (!silent) set({ visible: true });
      return current;
    }
    set({
      status: 'running', visible: !silent, full, startedAt: Date.now(), finishedAt: null,
      runId: null, progress: null, summary: null, error: null,
    });
    current = run(full, set, get).finally(() => { current = null; });
    return current;
  },

  dismiss: () => {
    if (get().status === 'running') set({ visible: false });
    else set({ visible: false, status: 'idle' });
  },

  openHistory: (open = true) => set({ historyOpen: open }),
}));

type Set = (patch: Partial<SyncStore>) => void;
type Get = () => SyncStore;

async function run(full: boolean, set: Set, get: Get): Promise<SyncSummary | null> {
  const fail = (message: string) => {
    set({ status: 'error', error: message, finishedAt: Date.now(), progress: null });
    queryClient.invalidateQueries({ queryKey: ['drive-sync'] });
    return null;
  };
  const succeed = (summary: SyncSummary) => {
    set({
      status: 'done', summary, finishedAt: Date.now(), progress: null,
      lastSyncedAt: summary.finishedAt ?? new Date().toISOString(),
    });
    if (summary.changed > 0) queryClient.invalidateQueries();
    else queryClient.invalidateQueries({ queryKey: ['drive-sync'] });
    queryClient.invalidateQueries({ queryKey: ['sync-history'] });
    return summary;
  };

  let runId: string | null;
  try {
    const started = await api<{ runId: string | null; state?: SyncStatus } & Partial<SyncSummary>>(
      '/admin/storage/sync', { method: 'POST', body: { full, wait: false } },
    );
    // A server from before 6.1 waits and answers with the summary itself.
    if (started.counts) return succeed(started as SyncSummary);
    runId = started.runId ?? null;
    set({ runId, progress: started.state?.progress ?? null });
  } catch (err) {
    return fail(err instanceof ApiError ? err.message || err.title : (err as Error).message);
  }

  // Poll until the server says this run is over. Quickly while somebody is
  // watching the popup, gently while the run is a silent one.
  let misses = 0;
  let unknown = 0;
  const deadline = Date.now() + 45 * 60_000;
  while (Date.now() < deadline) {
    await sleep(get().visible ? 900 : 2500);
    let state: SyncStatus;
    try {
      state = await syncStatus();
      misses = 0;
    } catch {
      misses += 1;
      if (misses >= 15) return fail('Lost contact with the server. The sync may still finish on its own — check again in a minute.');
      continue;
    }

    if (state.progress && (!runId || state.progress.runId === runId)) set({ progress: state.progress });

    const finished = runId ? state.lastFinishedRunId === runId : !state.running;
    if (finished) {
      if (state.lastSummary && (!runId || state.lastSummary.runId === runId) && !state.lastError) {
        return succeed(state.lastSummary);
      }
      return fail(state.lastError ?? 'The sync stopped without saying why.');
    }

    // The run is neither in flight nor finished here: the server restarted
    // under it, or the request reached another instance.
    if (runId && state.currentRunId !== runId) {
      unknown += 1;
      if (unknown >= 4) return fail('The server restarted during the sync. It runs again by itself every couple of minutes — or press sync to check now.');
    } else {
      unknown = 0;
    }
  }
  return fail('The sync is taking unusually long. It carries on in the background; the popup will not wait for it.');
}

/** Seconds since `since`, ticking once a second while `active`. */
export function useElapsedSince(since: number | null, active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active, since]);
  return since ? Math.max(0, Math.floor((now - since) / 1000)) : 0;
}

/**
 * A button's view of the shared sync. `mutate(full)` starts one — or joins the
 * one running — and opens the popup in the bottom-right corner.
 */
export function useDriveSync() {
  const status = useSyncStore((s) => s.status);
  const startedAt = useSyncStore((s) => s.startedAt);
  const error = useSyncStore((s) => s.error);
  const lastSyncedAt = useSyncStore((s) => s.lastSyncedAt);
  const start = useSyncStore((s) => s.start);
  const isPending = status === 'running';
  const elapsedSec = useElapsedSince(startedAt, isPending);

  const mutate = useCallback((full?: boolean) => { void start({ full: full === true }); }, [start]);

  return {
    mutate,
    isPending,
    error,
    /** How long the run in flight has been going. 0 when nothing is running. */
    elapsedSec: isPending ? elapsedSec : 0,
    elapsed: elapsedLabel(isPending ? elapsedSec : 0),
    /** When this tab last saw a sync finish. */
    lastSyncedAt,
  };
}

/**
 * Syncs when the tab comes back to the foreground. Someone who adds a file in
 * the Drive tab and switches back here expects to see it, and a plain reload is
 * not the only way people return to the app. Silent: no popup, and a button
 * pressed meanwhile joins it rather than being disabled by it.
 */
export function useSyncOnFocus({ minGapMs = 30_000 } = {}) {
  const last = useRef(0);
  const start = useSyncStore((s) => s.start);
  const fire = useCallback(() => {
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - last.current < minGapMs) return;
    last.current = Date.now();
    void start({ silent: true });
  }, [start, minGapMs]);

  useEffect(() => {
    window.addEventListener('focus', fire);
    document.addEventListener('visibilitychange', fire);
    return () => {
      window.removeEventListener('focus', fire);
      document.removeEventListener('visibilitychange', fire);
    };
  }, [fire]);
}
