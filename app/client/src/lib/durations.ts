import { useEffect } from 'react';
import { create } from 'zustand';
import { api } from './api';
import type { Asset } from './types';

// ── Durations for file lists ────────────────────────────────────────────────
// Google Drive gives video a duration and audio none. A list asks the server
// for the ones it is missing; the server reads a few KB of each file once and
// keeps the answer, so this is only slow the first time a folder is opened.

/** Whether a file plays, so has a duration worth showing. Matches the server. */
export const isTimed = (a: Pick<Asset, 'family' | 'mimeType'>) =>
  a.family === 'Audio' || a.family === 'Video' || /^(audio|video)\//i.test(a.mimeType ?? '');

interface DurationState {
  /** assetId → seconds, or null when the server could not tell. */
  known: Record<string, number | null>;
  pending: Record<string, true>;
  set: (values: Record<string, number | null>) => void;
  start: (ids: string[]) => void;
  settle: (ids: string[]) => void;
}

export const useDurationStore = create<DurationState>((setState) => ({
  known: {},
  pending: {},
  set: (values) => setState((s) => ({ known: { ...s.known, ...values } })),
  start: (ids) => setState((s) => {
    const pending = { ...s.pending };
    for (const id of ids) pending[id] = true;
    return { pending };
  }),
  settle: (ids) => setState((s) => {
    const pending = { ...s.pending };
    for (const id of ids) delete pending[id];
    return { pending };
  }),
}));

/** The server reads at most this many per request. Matches PROBE_BATCH. */
const BATCH = 24;

let queue: string[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

async function flush() {
  timer = null;
  const store = useDurationStore.getState();
  while (queue.length) {
    const ids = queue.splice(0, BATCH);
    try {
      const r = await api<{ durations: Record<string, number | null> }>('/assets/durations', {
        method: 'POST',
        body: { assetIds: ids },
      });
      const values: Record<string, number | null> = {};
      for (const id of ids) values[id] = r.durations?.[id] ?? null;
      store.set(values);
    } catch {
      // Unanswered is the same as unknown: the column shows a dash.
      const values: Record<string, number | null> = {};
      for (const id of ids) values[id] = null;
      store.set(values);
    } finally {
      store.settle(ids);
    }
  }
}

/** Ask once for every file in these that plays and has no duration yet. */
export function requestDurations(assets: Asset[]) {
  const { known, pending, start } = useDurationStore.getState();
  const ids = assets
    .filter((a) => isTimed(a) && a.durationSec == null && !(a.assetId in known) && !pending[a.assetId])
    .map((a) => a.assetId);
  if (!ids.length) return;
  start(ids);
  queue.push(...ids);
  if (!timer) timer = setTimeout(() => { void flush(); }, 120);
}

/** Fills in the durations a list on screen is missing. */
export function useEnsureDurations(assets: Asset[]) {
  const key = assets.map((a) => a.assetId).join('|');
  useEffect(() => { requestDurations(assets); }, [key]);
}

/**
 * What to show for one file: its own duration, one filled in since, `undefined`
 * while it is being read, or null when it has none. Use it in a list that
 * calls useEnsureDurations, which is what answers the `undefined`.
 */
export function useDuration(asset: Asset): number | null | undefined {
  const known = useDurationStore((s) => s.known[asset.assetId]);
  if (asset.durationSec != null) return asset.durationSec;
  if (!isTimed(asset)) return null;
  // Not answered yet: the list that shows it has asked (useEnsureDurations).
  return known;
}

/** Tell the server how long a file is, once the player has loaded it. */
export function reportDuration(asset: Asset, seconds: number) {
  if (asset.durationSec != null || !isTimed(asset) || !Number.isFinite(seconds) || seconds <= 0) return;
  const { known, set } = useDurationStore.getState();
  if (known[asset.assetId] != null) return;
  set({ [asset.assetId]: Math.round(seconds) });
  void api(`/assets/${asset.assetId}/duration`, { method: 'POST', body: { durationSec: seconds } }).catch(() => {});
}
