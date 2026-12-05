import { db } from '../db.js';
import { CONTROLLED_TAGS } from '../catalogue.js';
import { normalise } from './vocabulary.js';
import { sectionResolver } from './tag-sections.js';

// ── Searching for several things at once ────────────────────────────────────
// The search box takes plain words, as it always has — "dil se reels" ranks
// whatever matches any of them. It also takes these, so a search can ask for
// files that have two artists, or an artist at one event:
//
//   and   +   ,   &     all of these        raju singh and sonu nigam
//   or    |             any of these        raju singh | sonu nigam
//   "…"                 exactly this phrase  "rock and roll"
//
// "and" binds tighter than "or": `a + b or c` is (a and b) or c. Each part
// between the operators is matched as a whole: "raju singh" needs both words,
// in a file's name, its tags, its folder or a folder above it, its song or its
// artist — not "raju" in one file and "singh" in another.

const QUOTE = /"([^"]*)"?/g;
const OR_SPLIT = /\s*\|\s*|\s+or\s+/;
const AND_SPLIT = /\s*[+,&]\s*|\s+and\s+/;

/**
 * Reads a search into the words to rank by and, when it uses an operator or a
 * quote, the groups that decide what matches: any one group, every part of it.
 */
export function parseQuery(raw) {
  const text = String(raw ?? '').trim().toLowerCase();
  if (!text) return { terms: [], groups: [], boolean: false };

  // Quoted phrases first, so an operator inside one is just a word.
  const phrases = [];
  const masked = text.replace(QUOTE, (_, phrase) => {
    phrases.push(phrase.replace(/\s+/g, ' ').trim());
    return ` \u0001${phrases.length - 1}\u0001 `;
  });
  const restore = (part) => {
    const exact = /^\u0001(\d+)\u0001$/.exec(part.trim());
    if (exact) return { text: phrases[Number(exact[1])], exact: true };
    return {
      text: part.replace(/\u0001(\d+)\u0001/g, (_, i) => phrases[Number(i)]).replace(/\s+/g, ' ').trim(),
      exact: false,
    };
  };

  // A leading or trailing operator is a half-typed search, not a request.
  const trimmed = ` ${masked} `.replace(/^\s*(?:and|or|[+,&|])\s+/, ' ').replace(/\s+(?:and|or|[+,&|])\s*$/, ' ');
  const groups = trimmed
    .split(OR_SPLIT)
    .map((part) => part.split(AND_SPLIT).map(restore).filter((c) => c.text))
    .filter((group) => group.length > 0);

  const terms = [...new Set(groups.flat().flatMap((c) => c.text.split(/\s+/)).filter(Boolean))];
  const boolean = groups.length > 1 || groups.some((g) => g.length > 1) || phrases.some(Boolean);
  return { terms, groups, boolean };
}

/** Whether one part of a search is in a file's searchable text. */
export function clauseMatches(hay, clause) {
  if (!clause.text) return true;
  if (hay.includes(clause.text)) return true;
  if (clause.exact) return false;
  return clause.text.split(/\s+/).every((word) => hay.includes(word));
}

/** A file matches when every part of any one group does. */
export const groupsMatch = (hay, groups) => groups.some((group) => group.every((c) => clauseMatches(hay, c)));

/** What the search was read as, for the screen to say back. Null for plain words. */
export const describeQuery = (parsed) => (parsed.boolean
  ? { groups: parsed.groups.map((g) => g.map((c) => (c.exact ? `"${c.text}"` : c.text))) }
  : null);

/**
 * The artist tags: the Artist section of the vocabulary, and whatever has been
 * filed into it since. Keyed by the normalised name, so "sonu nigam" on one
 * file and "Sonu Nigam" on another are one artist, written the canonical way.
 */
export function artistTagIndex() {
  const byKey = new Map();
  // Whichever section a tag is in now: one moved into Artist on Manage tags
  // counts as an artist, one moved out of it no longer does.
  const sectionOf = sectionResolver();
  for (const name of CONTROLLED_TAGS.Artist ?? []) {
    const key = normalise(name);
    if (key && !byKey.has(key) && sectionOf(name) === 'Artist') byKey.set(key, name);
  }
  for (const tag of db.tags) {
    if (sectionOf(tag.name) !== 'Artist') continue;
    const key = normalise(tag.name);
    if (key && !byKey.has(key)) byKey.set(key, tag.name);
  }
  return byKey;
}
