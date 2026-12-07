/**
 * Times for chapters, written the way people write them: "1:23", "1:23.5",
 * "1:02:03.250", "83.5" or "1m23s". Kept to the millisecond, like the server
 * (server/src/services/chapters.js), so a time typed here is the time stored.
 */

export const ms = (seconds: number) => Math.round(seconds * 1000) / 1000;

export function parseTime(input: string | number | null | undefined): number | null {
  if (typeof input === 'number') return Number.isFinite(input) && input >= 0 ? ms(input) : null;
  const text = String(input ?? '').trim().replace(/,/g, '.');
  if (!text) return null;

  const units = /^(?:(\d+(?:\.\d+)?)h)?\s*(?:(\d+(?:\.\d+)?)m)?\s*(?:(\d+(?:\.\d+)?)s)?$/i.exec(text);
  if (units && (units[1] || units[2] || units[3])) {
    return ms(Number(units[1] ?? 0) * 3600 + Number(units[2] ?? 0) * 60 + Number(units[3] ?? 0));
  }

  const parts = text.split(':');
  if (parts.length > 3 || parts.some((p) => p === '')) return null;
  if (!parts.slice(0, -1).every((p) => /^\d+$/.test(p))) return null;
  if (!/^\d+(?:\.\d+)?$/.test(parts[parts.length - 1])) return null;
  const nums = parts.map(Number);
  if (nums.slice(1).some((n) => n >= 60)) return null;
  const seconds = nums.reduce((total, n) => total * 60 + n, 0);
  return Number.isFinite(seconds) ? ms(seconds) : null;
}

/** "1:05", "1:05.25", "1:02:03" — exact, and no longer than it needs to be. */
export function formatTime(seconds: number): string {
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

/** The same time, always with tenths — for a clock that ticks while it plays. */
export function clockTime(seconds: number): string {
  const total = Math.max(0, seconds);
  const tenths = Math.floor(total * 10) % 10;
  const whole = Math.floor(total);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}.${tenths}` : `${m}:${s}.${tenths}`;
}

// ── Chapters as text ────────────────────────────────────────────────────────
// One per line, start first: "0:00 : 0:18.5 - Intro". That is how they show,
// how "Copy all" writes them and what "Paste list" (or a paste into the form)
// reads back, so a list copied from one file can be pasted into another.

/** Same rules as the server (server/src/services/chapters.js). */
export const CHAPTER_MIN_SEC = 0.1;
export const END_SLACK_SEC = 0.5;
export const CHAPTER_TITLE_MAX = 120;

export type ChapterField = 'title' | 'start' | 'end';
export interface ChapterIssue {
  field: ChapterField;
  message: string;
  /** Shown while typing (a time past the end of the file), not only on Add. */
  live: boolean;
}

const noun = (kind: 'audio' | 'video' | 'file') => (kind === 'file' ? 'file' : kind === 'video' ? 'video' : 'recording');

/**
 * What is wrong with a chapter, or null. Times are the text typed (or seconds);
 * `length` is the file's length when anybody knows it.
 */
export function chapterIssue(
  draft: { title: string; start: string | number | null; end: string | number | null },
  length: number | null,
  kind: 'audio' | 'video' | 'file' = 'file',
): ChapterIssue | null {
  const startText = typeof draft.start === 'number' ? String(draft.start) : (draft.start ?? '').trim();
  const endText = typeof draft.end === 'number' ? String(draft.end) : (draft.end ?? '').trim();
  const start = parseTime(draft.start);
  const end = parseTime(draft.end);
  const what = noun(kind);
  const known = length && length > 0 ? ms(length) : null;

  // Against the file first: these are worth saying the moment they are typed.
  if (start != null && known && start >= known) {
    return { field: 'start', live: true, message: `The start is past the end of the ${what}, which is ${formatTime(known)} long.` };
  }
  if (end != null && known && end > known + END_SLACK_SEC) {
    return { field: 'end', live: true, message: `The end is past the end of the ${what}, which is ${formatTime(known)} long.` };
  }
  if (start != null && end != null) {
    // Not while typing: "0" on the way to "0:15" is not a mistake yet.
    if (end <= start) return { field: 'end', live: false, message: 'The end has to come after the start.' };
    if (end - start < CHAPTER_MIN_SEC - 1e-9) return { field: 'end', live: false, message: `A chapter has to be at least ${CHAPTER_MIN_SEC} seconds long.` };
  }
  if (start == null) {
    return { field: 'start', live: false, message: startText ? `“${startText}” is not a time. Write it like 1:23 or 1:23.5.` : 'Set where it starts.' };
  }
  if (end == null) {
    return { field: 'end', live: false, message: endText ? `“${endText}” is not a time. Write it like 1:23 or 1:23.5.` : 'Set where it ends.' };
  }
  const title = draft.title.trim();
  if (!title) return { field: 'title', live: false, message: 'Give the chapter a name.' };
  if (title.length > CHAPTER_TITLE_MAX) return { field: 'title', live: true, message: `A chapter’s name is limited to ${CHAPTER_TITLE_MAX} characters.` };
  return null;
}

/** "0:00 : 0:18.5 - Intro" */
export const chapterLine = (c: { title: string; startSec: number; endSec: number }) =>
  `${formatTime(c.startSec)} : ${formatTime(c.endSec)} - ${c.title}`;

export interface ParsedChapter {
  /** 1-based line in what was pasted. */
  line: number;
  text: string;
  title: string;
  startSec: number | null;
  endSec: number | null;
  problem: string | null;
}

// A time as written in a list: 1:23, 1:02:03.5, 83.5, 1m23s, 2h05m.
const T = String.raw`(?:\d+(?:\.\d+)?h(?:\d+m)?(?:\d+(?:\.\d+)?s)?|\d+(?:\.\d+)?m(?:\d+(?:\.\d+)?s)?|\d+(?:\.\d+)?s|\d+(?::\d{1,2}){0,2}(?:\.\d+)?)`;
// "- ", "• ", "1. ", "2) ", "[" before the first time.
const LEAD = String.raw`^\s*(?:[-*•▪◦]\s+|\d+[.)]\s+)?\[?`;
// Between the two times: " : ", "-", "–", "—", "~", "→", "to", or just space.
const BETWEEN = String.raw`(?:\s*:\s+|\s+:\s*|\s*[-–—~→]\s*|\s+to\s+|\s+)`;
// Between the times and the name.
const BEFORE_NAME = String.raw`\]?(?:\s*[-–—:|·]\s*|\s+)`;
const TWO = new RegExp(`${LEAD}(${T})\\]?${BETWEEN}\\[?(${T})${BEFORE_NAME}(.*)$`, 'i');
const TWO_BARE = new RegExp(`${LEAD}(${T})\\]?${BETWEEN}\\[?(${T})\\]?\\s*$`, 'i');
const ONE = new RegExp(`${LEAD}(${T})${BEFORE_NAME}(.+)$`, 'i');

const cleanTitle = (t: string) => t.replace(/[\x00-\x1F\x7F]/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Reads a pasted list, one chapter a line. "0:00 : 0:18.5 - Intro" has both
 * ends; "0:00 Intro" (as in a YouTube description) ends where the next line
 * starts, and the last one at the end of the file. Blank lines are skipped.
 */
export function parseChapterList(
  text: string,
  length: number | null,
  kind: 'audio' | 'video' | 'file' = 'file',
): ParsedChapter[] {
  const rows: (ParsedChapter & { open: boolean })[] = [];
  String(text ?? '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const base = { line: i + 1, text: line };
    const two = TWO.exec(line) ?? TWO_BARE.exec(line);
    if (two) {
      rows.push({
        ...base, open: false, title: cleanTitle(two[3] ?? ''),
        startSec: parseTime(two[1]), endSec: parseTime(two[2]), problem: null,
      });
      return;
    }
    const one = ONE.exec(line);
    if (one) {
      rows.push({ ...base, open: true, title: cleanTitle(one[2]), startSec: parseTime(one[1]), endSec: null, problem: null });
      return;
    }
    rows.push({
      ...base, open: false, title: '', startSec: null, endSec: null,
      problem: 'Not a time stamp. Write it as 0:00 : 0:18 - Name.',
    });
  });

  const known = length && length > 0 ? ms(length) : null;
  return rows.map((row, i) => {
    const { open, ...out } = row;
    if (out.problem) return out;
    if (open) {
      const next = rows.slice(i + 1).find((r) => r.startSec != null);
      out.endSec = next ? next.startSec : known;
      if (out.endSec == null) {
        return { ...out, problem: `Say where it ends (0:00 : 0:18 - ${out.title || 'Name'}): the ${noun(kind)}’s length is not known yet.` };
      }
    }
    const issue = chapterIssue({ title: out.title, start: out.startSec, end: out.endSec }, known, kind);
    return issue ? { ...out, problem: issue.message } : out;
  });
}
