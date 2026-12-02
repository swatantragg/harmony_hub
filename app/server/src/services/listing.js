// ── What the library lists ──────────────────────────────────────────────────
// The library shows what Google Drive holds, and nothing else. A row whose
// file is in the Drive bin, or gone from Drive altogether, is kept — with its
// tags, versions and share history, for the day it comes back — but it is off
// the folder lists and out of search, the way it is out of My Drive. Storage
// health still lists it, and searching by status still finds it.

export const GONE_FILE = ['TRASHED', 'MISSING'];
export const GONE_FOLDER = ['TRASHED', 'MISSING', 'OUTSIDE'];

/** True while a file is somewhere in the library in Drive. */
export const fileListed = (asset) => Boolean(asset)
  && !asset.deletedAt
  && !asset.permanentlyLost
  && !GONE_FILE.includes(asset.availability?.status);

/** True while a folder is somewhere in the library in Drive. */
export const folderListed = (folder) => Boolean(folder) && !folder.deletedAt && !GONE_FOLDER.includes(folder.driveState);
