// ── Chapters (time stamps) ──────────────────────────────────────────────────
// A named stretch of an audio or video file — "Chorus", "Interview — Sonu",
// "Drone shot" — from one moment to another. Clicking one plays from its start;
// its download button cuts just that stretch out of the file (services/clips.js).
//
// Times are seconds, kept to the millisecond. That is finer than one video
// frame (33 ms at 30 fps) and than anybody can click, so a chapter means the
// same moment everywhere it is used: the player, the list and the cut.

import { uuid } from '../util/crypto.js';

export const CHAPTERS_MAX = 300;
export const CHAPTER_TITLE_MAX = 120;
/** The shortest chapter: 0.1 s. Anything shorter is a click, not a stretch. */
export const CHAPTER_MIN_SEC = 0.1;
/** How far past the known end a chapter may reach, for a duration Drive rounded down. */
export const END_SLACK_SEC = 0.5;
/** The longest file anybody here has: 48 hours, matching POST /:id/duration. */
const LONGEST_SEC = 48 * 3600;

/** Seconds, rounded to the millisecond. */
export const ms = (seconds) => Math.round(Number(seconds) * 1000) / 1000;

/**
 * A time as somebody types it: "83.5", "1:23.5", "01:01:23.250", "1m23s".
 * Returns seconds, or null when it is not a time.
 */
export function parseTime(input) {
  if (typeof input === 'number') return Number.isFinite(input) && input >= 0 ? ms(input) : null;
  const text = String(input ?? '').trim().replace(/,/g, '.');
  if (!text) return null;

  const units = /^(?:(\d+(?:\.\d+)?)h)?\s*(?:(\d+(?:\.\d+)?)m)?\s*(?:(\d+(?:\.\d+)?)s)?$/i.exec(text);
  if (units && (units[1] || units[2] || units[3])) {
    return ms(Number(units[1] ?? 0) * 3600 + Number(units[2] ?? 0) * 60 + Number(units[3] ?? 0));
  }

  const parts = text.split(':');
  if (parts.length > 3 || parts.some((p) => p === '')) return null;
  // Every part but the last is whole; the last may carry a fraction.
  if (!parts.slice(0, -1).every((p) => /^\d+$/.test(p))) return null;
  if (!/^\d+(?:\.\d+)?$/.test(parts[parts.length - 1])) return null;
  const nums = parts.map(Number);
  // In "h:mm:ss" and "m:ss" the minutes and seconds after the first part stay under 60.
  if (nums.slice(1).some((n) => n >= 60)) return null;
  const seconds = nums.reduce((total, n) => total * 60 + n, 0);
  return Number.isFinite(seconds) ? ms(seconds) : null;
}

/** "1:05", "1:05.250", "1:02:03" — the shortest way to write a time exactly. */
export function formatTime(seconds) {
  const total = Math.max(0, ms(seconds));
  let whole = Math.floor(total);
  let frac = Math.round((total - whole) * 1000);
  if (frac === 1000) { whole += 1; frac = 0; }
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const ss = String(s).padStart(2, '0');
  const tail = frac ? `.${String(frac).padStart(3, '0').replace(/0+$/, '')}` : '';
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}${tail}` : `${m}:${ss}${tail}`;
}

/**
 * One chapter's fields, checked. `durationSec` is the file's length when it
 * is known; a chapter may not start after it, and an end a hair past it (a
 * length Drive rounded down) is pulled back to it.
 */
export function cleanChapter(input, { durationSec = null, partial = false, current = null } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { problem: 'A chapter must be { title, start, end }.' };

  const out = {};
  if (!partial || 'title' in input) {
    if (input.title != null && typeof input.title !== 'string') return { problem: 'A chapter’s name must be text.' };
    const title = String(input.title ?? '').replace(/[\x00-\x1F\x7F]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!title) return { problem: 'Give the chapter a name.' };
    if (title.length > CHAPTER_TITLE_MAX) return { problem: `A chapter’s name is limited to ${CHAPTER_TITLE_MAX} characters.` };
    out.title = title;
  }

  const read = (key, alt, label) => {
    const raw = input[key] ?? input[alt];
    if (raw == null || raw === '') return { missing: true };
    if (typeof raw !== 'number' && typeof raw !== 'string') return { problem: `The ${label} must be a time, like 1:23 or 1:23.5.` };
    const value = parseTime(raw);
    if (value == null) return { problem: `“${String(raw).slice(0, 20)}” is not a time. Write it like 1:23, 1:23.5 or 1:02:03.` };
    return { value };
  };
  const start = read('startSec', 'start', 'start');
  const end = read('endSec', 'end', 'end');
  if (start.problem) return start;
  if (end.problem) return end;
  if (!partial && start.missing) return { problem: 'A chapter needs a start time.' };
  if (!partial && end.missing) return { problem: 'A chapter needs an end time.' };

  let startSec = start.missing ? current?.startSec : start.value;
  let endSec = end.missing ? current?.endSec : end.value;
  if (startSec == null || endSec == null) return { problem: 'A chapter needs a start and an end time.' };

  const known = Number.isFinite(durationSec) && durationSec > 0 ? ms(durationSec) : null;
  const longest = known ?? LONGEST_SEC;
  if (startSec >= longest) {
    return { problem: known ? `The start is past the end of the file (${formatTime(known)}).` : 'The start is too late.' };
  }
  if (known && endSec > known + END_SLACK_SEC) {
    return { problem: `The end is past the end of the file, which is ${formatTime(known)} long.` };
  }
  if (endSec > longest) endSec = longest;
  if (endSec <= startSec) return { problem: 'The end has to come after the start.' };
  if (endSec - startSec < CHAPTER_MIN_SEC - 1e-9) return { problem: `A chapter has to be at least ${CHAPTER_MIN_SEC} seconds long.` };

  // Both, always: an edit of one end is checked, and stored, against the other.
  out.startSec = ms(startSec);
  out.endSec = ms(endSec);
  return { value: out };
}

/** In the order they play: by start, then by end, then by name. */
export const byStart = (a, b) => a.startSec - b.startSec || a.endSec - b.endSec || a.title.localeCompare(b.title);

/** A new chapter row, ready to store on a file. */
export function newChapter({ title, startSec, endSec }, user, now = new Date().toISOString()) {
  return {
    id: `ch_${uuid().replace(/-/g, '').slice(0, 12)}`,
    title,
    startSec,
    endSec,
    createdAt: now,
    createdBy: user?.sub ?? null,
    createdByName: user?.name ?? null,
    updatedAt: now,
  };
}

/** A file's chapters, in order, whatever was stored. */
export const chaptersOf = (asset) => (Array.isArray(asset?.chapters) ? asset.chapters : [])
  .filter((c) => c && typeof c.id === 'string' && Number.isFinite(c.startSec) && Number.isFinite(c.endSec))
  .sort(byStart);
