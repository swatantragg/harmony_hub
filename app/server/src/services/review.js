// ── Why this exists ─────────────────────────────────────────────────────────
// Files reach the library one way only: somebody puts them in Google Drive —
// the Drive website, the desktop client or a phone — and the sync picks them
// up. Nobody chose the type the sync guessed or the placeholder "Imported" tag,
// so an adopted row remembers where it came from and carries a "New" badge
// until a person has looked at it.
//
// The same is true of a change made in Drive. When somebody renames a file
// there, moves it to another folder or swaps its contents, the sync follows —
// but the tags chosen for it may no longer fit where it now lives, and search
// is only as good as those tags. So a row the sync changed carries a "Changed in
// Drive" badge, with what changed, until a person has looked again.
//
// Editing a row's details counts as that look, and so does saying outright that
// it is fine as it is.

export const FROM_DRIVE = 'DRIVE';

/** Kinds of change made in Drive that ask for a second look. */
export const CHANGE_KINDS = ['MOVED', 'RENAMED', 'CONTENT', 'RESTORED'];

// A row that keeps being edited in Drive should not grow without bound.
const CHANGES_KEPT = 8;

/** Stamped onto a row at the moment it is adopted from Drive. */
export const arrivedFromDrive = () => ({ origin: FROM_DRIVE, reviewedAt: null, reviewedBy: null });

/** True while a row adopted from Drive has never been looked at. */
export const isNewFromDrive = (row) => row?.origin === FROM_DRIVE && !row.reviewedAt;

/** True while a change the sync followed is waiting for somebody to look at it. */
export const hasDriveChanges = (row) => Array.isArray(row?.driveChanges) && row.driveChanges.length > 0;

/** True while a row is waiting for a person — new from Drive, or changed there. */
export const awaitingReview = (row) => isNewFromDrive(row) || hasDriveChanges(row);

/**
 * True while a *file* is waiting and worth a look now: not while it sits in the
 * Drive bin, has been deleted there or moved out of the library. It keeps its
 * badge, and is back on the list the moment it comes back.
 */
export const fileNeedsReview = (asset) => awaitingReview(asset)
  && !asset.permanentlyLost
  && !['TRASHED', 'MISSING'].includes(asset.availability?.status);

/** 'NEW', 'CHANGED' or null — what the badge on a row should say. */
export const reviewReason = (row) => (isNewFromDrive(row) ? 'NEW' : hasDriveChanges(row) ? 'CHANGED' : null);

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Records a change the sync followed, so somebody is asked to look at it.
 *
 * `change` is `{ kind, from, to }`. A second change of the same kind folds into
 * the first and keeps the original `from`: a file moved twice before anybody
 * looked was moved from where it was to where it is now. A change undone in
 * Drive — moved back, renamed back — is dropped, because there is nothing left
 * to look at.
 *
 * A row that is still New is left alone. It is already waiting for a person,
 * and "changed" means nothing about something nobody has reviewed yet.
 *
 * Returns whether anything was recorded.
 */
export function noteDriveChange(row, change, now = new Date().toISOString()) {
  if (!row || !CHANGE_KINDS.includes(change?.kind)) return false;
  if (isNewFromDrive(row)) return false;

  const list = Array.isArray(row.driveChanges) ? row.driveChanges : [];
  const earlier = list.find((c) => c.kind === change.kind);
  const from = earlier ? earlier.from : change.from ?? null;
  const to = change.to ?? null;
  const rest = list.filter((c) => c !== earlier);

  if (change.kind !== 'CONTENT' && change.kind !== 'RESTORED' && same(from, to)) {
    row.driveChanges = rest;
    return list.length !== rest.length;
  }

  row.driveChanges = [...rest, { kind: change.kind, from, to, at: now }].slice(-CHANGES_KEPT);
  return true;
}

/** Marks a row reviewed — clears New and any pending changes. Returns whether anything changed. */
export function markReviewed(row, userId, now = new Date().toISOString()) {
  if (!awaitingReview(row)) return false;
  if (isNewFromDrive(row)) {
    row.reviewedAt = now;
    row.reviewedBy = userId ?? null;
  }
  if (hasDriveChanges(row)) {
    row.driveChanges = [];
    row.changesReviewedAt = now;
    row.changesReviewedBy = userId ?? null;
  }
  return true;
}
