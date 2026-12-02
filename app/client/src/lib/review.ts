import type { DriveChange, ReviewReason } from './types';
import { bytes } from './format';

/**
 * Words for one change the Drive sync followed, as a person would say it:
 * "moved from “Albums” to “Reels 2026”".
 */
export function describeChange(change: DriveChange): string {
  const q = (v: string | number | null) => `“${v ?? '—'}”`;
  switch (change.kind) {
    case 'MOVED':
      return `moved from ${q(change.from)} to ${q(change.to)}`;
    case 'RENAMED':
      return `renamed from ${q(change.from)} to ${q(change.to)}`;
    case 'CONTENT':
      return typeof change.from === 'number' && typeof change.to === 'number' && change.from !== change.to
        ? `contents replaced (${bytes(change.from)} → ${bytes(change.to)})`
        : 'contents replaced';
    case 'RESTORED':
      return 'taken back out of the Drive bin';
    default:
      return 'changed';
  }
}

const SHORT: Record<string, string> = { MOVED: 'Moved', RENAMED: 'Renamed', CONTENT: 'Replaced', RESTORED: 'Restored' };

/** The badge's one word: "Moved" when that is all that happened, "Changed" for more. */
export function changeLabel(changes: DriveChange[] | undefined): string {
  const kinds = [...new Set((changes ?? []).map((c) => c.kind))];
  return kinds.length === 1 ? SHORT[kinds[0]] ?? 'Changed' : 'Changed';
}

/** One sentence for everything that changed: "Renamed …; moved …". */
export function describeChanges(changes: DriveChange[] | undefined): string {
  if (!changes?.length) return '';
  const text = changes.map(describeChange).join('; ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** What the badge on a row means, for its tooltip and for screen readers. */
export function reviewMeaning(reason: ReviewReason | undefined, changes?: DriveChange[]): string {
  if (reason === 'CHANGED') {
    const what = describeChanges(changes);
    return `${what ? `${what} in Google Drive. ` : 'Changed in Google Drive. '}Check its type and tags still fit, then mark it reviewed.`;
  }
  return 'Added in Google Drive and picked up by the sync. Its type was guessed and it has no real tags yet — review it and tag it.';
}

// What the sync writes on every folder and file it adopts. Shown on every row
// it was noise, so screens show a description only when somebody wrote one.
const AUTO_DESCRIPTIONS = new Set([
  'Found in Google Drive and added automatically.',
  'Adopted from Google Drive during reconciliation.',
]);
export const ownDescription = (d: string | null | undefined): boolean => Boolean(d && !AUTO_DESCRIPTIONS.has(d.trim()));
