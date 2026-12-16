import { db, assetContext, folderOf } from '../db.js';
import { chaptersOf } from './chapters.js';
import { libraryUrl, staleness } from './storage.js';
import { awaitingReview, reviewReason } from './review.js';
import { fileFolderLinkOf, fileLinkOf } from './drive-links.js';
import { KIND_LABEL } from './timeline-parse.js';
import { STATE_LABEL, hasSources, timelineState } from './usage.js';

/**
 * What a file's card says about it being an edit timeline. The parsed clips
 * stay off listings — GET /api/timelines/:id has them.
 */
const timelineBadge = (asset) => {
  const t = asset?.timeline;
  if (!t || t.status === 'NOT_TIMELINE') return null;
  // Where it stands, so a list can colour it and offer "Choose source" without a trip to Edit timelines.
  let state = t.status ?? 'PENDING';
  try { state = timelineState(asset); } catch { /* a half-read record: its status says enough */ }
  return {
    status: t.status,
    state,
    stateLabel: STATE_LABEL[state] ?? state,
    kind: t.kind ?? null,
    kindLabel: KIND_LABEL[t.kind] ?? null,
    // Attached to the folders or the links its files came from.
    linked: hasSources(asset),
    attachedBy: t.attachedBy ?? null,
    refCount: (t.refs ?? []).length,
  };
};

export const resolveLanguage = (asset, song) => ({
  language: asset?.language || song?.language || null,
  languageSource: asset?.language ? 'file' : song?.language ? 'release' : null,
});
export function shape({ asset, song, artist, folder }) {
  const { stale, ageHours } = staleness(asset);
  const f = folder ?? folderOf(asset);
  const { language, languageSource } = resolveLanguage(asset, song);
  return {
    ...asset,

    isLinkedCopy: Boolean(asset.linkedTo),
    linkedTo: asset.linkedTo ?? null,
    driveWebViewLink: fileLinkOf(asset) || null,
    // The Drive folder the file is in, so "Show in Drive folder" lands where it is.
    driveFolderLink: fileFolderLinkOf(asset, f, libraryUrl()) || null,
    contentStage: asset.contentStage || null,
    shootDate: asset.shootDate || null,
    remarks: asset.remarks ?? '',
    description: asset.description ?? '',
    tags: Array.isArray(asset.tags) ? asset.tags : [],
    // Where the file was put up for others (Edit details), and its chapters.
    links: Array.isArray(asset.links) ? asset.links : [],
    chapters: chaptersOf(asset),
    songId: song?._id ?? null,
    songTitle: song?.title ?? null,
    artistId: artist?._id ?? null,
    artistName: artist?.name ?? null,
    folderId: f?._id ?? null,
    folderName: f?.name ?? null,
    folderTags: f?.tags ?? [],
    language,
    languageSource,
    mood: song?.mood ?? null,
    releaseDate: song?.releaseDate ?? null,
    releaseYear: song?.releaseDate ? new Date(song.releaseDate).getFullYear() || null : null,
    uploadedByName: db.users.find((u) => u._id === asset.uploadedBy)?.name ?? 'Unknown',
    verificationStale: stale,
    verificationAgeHours: ageHours,
    awaitingReview: awaitingReview(asset),
    reviewReason: reviewReason(asset),
    driveChanges: asset.driveChanges ?? [],
    timeline: timelineBadge(asset),
  };
}
export const context = assetContext;
const ILLEGAL = /[/\\:*?"<>|]/;
export function validateName(next, { current, siblings = [], allowExtensionChange = false }) {
  const problems = [];
  const value = String(next ?? '').trim();
  if (value.length === 0) problems.push('A name is required.');
  if (value.length > 255) problems.push('Names are limited to 255 characters.');
  if (ILLEGAL.test(value)) problems.push('These characters are not allowed: / \\ : * ? " < > |');
  if (value.startsWith('.')) problems.push('A name cannot start with a dot.');

  const currentExt = (current.match(/\.[^.]+$/) || [''])[0].toLowerCase();
  const nextExt = (value.match(/\.[^.]+$/) || [''])[0].toLowerCase();
  if (currentExt && nextExt !== currentExt && !allowExtensionChange) {
    problems.push(`The extension must stay ${currentExt} — the file itself is unchanged.`);
  }
  const clash = siblings.some(
    (a) => !a.deletedAt && a.displayName.toLowerCase() === value.toLowerCase() && a.displayName !== current,
  );
  if (clash) problems.push('Another file in the same place already uses that name.');
  return { ok: problems.length === 0, problems, value };
}