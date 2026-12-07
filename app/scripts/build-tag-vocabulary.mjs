#!/usr/bin/env node
// Rebuilds server/src/tag-vocabulary.js from the content sheets in doc/.
//
// The song, artist and event tag sections are picked from a list rather than
// typed, because typing is what produces "Sonu Nigam" and "Sonu nigam" as two
// tags and a search that finds half of what it should. That list has to come
// from the sheets the label actually maintains, and has to be regenerated when
// one of them is replaced — by hand it drifts, and it has drifted before.
//
// No dependencies. Node 22 has DecompressionStream, and an .xlsx is a zip of
// XML, so the reader is thirty lines rather than a package. Same approach as
// client/src/lib/ooxml.ts, which reads these files in the browser.
//
// Since SK-V6.2.3 there is a fourth source: the sheet the label lays its tag
// sections out on (SECTION_SHEET below). Each column is a section and each cell
// below its heading a tag in it. Columns that name a section the app already
// has (Song, Artist, Event, Mood) add their names to it; every other column is
// a section of its own, built in for everybody. A column added to that sheet
// later becomes a section on the next build, with no code change.
//
//   node scripts/build-tag-vocabulary.mjs            # write it
//   node scripts/build-tag-vocabulary.mjs --check    # fail if it would change

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..');
const DOC = path.resolve(APP, '../doc');
const TARGET = path.join(APP, 'server/src/tag-vocabulary.js');

const SOURCES = [
  {
    constant: 'SONG_TAGS',
    file: 'Goongoonalo_Content_Mgt_Songs_2026-09-17.xlsx',
    sheet: 'Content Mgt. Songs',
    column: 'Song Name',
  },
  {
    constant: 'ARTIST_TAGS',
    file: 'Total Goongoonalo Artist.xlsx',
    sheet: 'GG Artist',
    column: 'Artist Name',
  },
  {
    constant: 'EVENT_TAGS',
    file: 'Goongoonalo_Content_Mgt_Events_2026-09-17.xlsx',
    sheet: 'Content Mgt. Events',
    column: 'Event Name',
  },
];

// The sheet of tag sections: one column per section, its tags below the heading.
const SECTION_SHEET = { file: 'Gcloud Export format.xlsx', sheet: 'Vivek' };

// Columns of SECTION_SHEET that feed a list the app already has, rather than
// becoming a section of their own. Matched on the cleaned, lower-cased heading.
// "Mood" feeds the built-in "Mood / theme" section (see server/src/catalogue.js).
const COLUMN_INTO = {
  song: 'SONG_TAGS',
  artist: 'ARTIST_TAGS',
  event: 'EVENT_TAGS',
  mood: 'MOOD_TAGS',
};

// ── A minimal .xlsx reader ──────────────────────────────────────────────────

const dec = new TextDecoder('utf-8');

async function inflateRaw(data) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function unzip(buffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0 && i > bytes.length - 65_558; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a ZIP container');

  const count = view.getUint16(eocd + 10, true);
  let ptr = view.getUint32(eocd + 16, true);
  const out = new Map();

  for (let i = 0; i < count; i += 1) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compressedSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);
    const name = dec.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));

    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const start = localOffset + 30 + localNameLen + localExtraLen;
    const raw = bytes.subarray(start, start + compressedSize);

    if (method === 0) out.set(name, raw);
    else if (method === 8) out.set(name, await inflateRaw(raw));

    ptr += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const unescapeXml = (s) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&amp;/g, '&');

/** All <t> text inside one chunk of XML, concatenated — a shared string may be
 *  split across several runs when part of it is styled differently. */
const textOf = (xml) =>
  [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescapeXml(m[1])).join('');

const columnIndex = (ref) => {
  let n = 0;
  for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

async function readSheet(file, wanted, { strict = false } = {}) {
  const files = await unzip((await readFile(file)).buffer);

  const sharedXml = files.get('xl/sharedStrings.xml');
  const shared = sharedXml
    ? [...dec.decode(sharedXml).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]))
    : [];

  const workbook = dec.decode(files.get('xl/workbook.xml') ?? new Uint8Array());
  const names = [...workbook.matchAll(/<sheet\b[^>]*\bname="([^"]*)"/g)].map((m) => unescapeXml(m[1]));

  const paths = [...files.keys()]
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));

  // The sheet's own part, through the workbook's relationships: sheet N in
  // the workbook is not necessarily sheetN.xml.
  const rels = dec.decode(files.get('xl/_rels/workbook.xml.rels') ?? new Uint8Array());
  const target = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map(([tag]) => [
    tag.match(/\bId="([^"]+)"/)?.[1], tag.match(/\bTarget="([^"]+)"/)?.[1],
  ]));
  const sheetTags = [...workbook.matchAll(/<sheet\b[^>]*>/g)].map(([tag]) => tag);
  const at = names.indexOf(wanted);
  if (strict && at < 0) throw new Error(`no sheet "${wanted}" in ${path.basename(file)} (it has: ${names.join(', ')})`);
  const relId = at >= 0 ? sheetTags[at].match(/\br:id="([^"]+)"/)?.[1] : null;
  const relTarget = relId ? target.get(relId) : null;
  const viaRels = relTarget ? `xl/${relTarget.replace(/^\/?(xl\/)?/, '')}` : null;
  const sheetPath = viaRels && files.has(viaRels) ? viaRels : at >= 0 ? paths[at] : paths[0];
  if (!sheetPath) throw new Error(`no worksheet "${wanted}" in ${path.basename(file)}`);

  const xml = dec.decode(files.get(sheetPath));
  const rows = [];
  // Lazy attributes, so an empty cell written <c r="B6" s="2"/> ends at its
  // own "/>". Greedy, the "/" was taken as an attribute and the cell ran on to
  // the next </c>, taking the next cell's value without its type: a shared
  // string's index ("89") in place of its text, and every column after it
  // shifted by one. The same for an empty <row/>.
  for (const [, , rowXml = ''] of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const cells = [];
    for (const [, attrs, body] of rowXml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
      const type = attrs.match(/\bt="([^"]+)"/)?.[1];
      const inner = body ?? '';
      const value = type === 's'
        ? shared[Number(unescapeXml(inner.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? '-1'))] ?? ''
        : type === 'inlineStr'
          ? textOf(inner)
          : unescapeXml(inner.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? '');
      const idx = ref ? columnIndex(ref) : cells.length;
      while (cells.length < idx) cells.push('');
      cells[idx] = value;
    }
    rows.push(cells);
  }
  return rows;
}

// ── Cleaning ────────────────────────────────────────────────────────────────

// A spreadsheet copy drags invisibles along: word joiners, zero-width spaces,
// soft hyphens, non-breaking spaces. None of them is whitespace to \s, so they
// survive a naive trim and then split one name into two tags that look
// identical on screen and never match each other in a search. Ten song titles
// in these sheets carry a U+2060, and six carried a trailing comma.
const INVISIBLE = /[​‌‍⁠﻿­]/g;

const clean = (value) => String(value ?? '')
  .replace(INVISIBLE, '')
  .replace(/ /g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .replace(/[,;]+$/, '')
  .trim();

function namesFrom(rows, header) {
  const headerRow = rows.find((r) => r.some((c) => clean(c) === header));
  const at = headerRow ? headerRow.findIndex((c) => clean(c) === header) : -1;
  if (at < 0) throw new Error(`no column "${header}"`);

  const out = [];
  const seen = new Set();
  for (const row of rows) {
    const name = clean(row[at]);
    if (!name || name === header) continue;
    const key = name.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/**
 * Every column of a sheet laid out as sections: its heading, and the names
 * under it, cleaned and without repeats. Empty columns are left out.
 */
function columnsFrom(rows) {
  const headerAt = rows.findIndex((r) => r.some((c) => clean(c)));
  if (headerAt < 0) return [];
  const header = rows[headerAt].map(clean);
  const out = [];
  header.forEach((heading, col) => {
    if (!heading) return;
    const names = [];
    const seen = new Set();
    for (const row of rows.slice(headerAt + 1)) {
      const name = clean(row[col]);
      const key = name.toLocaleLowerCase();
      if (!name || seen.has(key)) continue;
      seen.add(key);
      names.push(name);
    }
    if (names.length) out.push({ heading, names });
  });
  return out;
}

/** `base`, then anything in `more` it does not already have (case-insensitive). */
function union(base, more) {
  const out = [...base];
  const seen = new Set(base.map((n) => n.toLocaleLowerCase()));
  for (const name of more) {
    const key = name.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

// ── Emit ────────────────────────────────────────────────────────────────────

const HEADER = `// Canonical names lifted from the Goongoonalo content sheets, so a tag for a song,
// an artist or an event is picked from a list rather than retyped. Retyping is what
// produces "Sonu Nigam" and "Sonu nigam" as two different tags, and a search that
// finds half of what it should.
//
// GENERATED — do not hand-edit. Re-run \`npm run tags:build\` after replacing a sheet
// in doc/, and commit what it writes. \`npm run tags:check\` fails if the two disagree.
//
// The generator strips the invisibles a spreadsheet copy drags along — word joiners,
// zero-width spaces, non-breaking spaces — and any stray trailing comma. Both split
// one name into two tags that look identical on screen and never match in a search.
//
// The sheet of tag sections (doc/Gcloud Export format.xlsx, sheet "Vivek") has one
// column per section. Song, Artist, Event and Mood add to the lists the app already
// had; every other column is a section of its own, in SHEET_SECTIONS.
//
// Anything added later through the Custom tag box, with a section chosen, joins the
// matching list at runtime — see POST /api/tags. These arrays are the starting point,
// not a closed set.
`;

const list = (names) => `[\n${names.map((n) => `  ${JSON.stringify(n)},`).join('\n')}\n]`;
const sheetRef = `doc/${SECTION_SHEET.file}, sheet “${SECTION_SHEET.sheet}”`;

async function build() {
  const blocks = [];
  const counts = {};

  const sectionRows = await readSheet(path.join(DOC, SECTION_SHEET.file), SECTION_SHEET.sheet, { strict: true });
  const columns = columnsFrom(sectionRows);
  if (!columns.length) throw new Error(`${SECTION_SHEET.file}: sheet "${SECTION_SHEET.sheet}" has no columns`);
  const into = new Map();
  const ownSections = [];
  for (const column of columns) {
    const constant = COLUMN_INTO[column.heading.toLocaleLowerCase()];
    if (constant) into.set(constant, union(into.get(constant) ?? [], column.names));
    else ownSections.push(column);
  }

  for (const source of SOURCES) {
    const file = path.join(DOC, source.file);
    const rows = await readSheet(file, source.sheet);
    const fromSheet = namesFrom(rows, source.column);
    if (!fromSheet.length) throw new Error(`${source.file}: column "${source.column}" produced nothing`);
    const names = union(fromSheet, into.get(source.constant) ?? []);
    const added = names.length - fromSheet.length;

    counts[source.constant] = names.length;
    blocks.push(
      `// ${names.length} names — doc/${source.file}, column “${source.column}”`
      + (added ? `,\n// and ${added} more from ${sheetRef}.\n` : '.\n')
      + `export const ${source.constant} = ${list(names)};\n`,
    );
  }

  const mood = into.get('MOOD_TAGS') ?? [];
  counts.MOOD_TAGS = mood.length;
  blocks.push(
    `// ${mood.length} names — ${sheetRef}, column “Mood”. They join the built-in\n`
    + '// "Mood / theme" section (server/src/catalogue.js) rather than starting another.\n'
    + `export const MOOD_TAGS = ${list(mood)};\n`,
  );

  counts.SHEET_SECTIONS = ownSections.length;
  blocks.push(
    `// ${ownSections.length} sections — ${sheetRef}: one per column, in the sheet's order,\n`
    + '// each with the tags listed under its heading. Built in, so every picker, Filters,\n'
    + '// Manage tags and the tags spreadsheet have them for everybody.\n'
    + 'export const SHEET_SECTIONS = {\n'
    + ownSections.map((c) => `  // ${c.names.length} names.\n  ${JSON.stringify(c.heading)}: ${list(c.names).replace(/\n/g, '\n  ')},`).join('\n')
    + '\n};\n',
  );

  const sources = [
    ...SOURCES.map((s) => `//   doc/${s.file}${' '.repeat(Math.max(1, 52 - s.file.length))}column "${s.column}"`),
    `//   doc/${SECTION_SHEET.file}${' '.repeat(Math.max(1, 52 - SECTION_SHEET.file.length))}sheet "${SECTION_SHEET.sheet}", every column`,
  ].join('\n');

  return { text: `${HEADER}//\n// Sources:\n${sources}\n\n${blocks.join('\n')}`, counts };
}

const { text, counts } = await build();
const existing = await readFile(TARGET, 'utf8').catch(() => null);
const summary = Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ');

if (process.argv.includes('--check')) {
  if (existing === text) {
    console.log(`tag vocabulary is up to date — ${summary}`);
  } else {
    console.error('tag vocabulary is stale — run `npm run tags:build` and commit the result');
    process.exitCode = 1;
  }
} else if (existing === text) {
  console.log(`tag vocabulary unchanged — ${summary}`);
} else {
  await writeFile(TARGET, text, 'utf8');
  console.log(`wrote ${path.relative(APP, TARGET)} — ${summary}`);
}
