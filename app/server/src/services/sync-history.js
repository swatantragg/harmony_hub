import { models } from '../db/models.js';
import { db } from '../db.js';

// ── Sync history ────────────────────────────────────────────────────────────
// "Last synced 2 minutes ago" is only useful if somebody can ask "and what did
// it do?". Each run that changed something — and every run somebody asked for
// by hand, even when it found nothing — is written here with the files and
// folders it touched, so the answer is a list of names, not a tally.
//
// Straight to MongoDB rather than through the in-memory working set: history
// is append-only, read a page at a time, and has no business being loaded at
// boot. Mongo's TTL monitor prunes it.

const KEEP_DAYS = 90;
const LIST_ITEMS = 25;

const id = (startedAt) => `sync_${Date.parse(startedAt) || Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

/** Writes one run. Never throws: history must not fail the sync it describes. */
export async function recordRun(run) {
  const user = run.userId && run.userId !== 'system' ? db.users.find((u) => u._id === run.userId) : null;
  const row = {
    _id: id(run.startedAt),
    ...run,
    userName: user?.name ?? null,
    expiresAt: new Date(Date.now() + KEEP_DAYS * 86_400_000),
  };
  try {
    await models.syncRuns.create(row);
  } catch (err) {
    console.error('[drive-sync] could not record history:', err.message);
  }
  return row;
}

const shapeRun = (row) => {
  const { expiresAt, __v, ...rest } = row;
  return rest;
};

/** Newest first. Each run carries its first few items; `getRun` has the rest. */
export async function listRuns({ limit = 20, before = null } = {}) {
  const filter = before ? { startedAt: { $lt: before } } : {};
  const rows = await models.syncRuns
    .find(filter, { items: { $slice: LIST_ITEMS } })
    .sort({ startedAt: -1 })
    .limit(Math.min(100, Math.max(1, limit)))
    .lean();
  return rows.map(shapeRun);
}

export async function getRun(runId) {
  const row = await models.syncRuns.findById(String(runId)).lean();
  return row ? shapeRun(row) : null;
}
