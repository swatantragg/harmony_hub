import zlib from 'node:zlib';
import { neutralise } from './spreadsheet.js';


const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0 ^ -1;
  for (let i = 0; i < buf.length; i += 1) c = (c >>> 8) ^ CRC_TABLE[(c ^ buf[i]) & 0xff];
  return (c ^ -1) >>> 0;
}


function dosStamp(date) {
  const time = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() / 2) & 0x1f);
  const day = (((date.getFullYear() - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f);
  return { time, day };
}

function zip(files, now = new Date()) {
  const { time, day } = dosStamp(now);
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, contents] of Object.entries(files)) {
    const raw = Buffer.isBuffer(contents) ? contents : Buffer.from(contents, 'utf8');
    const deflated = zlib.deflateRawSync(raw, { level: 9 });
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(raw);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(deflated.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    const entry = Buffer.alloc(46 + nameBuf.length);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt16LE(time, 12);
    entry.writeUInt16LE(day, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(deflated.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(nameBuf.length, 28);
    entry.writeUInt16LE(0, 30);
    entry.writeUInt16LE(0, 32);
    entry.writeUInt16LE(0, 34);
    entry.writeUInt16LE(0, 36);
    entry.writeUInt32LE(0, 38);
    entry.writeUInt32LE(offset, 42);
    nameBuf.copy(entry, 46);
    locals.push(local, deflated);
    central.push(entry);
    offset += local.length + deflated.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(central.length, 8);
  end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, directory, end]);
}


const CONTROL = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;

const esc = (value) =>
  String(value ?? '')
    .replace(CONTROL, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const CELL_MAX = 32_767;
const columnName = (index) => {
  let n = index + 1;
  let name = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
};
// Soft fills for header cells that belong together — the tag categories of the
// tags spreadsheet, each in its own colour. Light enough that black text on any
// of them reads as easily as on white, printed or on screen.
export const PASTELS = [
  'FFFBE0E3', // rose
  'FFFDEBD3', // peach
  'FFFFF4C2', // butter
  'FFD9E8F6', // sky
  'FFDDF1E4', // mint
  'FFE8E0F5', // lavender
  'FFD5EFEE', // aqua
  'FFF3E3D3', // sand
  'FFE4E9F0', // mist
];
/** Over a group of header cells, such as "Tags". */
const GROUP_FILL = 'FFFAE8A6';

// Cell styles, as indexes into cellXfs in styles.xml below.
const STYLE = {
  plain: 0, header: 1, link: 2, group: 3,
  tone: (i) => 4 + (((i % PASTELS.length) + PASTELS.length) % PASTELS.length),
};

function cell(ref, value, { header = false, style = header ? STYLE.header : STYLE.plain } = {}) {
  const s = style ? ` s="${style}"` : '';
  if (value == null || value === '') return `<c r="${ref}"${s}/>`;

  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c r="${ref}"${s}><v>${value}</v></c>`;
  }
  // Everything below is written as an inline string, which Excel still parses
  // for a leading formula character. See util/spreadsheet.js.
  let text = String(neutralise(value));
  if (text.length > CELL_MAX) text = `${text.slice(0, CELL_MAX - 20)}… [truncated]`;
  return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
}

// Excel refuses a sheet with more hyperlinks than this, and a link longer than
// this one. Past either, the address is still in the cell as text.
export const MAX_SHEET_LINKS = 65_000;
const MAX_LINK_LENGTH = 2_000;

/**
 * True for an address that is safe to make clickable. Only http and https: a
 * spreadsheet that opens `javascript:` or `file:` on a click is a spreadsheet
 * somebody can be tricked with.
 */
export const linkable = (value) => {
  const text = String(value ?? '');
  return text.length > 0 && text.length <= MAX_LINK_LENGTH && /^https?:\/\/[^\s"<>]+$/i.test(text);
};
/**
 * One worksheet. A column marked `link: true` has each address written as a
 * real hyperlink — the cell shows the address, and a click opens it. Returns
 * the sheet and the relationships the links need.
 */
function sheetXml({
  columns, rows, freezeHeader = true, filter = true, headerGroups = null, freezeColumns = 0,
}) {
  const widths = columns
    .map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? 18}" customWidth="1"/>`)
    .join('');
  const headerStyle = (c) => (c.tone != null ? STYLE.tone(c.tone) : STYLE.header);

  // One header row, or two when columns are grouped: the group's name across
  // its columns on top, each column's own name under it. A column outside any
  // group has its name in a cell that spans both rows.
  const groups = (headerGroups ?? [])
    .filter((g) => Number.isInteger(g.from) && Number.isInteger(g.to) && g.from <= g.to && g.from >= 0 && g.to < columns.length);
  const headerRows = groups.length ? 2 : 1;
  const merges = [];
  let header;
  if (headerRows === 1) {
    header = `<row r="1">${columns.map((c, i) => cell(`${columnName(i)}1`, c.header, { style: headerStyle(c) })).join('')}</row>`;
  } else {
    const groupAt = (i) => groups.find((g) => i >= g.from && i <= g.to);
    const top = columns.map((c, i) => {
      const g = groupAt(i);
      if (g) return cell(`${columnName(i)}1`, i === g.from ? g.header : '', { style: STYLE.group });
      return cell(`${columnName(i)}1`, c.header, { style: headerStyle(c) });
    }).join('');
    const bottom = columns.map((c, i) => cell(`${columnName(i)}2`, groupAt(i) ? c.header : '', { style: headerStyle(c) })).join('');
    header = `<row r="1" ht="20" customHeight="1">${top}</row><row r="2" ht="20" customHeight="1">${bottom}</row>`;
    for (const g of groups) if (g.to > g.from) merges.push(`${columnName(g.from)}1:${columnName(g.to)}1`);
    columns.forEach((_, i) => { if (!groupAt(i)) merges.push(`${columnName(i)}1:${columnName(i)}2`); });
  }

  const links = [];
  const body = rows
    .map((row, r) => {
      const n = r + headerRows + 1;
      const cells = columns.map((c, i) => {
        const ref = `${columnName(i)}${n}`;
        const value = row[c.key];
        if (c.link && links.length < MAX_SHEET_LINKS && linkable(value)) {
          links.push({ ref, target: String(value) });
          return cell(ref, value, { style: STYLE.link });
        }
        return cell(ref, value);
      }).join('');
      return `<row r="${n}">${cells}</row>`;
    })
    .join('');
  const hyperlinks = links.length
    ? `<hyperlinks>${links.map((l, i) => `<hyperlink ref="${l.ref}" r:id="rId${i + 1}"/>`).join('')}</hyperlinks>`
    : '';
  const rels = links.length
    ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${links.map((l, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${esc(l.target)}" TargetMode="External"/>`).join('\n')}
</Relationships>`
    : null;
  const lastColumn = columnName(Math.max(0, columns.length - 1));
  const lastRow = rows.length + headerRows;

  // Frozen: the header rows, and the first columns when asked — the file name
  // stays in view however far right somebody scrolls.
  const ySplit = freezeHeader ? headerRows : 0;
  const xSplit = Math.max(0, Math.min(columns.length - 1, Number(freezeColumns) || 0));
  let view = '>';
  if (ySplit || xSplit) {
    const pane = ySplit && xSplit ? 'bottomRight' : ySplit ? 'bottomLeft' : 'topRight';
    const topLeft = `${columnName(xSplit)}${ySplit + 1}`;
    view = `><pane${xSplit ? ` xSplit="${xSplit}"` : ''}${ySplit ? ` ySplit="${ySplit}"` : ''} topLeftCell="${topLeft}" activePane="${pane}" state="frozen"/><selection pane="${pane}" activeCell="${topLeft}" sqref="${topLeft}"/>`;
  }

  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><outlinePr summaryBelow="1" summaryRight="1"/></sheetPr>
<dimension ref="A1:${lastColumn}${Math.max(1, lastRow)}"/>
<sheetViews><sheetView workbookViewId="0"${view}</sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${widths}</cols>
<sheetData>${header}${body}</sheetData>
${filter && rows.length ? `<autoFilter ref="A${headerRows}:${lastColumn}${lastRow}"/>` : ''}
${merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}
${hyperlinks}
</worksheet>`;
  return { xml, rels };
}
const safeSheetName = (name, fallback) =>
  String(name ?? '').replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31) || fallback;

export function workbook(sheets, { createdAt = new Date() } = {}) {
  const named = sheets.map((s, i) => ({ ...s, name: safeSheetName(s.name, `Sheet${i + 1}`) }));
  const files = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${named.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
</Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${named.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>
</workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${named.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n')}
<Relationship Id="rId${named.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,

    'xl/styles.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="3">
<font><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FF1F2430"/><name val="Calibri"/></font>
<font><u/><sz val="11"/><color rgb="FF3F33C7"/><name val="Calibri"/></font>
</fonts>
<fills count="${4 + PASTELS.length}">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFEDF0F5"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="${GROUP_FILL}"/><bgColor indexed="64"/></patternFill></fill>
${PASTELS.map((rgb) => `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor indexed="64"/></patternFill></fill>`).join('\n')}
</fills>
<borders count="2">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FFD5DAE1"/></left><right style="thin"><color rgb="FFD5DAE1"/></right><top style="thin"><color rgb="FFD5DAE1"/></top><bottom style="thin"><color rgb="FFD5DAE1"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${4 + PASTELS.length}">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
${PASTELS.map((_, i) => `<xf numFmtId="0" fontId="1" fillId="${4 + i}" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>`).join('\n')}
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`,
  };
  named.forEach((sheet, i) => {
    const { xml, rels } = sheetXml(sheet);
    files[`xl/worksheets/sheet${i + 1}.xml`] = xml;
    if (rels) files[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = rels;
  });
  return zip(files, createdAt);
}
export const safeFilename = (name) =>
  String(name).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 120);
