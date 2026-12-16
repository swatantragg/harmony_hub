import { hash } from 'node:crypto';
import { models } from './models.js';

const COLLECTIONS = {
  users: { id: '_id', order: 'seq' },
  artists: { id: '_id', order: 'seq' },
  songs: { id: '_id', order: 'seq' },
  unfiled: { id: 'assetId', order: 'seq' },
  folders: { id: '_id', order: 'seq' },
  customTypes: { id: '_id', order: 'seq' },
  tags: { id: '_id', order: 'seq' },
  // Sections people added to the tag picker, beside the built-in ones.
  tagSections: { id: '_id', order: 'seq' },
  shares: { id: '_id', order: { field: 'createdAt', dir: -1 } },
  restoreRequests: { id: '_id', order: { field: 'requestedAt', dir: -1 } },
  dedupeIgnores: { id: '_id', order: { field: 'ignoredAt', dir: -1 } },
  // Matches RUNS_KEPT in services/reconcile.js.
  reconciliationRuns: { id: '_id', order: { field: 'startedAt', dir: -1 }, keep: true, load: 10 },
  activityLog: { id: '_id', order: { field: 'timestamp', dir: -1 }, keep: true, load: 2000, append: true },
  // Not `append`: who has read one is kept on the row, and has to outlive a restart.
  notifications: { id: '_id', order: { field: 'createdAt', dir: -1 }, keep: true, load: 200 },
};

const NAMES = Object.keys(COLLECTIONS);

const EMPTY = () => Object.fromEntries(NAMES.map((n) => [n, []]));

export const db = EMPTY();

const snapshots = new Map(NAMES.map((n) => [n, new Map()]));

let flushTimer = null;
/** After a write that failed, how long until it is tried again by itself. */
const RETRY_MS = 10_000;
let flushing = null;
let pending = false;
let ready = false;

const idOf = (name, doc) => String(doc?.[COLLECTIONS[name].id] ?? '');

function toStored(name, doc, index) {
  const cfg = COLLECTIONS[name];
  const out = { ...doc, _id: idOf(name, doc) };
  if (cfg.order === 'seq') out._seq = index;
  return out;
}

function fromStored(name, raw) {
  const cfg = COLLECTIONS[name];
  const doc = { ...raw };
  delete doc._seq;
  if (cfg.id !== '_id') delete doc._id;
  return doc;
}

/**
 * A digest of a row as it was last written, which is all the snapshot keeps.
 *
 * It used to keep the row's JSON itself: a second full copy of the catalogue,
 * held as strings beside the first for as long as the process ran — larger than
 * the working set it was guarding, at 18k assets. An equality test needs
 * nothing but the hash.
 */
const fingerprint = (name, doc, index) => hash(
  'sha1',
  COLLECTIONS[name].order === 'seq' ? `${index}\0${JSON.stringify(doc)}` : JSON.stringify(doc),
  'base64',
);

// Rows per bulkWrite. Every op carries a full copy of its row, so a flush that
// finds the whole catalogue dirty — the first Drive walk after boot does that —
// built 18k of them, and the driver's BSON for all of them, in one go.
const WRITE_BATCH = 500;


export async function load() {
  let total = 0;
  for (const name of NAMES) {
    const cfg = COLLECTIONS[name];
    // Projected rather than stripped afterwards (see fromStored): copying each
    // row to drop two fields held the collection in memory twice while it loaded.
    const query = models[name].find({}).select(cfg.id === '_id' ? { _seq: 0 } : { _id: 0, _seq: 0 }).lean();
    if (cfg.order === 'seq') query.sort({ _seq: 1 });
    else query.sort({ [cfg.order.field]: cfg.order.dir });
    if (cfg.load) query.limit(cfg.load);

    db[name] = await query.exec();

    const snap = snapshots.get(name);
    snap.clear();
    db[name].forEach((doc, i) => snap.set(idOf(name, doc), fingerprint(name, doc, i)));
    total += db[name].length;
  }
  ready = true;
  return { total, counts: Object.fromEntries(NAMES.map((n) => [n, db[n].length])) };
}


/**
 * Finds a row this process has never seen, and takes it into the working set.
 *
 * The working set is read once at boot and only ever written by the process that
 * holds it, so a row some *other* process inserted afterwards stays invisible
 * here until a restart. For assets that is harmless — the Drive mirror refreshes
 * them on a timer. For accounts it is not: an administrator adds somebody on one
 * instance, they try to sign in on another, and the only thing they are told is
 * that the email and password are not recognised. No passcode is sent either,
 * because as far as that process is concerned there is nobody to send one to.
 *
 * So account lookups fall back to the database on a miss. Returns the adopted
 * row, or null when it genuinely does not exist.
 */
export async function adoptOne(name, filter) {
  if (!NAMES.includes(name)) return null;
  const raw = await models[name].findOne(filter).lean().catch(() => null);
  if (!raw) return null;

  const doc = fromStored(name, raw);
  const id = idOf(name, doc);
  if (!id) return null;

  // Another request may have adopted it while this one was waiting on Mongo.
  const already = db[name].find((row) => idOf(name, row) === id);
  if (already) return already;

  db[name].push(doc);
  snapshots.get(name).set(id, fingerprint(name, doc, db[name].length - 1));
  return doc;
}
async function flushCollection(name) {
  const cfg = COLLECTIONS[name];
  const snap = snapshots.get(name);
  const rows = db[name];

  // Each row's fingerprint is taken once, here, and is what the snapshot records
  // once the write lands. Re-reading the rows after the await would also record
  // any edit made while the write was in flight — as written, when it was not.
  const prints = new Map();
  const dirty = [];

  rows.forEach((doc, i) => {
    const id = idOf(name, doc);
    if (!id) return;
    const print = fingerprint(name, doc, i);
    prints.set(id, print);
    if (snap.get(id) === print) return;
    if (cfg.append && snap.has(id)) return;
    dirty.push({ id, doc, i });
  });

  const removed = cfg.keep ? [] : [...snap.keys()].filter((id) => !prints.has(id));

  if (!dirty.length && !removed.length) return 0;

  for (let start = 0; start < dirty.length; start += WRITE_BATCH) {
    const ops = dirty.slice(start, start + WRITE_BATCH).map(({ id, doc, i }) => ({
      replaceOne: { filter: { _id: id }, replacement: toStored(name, doc, i), upsert: true },
    }));
    await models[name].bulkWrite(ops, { ordered: false });
  }
  if (removed.length) {
    await models[name].bulkWrite([{ deleteMany: { filter: { _id: { $in: removed } } } }], { ordered: false });
  }

  snap.clear();
  for (const [id, print] of prints) snap.set(id, print);
  return dirty.length + (removed.length ? 1 : 0);
}

export async function flush() {
  if (!ready) return { written: 0, skipped: 'not-loaded' };
  if (flushing) {
    pending = true;
    return flushing;
  }
  flushing = (async () => {
    let written = 0;
    let failure = null;
    // One collection that cannot be written must not keep the others unsaved.
    for (const name of NAMES) {
      try {
        written += await flushCollection(name);
      } catch (err) {
        failure ??= err;
      }
    }
    if (failure) throw failure;
    return { written };
  })();

  try {
    const out = await flushing;
    return out;
  } catch (err) {
    // What was not written is still only in memory. Nothing else may change for
    // hours, so it is tried again without waiting for the next edit.
    persist(RETRY_MS);
    throw err;
  } finally {
    flushing = null;
    if (pending) {
      pending = false;
      persist();
    }
  }
}

export function persist(delayMs = 200) {
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flush().catch((err) => console.error('[db] flush failed:', err.message));
  }, delayMs);
  // A retry alone is no reason to keep a command-line run from ending.
  if (delayMs > 200) flushTimer.unref();
}

/**
 * Writes everything changed up to now, and answers when it is stored.
 *
 * A write already running took its rows before this call: joining it would
 * report success for changes it never saw — at shutdown, the last ones made. So
 * it is waited for, and then whatever it missed is written.
 */
export async function flushNow() {
  clearTimeout(flushTimer);
  if (flushing) await flushing.catch(() => null);
  clearTimeout(flushTimer);
  return flush();
}


export async function reset() {
  for (const name of NAMES) {
    await models[name].deleteMany({});
    snapshots.get(name).clear();
    db[name] = [];
  }
  await models.meta.deleteMany({});
  ready = true;
}

export async function readMeta() {
  return models.meta.findById('library').lean();
}

export async function writeMeta(patch) {
  await models.meta.updateOne({ _id: 'library' }, { $set: patch }, { upsert: true });
}

export const isEmpty = () => db.users.length === 0 && db.songs.length === 0;


export const live = (rows) => rows.filter((r) => !r.deletedAt);

export const folderOf = (asset) =>
  (asset.folderId ? db.folders.find((f) => f._id === asset.folderId && !f.deletedAt) : null) ?? null;

export function assetContext(assetId) {
  for (const song of db.songs) {
    const asset = song.assets.find((a) => a.assetId === assetId);
    if (asset) {
      return {
        asset,
        list: song.assets,
        song,
        artist: db.artists.find((a) => a._id === song.artistId) ?? null,
        folder: folderOf(asset),
      };
    }
  }
  const asset = db.unfiled.find((a) => a.assetId === assetId);
  if (asset) return { asset, list: db.unfiled, song: null, artist: null, folder: folderOf(asset) };
  return null;
}

/**
 * Every live asset, joined to its song, artist and folder.
 *
 * This is the input to search, the health roll-ups and the duplicate scan, so
 * it runs on most requests. It used to resolve each join with `Array.find`,
 * which is a linear scan of the folder list *per asset*: at 18k assets across
 * 2.2k folders that is ~39M comparisons for one call, and it was the largest
 * single cost in a search. The joins are indexed once per call instead.
 */
export function allAssets({ includeDeleted = false } = {}) {
  const out = [];

  const folders = new Map();
  for (const folder of db.folders) if (!folder.deletedAt) folders.set(folder._id, folder);
  const folderFor = (asset) => (asset.folderId ? folders.get(asset.folderId) ?? null : null);

  const artists = new Map();
  for (const artist of db.artists) artists.set(artist._id, artist);

  for (const song of db.songs) {
    if (song.deletedAt && !includeDeleted) continue;
    const artist = artists.get(song.artistId) ?? null;
    for (const asset of song.assets) {
      if (asset.deletedAt && !includeDeleted) continue;
      out.push({ asset, song, artist, folder: folderFor(asset) });
    }
  }
  for (const asset of db.unfiled) {
    if (asset.deletedAt && !includeDeleted) continue;
    out.push({ asset, song: null, artist: null, folder: folderFor(asset) });
  }
  return out;
}

export const assetsInFolder = (folderId) =>
  allAssets().filter(({ asset }) => asset.folderId === folderId);

export function folderSubtreeIds(folderId) {
  const ids = new Set([folderId]);
  const queue = [folderId];
  while (queue.length) {
    const parent = queue.shift();
    for (const folder of db.folders) {
      if (folder.deletedAt || folder.parentId !== parent || ids.has(folder._id)) continue;
      ids.add(folder._id);
      queue.push(folder._id);
    }
  }
  return ids;
}

export function assetsUnderFolder(folderId) {
  const ids = folderSubtreeIds(folderId);
  return allAssets().filter(({ asset }) => asset.folderId && ids.has(asset.folderId));
}

export { COLLECTIONS };
