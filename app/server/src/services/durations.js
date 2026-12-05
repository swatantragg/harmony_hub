import { downloadResponse } from '../storage/drive.js';
import { isTimed, probeDuration } from '../util/media-duration.js';
import { driveReady, mapLimit } from './storage.js';

// ── Playing time for audio and video ────────────────────────────────────────
// Drive gives a duration for video it has processed and none for audio, so a
// folder of masters listed no times at all. A file without one is read here the
// first time somebody lists it: a few kilobytes from the start of it (and for a
// couple of formats the end), never the whole file, and the answer is kept.

/** At most this many files are read per request, so a big folder fills in a page at a time. */
export const PROBE_BATCH = 24;
const PROBE_CONCURRENCY = 3;
const PROBE_TIMEOUT_MS = 15_000;
/** A file that could not be read is not tried again for this long. */
const RETRY_AFTER_MS = 6 * 3600 * 1000;

export { isTimed };

/** Whether this file still needs reading. */
export function needsProbe(asset, now = Date.now()) {
  if (!asset || asset.durationSec != null || !isTimed(asset)) return false;
  if (asset.drive?.googleNative || !asset.drive?.fileId) return false;
  const tried = Date.parse(asset.durationProbe?.at ?? '');
  return !(Number.isFinite(tried) && now - tried < RETRY_AFTER_MS);
}

/**
 * Up to `length` bytes of a Drive file from `offset`. Stops reading as soon as
 * it has them, so a server that ignored the range would not mean downloading
 * a whole master.
 */
async function readRange(fileId, offset, length, signal) {
  if (length <= 0) return Buffer.alloc(0);
  const res = await downloadResponse(fileId, { range: `bytes=${offset}-${offset + length - 1}`, signal });
  const reader = res.body?.getReader();
  if (!reader) return null;
  if (res.status === 200 && offset > 0) {
    await reader.cancel().catch(() => {});
    return null;
  }
  const chunks = [];
  let got = 0;
  while (got < length) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
    got += value.length;
  }
  await reader.cancel().catch(() => {});
  return Buffer.concat(chunks).subarray(0, length);
}

/** Seconds of playing time for one file in Drive, or null. */
export async function probeAssetDuration(asset) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    return await probeDuration({
      size: Number(asset.drive?.sizeBytes) || 0,
      mimeType: asset.mimeType || asset.drive?.mimeType,
      name: asset.displayName,
      read: (offset, length) => readRange(asset.drive.fileId, offset, length, controller.signal),
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Stores a duration on a file. Whole seconds, like the ones Drive gives. */
export function setDuration(asset, seconds, method) {
  const at = new Date().toISOString();
  if (seconds == null || !Number.isFinite(seconds)) {
    asset.durationProbe = { at, ok: false, method };
    return null;
  }
  asset.durationSec = Math.round(seconds);
  asset.durationProbe = { at, ok: true, method };
  return asset.durationSec;
}

/**
 * Reads the files among these that have no duration yet. Returns what each
 * one now has (null when it has none), keyed by assetId.
 */
export async function fillDurations(assets, { probe = probeAssetDuration } = {}) {
  const out = {};
  const todo = [];
  for (const asset of assets) {
    if (asset.durationSec != null) out[asset.assetId] = asset.durationSec;
    else if (needsProbe(asset) && todo.length < PROBE_BATCH) todo.push(asset);
    else out[asset.assetId] = null;
  }
  if (!todo.length) return { durations: out, probed: 0 };
  if (!driveReady() && probe === probeAssetDuration) {
    for (const asset of todo) out[asset.assetId] = null;
    return { durations: out, probed: 0 };
  }
  await mapLimit(todo, PROBE_CONCURRENCY, async (asset) => {
    const seconds = await probe(asset).catch(() => null);
    out[asset.assetId] = setDuration(asset, seconds, 'HEADER');
  });
  return { durations: out, probed: todo.length };
}
