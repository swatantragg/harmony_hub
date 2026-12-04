// Reads back the .xlsx files the server writes, so a test can check what is in
// them cell by cell. Only as much of the format as util/xlsx.js produces:
// deflated or stored zip entries, inline-string and numeric cells, and the
// hyperlink relationships of a sheet.

import zlib from 'node:zlib';

/** Every file in a zip, by name, as a Buffer. Read from the central directory. */
export function unzip(buffer) {
  const buf = Buffer.from(buffer);
  let end = -1;
  for (let i = buf.length - 22; i >= 0; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('not a zip: no end-of-directory record');
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const files = {};
  for (let n = 0; n < count; n += 1) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('bad central directory entry');
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const extra = buf.readUInt16LE(at + 30);
    const comment = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLength);
    const localName = buf.readUInt16LE(local + 26);
    const localExtra = buf.readUInt16LE(local + 28);
    const start = local + 30 + localName + localExtra;
    const raw = buf.subarray(start, start + size);
    files[name] = method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw);
    at += 46 + nameLength + extra + comment;
  }
  return files;
}

const unescape = (text) => text
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'")
  .replace(/&amp;/g, '&');

const columnIndex = (letters) => [...letters].reduce((n, c) => n * 26 + (c.charCodeAt(0) - 64), 0) - 1;

/** A sheet's cells as rows of strings (numbers as numbers), header first. */
export function sheetRows(xml) {
  const rows = [];
  for (const rowMatch of xml.matchAll(/<row r="(\d+)"[^>]*>(.*?)<\/row>/gs)) {
    const r = Number(rowMatch[1]) - 1;
    const cells = [];
    for (const c of rowMatch[2].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) {
      const col = columnIndex(c[1]);
      const inner = c[3] ?? '';
      const text = /<t[^>]*>(.*?)<\/t>/s.exec(inner);
      const num = /<v>(.*?)<\/v>/s.exec(inner);
      cells[col] = text ? unescape(text[1]) : num ? Number(num[1]) : '';
    }
    rows[r] = Array.from({ length: cells.length }, (_, i) => cells[i] ?? '');
  }
  return rows;
}

/** The style index of each cell, by reference ("C2" → 2). */
export function cellStyles(xml) {
  const out = {};
  for (const c of xml.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>)/g)) {
    const s = /\ss="(\d+)"/.exec(c[2]);
    out[c[1]] = s ? Number(s[1]) : 0;
  }
  return out;
}

/** The hyperlinks of a sheet: cell reference → address. */
export function sheetLinks(files, sheet = 1) {
  const xml = files[`xl/worksheets/sheet${sheet}.xml`]?.toString('utf8') ?? '';
  const rels = files[`xl/worksheets/_rels/sheet${sheet}.xml.rels`]?.toString('utf8') ?? '';
  const targets = {};
  for (const m of rels.matchAll(/<Relationship Id="([^"]+)"[^>]*?Target="([^"]*)"[^>]*?\/>/g)) {
    targets[m[1]] = unescape(m[2]);
  }
  const out = {};
  for (const m of xml.matchAll(/<hyperlink ref="([A-Z]+\d+)" r:id="([^"]+)"\/>/g)) out[m[1]] = targets[m[2]];
  return out;
}

/** A whole workbook: { sheets: { name: rows }, files, xml: { name: sheetXml } }. */
export function readWorkbook(buffer) {
  const files = unzip(buffer);
  const workbook = files['xl/workbook.xml'].toString('utf8');
  const names = [...workbook.matchAll(/<sheet name="([^"]+)" sheetId="(\d+)"/g)].map((m) => [unescape(m[1]), Number(m[2])]);
  const sheets = {};
  const xml = {};
  for (const [name, id] of names) {
    xml[name] = files[`xl/worksheets/sheet${id}.xml`].toString('utf8');
    sheets[name] = sheetRows(xml[name]);
  }
  return { sheets, files, xml };
}
