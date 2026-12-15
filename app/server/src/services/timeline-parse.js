// ── Edit timelines ──────────────────────────────────────────────────────────
// An editor's timeline export says exactly which stretch of which source file
// went into an edit: every clip names its file and its in and out points. This
// module reads the four exports the editing programs write — Premiere / Final
// Cut 7 XML, Final Cut Pro X / Resolve FCPXML, CMX3600 EDL and OpenTimelineIO —
// into one shape:
//
//   { kind, name, fps, clipCount, refs: [{ key, name, names, path,
//     mediaDurationSec, ranges: [[inSec, outSec], …], rangeKnown, absoluteTc,
//     tracks }] }
//
// One `ref` per source file the timeline uses, however many times it is cut
// in; its ranges are merged, in seconds from the start of that file.
//
// Pure: bytes in, plain data out. No Drive, no database, no dependencies — a
// small tolerant XML reader is included because the server carries no XML
// library and the exports are well-formed machine output.
//
// Formats that cannot be read here are named, so the person can be told which
// export to make instead: a Premiere project (.prproj), a Resolve project
// (.drp) and an Avid AAF.

import zlib from 'node:zlib';

export const TIMELINE_EXTENSIONS = ['xml', 'fcpxml', 'edl', 'otio', 'prproj', 'drp', 'aaf'];
/** The largest timeline read. A two-hour feature's XML is a few MB. */
export const TIMELINE_MAX_BYTES = 25 * 1024 * 1024;
const REFS_MAX = 2000;
const RANGES_MAX = 2000;
/** The other names one file was seen under, and how much of a name or a path is kept. */
const NAMES_MAX = 20;
const NAME_MAX = 500;
const PATH_MAX = 2000;

export const KIND_LABEL = {
  fcp7_xml: 'Premiere / Final Cut 7 XML',
  fcpxml: 'Final Cut Pro X / Resolve FCPXML',
  edl: 'CMX3600 EDL',
  otio: 'OpenTimelineIO',
  prproj: 'Premiere project',
  drp: 'DaVinci Resolve project',
  aaf: 'Avid AAF',
};

const EXPORT_HINT = 'Export the timeline instead: Premiere → File → Export → Final Cut Pro XML; '
  + 'Resolve → File → Export → Timeline → FCPXML or OTIO; Final Cut Pro → File → Export XML.';

export const UNSUPPORTED_MESSAGE = {
  prproj: `A Premiere project file holds the whole project, not one timeline, and cannot be read here. ${EXPORT_HINT}`,
  drp: `A Resolve project archive cannot be read here. ${EXPORT_HINT}`,
  aaf: `An Avid AAF cannot be read here. ${EXPORT_HINT}`,
};

/** The extension of a file name, lower case, without the dot. */
export const extOf = (name) => /\.([a-z0-9]{1,8})$/i.exec(String(name ?? ''))?.[1]?.toLowerCase() ?? '';

/** Whether a file is worth opening to see if it is a timeline. */
export const mightBeTimeline = (name) => TIMELINE_EXTENSIONS.includes(extOf(name));

// ── Detection ───────────────────────────────────────────────────────────────

/**
 * What a file is, from its bytes — never from its extension alone: a `.xml`
 * may be anything, and an EDL saved as `.txt` is still an EDL.
 * Returns { kind, text } for a readable timeline, { kind, unsupported: true }
 * for one this module names but cannot read, or null for anything else.
 */
export function detectTimeline(name, buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer ?? '');
  const ext = extOf(name);
  if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    return ext === 'aaf' ? { kind: 'aaf', unsupported: true } : null;
  }
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (ext !== 'prproj') return null;
    let head = '';
    try {
      // Its first bytes only: unpacked whole, a megabyte can be gigabytes.
      head = zlib.gunzipSync(bytes.subarray(0, 4096), { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: 8 * 1024 * 1024 })
        .subarray(0, 8192).toString('utf8');
    } catch {
      return null;
    }
    return /<PremiereData/i.test(head) ? { kind: 'prproj', unsupported: true } : null;
  }
  if (ext === 'drp') return { kind: 'drp', unsupported: true };
  if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) return null; // zip, not a timeline

  const text = bytes.toString('utf8').replace(/^﻿/, '');
  const head = text.slice(0, 8192);
  if (/<xmeml[\s>]/i.test(head)) return { kind: 'fcp7_xml', text };
  if (/<fcpxml[\s>]/i.test(head)) return { kind: 'fcpxml', text };
  if (/"OTIO_SCHEMA"\s*:/.test(head)) return { kind: 'otio', text };
  if (/^\s*TITLE:/m.test(head) && (/^\s*FCM:/m.test(head) || EDL_EVENT.test(head))) return { kind: 'edl', text };
  return null;
}

/** Detects and reads in one step. Throws a readable Error when it cannot. */
export function parseTimeline(name, buffer, options = {}) {
  const found = detectTimeline(name, buffer);
  if (!found) return null;
  if (found.unsupported) return { kind: found.kind, unsupported: true, problem: UNSUPPORTED_MESSAGE[found.kind] };
  const read = { fcp7_xml: parseFcp7, fcpxml: parseFcpxml, edl: parseEdl, otio: parseOtio }[found.kind];
  return { kind: found.kind, ...read(found.text, options) };
}

// ── A small XML reader ──────────────────────────────────────────────────────

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') {
    const code = e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
  }
  const known = e.toLowerCase();
  return Object.hasOwn(ENTITIES, known) ? ENTITIES[known] : m;
});

const NODES_MAX = 2_000_000;
const isSpace = (c) => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f' || c === '\v';

/** The attributes written in a tag. One pass: a tag can be megabytes of nonsense. */
function readAttrs(s) {
  const attrs = {};
  let i = 0;
  while (i < s.length) {
    const eq = s.indexOf('=', i);
    if (eq < 0) break;
    let q = eq + 1;
    while (q < s.length && isSpace(s[q])) q += 1;
    if (s[q] !== '"' && s[q] !== "'") { i = eq + 1; continue; }
    const close = s.indexOf(s[q], q + 1);
    if (close < 0) break;
    let end = eq;
    while (end > i && isSpace(s[end - 1])) end -= 1;
    let start = end;
    while (start > i && !isSpace(s[start - 1]) && s[start - 1] !== '/') start -= 1;
    if (start < end) attrs[s.slice(start, end)] = decode(s.slice(q + 1, close));
    i = close + 1;
  }
  return attrs;
}

/** Where the tag opened at `lt` ends: its ">", one inside a quoted value aside. -1 when it never does. */
function tagEnd(text, lt) {
  let quote = null;
  let last = '';
  for (let i = lt + 1; i < text.length; i += 1) {
    const c = text[i];
    if (quote) { if (c === quote) { quote = null; last = c; } continue; }
    if (c === '>') return i;
    if ((c === '"' || c === "'") && last === '=') { quote = c; continue; }
    if (!isSpace(c)) last = c;
  }
  return -1;
}

/**
 * A tree of { name, attrs, children, text, parent }. Tolerates stray closing
 * tags, and reads a file cut short as far as it goes.
 *
 * Every character is looked at a fixed number of times, whatever the file
 * holds. Anybody who can put a file in the Drive folder can have it read here,
 * in the one thread that serves everybody: a pattern that backtracks let a few
 * hundred kilobytes of "<a <a <a" stop the whole library.
 */
export function parseXml(text) {
  const root = { name: '#root', attrs: {}, children: [], text: '', parent: null };
  const open = new Map(); // how many elements of each name are open, so a stray closer costs nothing
  let node = root;
  let nodes = 0;
  let i = 0;
  const skipTo = (mark, from) => { const at = text.indexOf(mark, from); return at < 0 ? text.length : at + mark.length; };
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    const stop = lt < 0 ? text.length : lt;
    if (stop > i && node !== root) node.text += decode(text.slice(i, stop));
    if (lt < 0) break;

    if (text.startsWith('<!--', lt)) { i = skipTo('-->', lt + 4); continue; }
    if (text.startsWith('<![CDATA[', lt)) {
      i = skipTo(']]>', lt + 9);
      if (node !== root) node.text += text.slice(lt + 9, text.endsWith(']]>', i) ? i - 3 : i);
      continue;
    }
    if (text.startsWith('<?', lt)) { i = skipTo('?>', lt + 2); continue; }
    if (text[lt + 1] === '!') {
      // A DOCTYPE, with or without declarations of its own. Never acted on: no entity it defines is expanded.
      const gt = skipTo('>', lt);
      const sub = text.slice(lt, gt).indexOf('[');
      i = sub >= 0 ? skipTo('>', skipTo(']', lt + sub)) : gt;
      continue;
    }

    const end = tagEnd(text, lt);
    if (end < 0) break; // cut short inside a tag
    i = end + 1;
    if (text[lt + 1] === '/') {
      const name = text.slice(lt + 2, end).trim();
      if (!open.get(name)) continue;
      while (node.name !== name) { open.set(node.name, open.get(node.name) - 1); node = node.parent; }
      open.set(name, open.get(name) - 1);
      node = node.parent;
      continue;
    }
    const empty = text[end - 1] === '/';
    const tag = text.slice(lt + 1, empty ? end - 1 : end);
    const name = /^[^\s/>!?]+/.exec(tag)?.[0];
    if (!name) continue;
    nodes += 1;
    if (nodes > NODES_MAX) throw new Error('This timeline has too many parts to be read.');
    const child = { name, attrs: readAttrs(tag.slice(name.length)), children: [], text: '', parent: node };
    node.children.push(child);
    if (!empty) { node = child; open.set(name, (open.get(name) ?? 0) + 1); }
  }
  return root;
}

const kids = (node, name) => (node?.children ?? []).filter((c) => c.name === name);
const kid = (node, name) => (node?.children ?? []).find((c) => c.name === name) ?? null;
const textIn = (node, name) => kid(node, name)?.text?.trim() ?? '';

/** Every element of that name below a node, in the order they are written, however deep. */
function* walk(node, name) {
  const stack = [{ list: node?.children ?? [], at: 0 }];
  while (stack.length) {
    const here = stack[stack.length - 1];
    if (here.at >= here.list.length) { stack.pop(); continue; }
    const c = here.list[here.at];
    here.at += 1;
    if (c.name === name) yield c;
    if (c.children.length) stack.push({ list: c.children, at: 0 });
  }
}

// ── Shared helpers ──────────────────────────────────────────────────────────

const round3 = (n) => Math.round(n * 1000) / 1000;

/** The last part of a path or file URL, decoded: "file:///Vol/A%20B.mp4" → "A B.mp4". */
export function baseName(pathOrUrl) {
  let s = String(pathOrUrl ?? '').trim();
  if (!s) return '';
  try { s = decodeURIComponent(s); } catch { /* keep as is */ }
  return s.split(/[/\\]/).filter(Boolean).pop() ?? '';
}

/** "Clip_01.MP4" → "clip 01": compares names the way a person would. */
export function normName(name) {
  return String(name ?? '')
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .toLowerCase()
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[_\-.\s]+/g, ' ')
    .trim();
}

/** Overlapping or touching ranges folded into one, in order. */
export function mergeRanges(ranges, gap = 0.1) {
  const sorted = ranges
    .filter((r) => Array.isArray(r) && Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[1] > r[0])
    .map(([a, b]) => [round3(Math.max(0, a)), round3(b)])
    .sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1] + gap) last[1] = Math.max(last[1], r[1]);
    else out.push([...r]);
  }
  return out;
}

/** A name or a path as text of a sane length; anything else a file puts there (an object, a list) is nothing. */
const textOf = (value, max) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, max) : '');

/** Collects clips into one ref per source file. */
function collector() {
  const refs = new Map();
  let clipCount = 0;
  return {
    add({ name, altNames = [], path = null, mediaDurationSec = null, inSec, outSec, track = 'video', rangeKnown = true, absoluteTc = false }) {
      const from = textOf(path, PATH_MAX);
      const primary = textOf(name, NAME_MAX) || baseName(from).slice(0, NAME_MAX);
      if (!primary) return;
      const dur = Number.isFinite(mediaDurationSec) && mediaDurationSec > 0 ? round3(mediaDurationSec) : null;
      const key = `${normName(primary)}|${dur == null ? '' : dur.toFixed(1)}`;
      let ref = refs.get(key);
      if (!ref) {
        if (refs.size >= REFS_MAX) return;
        ref = { key, name: primary, names: [], path: from || null, mediaDurationSec: dur, ranges: [], rangeKnown: true, absoluteTc: false, tracks: [] };
        refs.set(key, ref);
      }
      for (const n of [primary, ...altNames, baseName(from)]) {
        if (ref.names.length >= NAMES_MAX) break;
        const t = textOf(n, NAME_MAX);
        if (t && !ref.names.includes(t)) ref.names.push(t);
      }
      if (!ref.tracks.includes(track)) ref.tracks.push(track);
      clipCount += 1;
      if (!rangeKnown || !(Number.isFinite(inSec) && Number.isFinite(outSec) && outSec > inSec)) return;
      if (absoluteTc) ref.absoluteTc = true;
      if (ref.ranges.length < RANGES_MAX) ref.ranges.push([inSec, outSec]);
    },
    result() {
      const list = [...refs.values()].map((r) => {
        const ranges = mergeRanges(r.ranges);
        return { ...r, ranges, rangeKnown: ranges.length > 0 };
      });
      return { refs: list, clipCount };
    },
  };
}

// ── Premiere / Final Cut 7 XML (xmeml) ──────────────────────────────────────
// Clip in and out points are frames counted from the first frame of the source
// file, at the clip's <rate>, so they need no timecode arithmetic.

function rateOf(node) {
  const rate = kid(node, 'rate');
  if (!rate) return null;
  const base = Number(textIn(rate, 'timebase'));
  if (!Number.isFinite(base) || base <= 0) return null;
  return /^true$/i.test(textIn(rate, 'ntsc')) ? (base * 1000) / 1001 : base;
}

function parseFcp7(text) {
  const root = parseXml(text);
  const files = new Map();
  for (const f of walk(root, 'file')) {
    const id = f.attrs.id;
    if (!id || f.children.length === 0 || files.has(id)) continue;
    const fps = rateOf(f) ?? rateOf(kid(f, 'timecode'));
    const frames = Number(textIn(f, 'duration'));
    files.set(id, {
      name: textIn(f, 'name'),
      path: textIn(f, 'pathurl') || null,
      fps,
      durationSec: fps && Number.isFinite(frames) && frames > 0 ? frames / fps : null,
    });
  }

  const sequences = [...walk(root, 'sequence')];
  const top = sequences[0] ?? null;
  const seqFps = rateOf(top) ?? 25;
  const out = collector();

  for (const seq of sequences) {
    const media = kid(seq, 'media');
    for (const track of ['video', 'audio']) {
      for (const t of kids(kid(media, track), 'track')) {
        for (const clip of kids(t, 'clipitem')) {
          const fileNode = kid(clip, 'file');
          if (!fileNode) continue; // a nested sequence, a title, a generator
          const id = fileNode.attrs.id;
          const def = (id && files.get(id)) || {
            name: textIn(fileNode, 'name'), path: textIn(fileNode, 'pathurl') || null, fps: rateOf(fileNode), durationSec: null,
          };
          const fps = rateOf(clip) ?? def.fps ?? rateOf(seq) ?? seqFps;
          const inF = Number(textIn(clip, 'in'));
          const outF = Number(textIn(clip, 'out'));
          const known = Number.isFinite(inF) && Number.isFinite(outF) && inF >= 0 && outF > inF;
          out.add({
            name: def.name || textIn(clip, 'name'),
            altNames: [textIn(clip, 'name')],
            path: def.path,
            mediaDurationSec: def.durationSec,
            inSec: known ? inF / fps : null,
            outSec: known ? outF / fps : null,
            rangeKnown: known,
            track,
          });
        }
      }
    }
  }
  return { name: textOf(textIn(top, 'name'), NAME_MAX) || null, fps: round3(seqFps), ...out.result() };
}

// ── FCPXML (Final Cut Pro X, DaVinci Resolve) ───────────────────────────────
// Times are rational seconds: "3600/25s", "10s". An asset's `start` is the
// timecode its media begins at, so a clip's `start` minus the asset's is the
// offset into the file.

export function fcpTime(value) {
  const s = String(value ?? '').trim();
  if (!s) return 0;
  const m = /^(-?\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?s?$/.exec(s);
  if (!m) return 0;
  const n = Number(m[1]);
  const d = m[2] == null ? 1 : Number(m[2]);
  return d ? n / d : 0;
}

function parseFcpxml(text) {
  const root = parseXml(text);
  const assets = new Map();
  const formats = new Map();
  for (const f of walk(root, 'format')) {
    const fd = fcpTime(f.attrs.frameDuration);
    if (f.attrs.id && fd > 0) formats.set(f.attrs.id, 1 / fd);
  }
  for (const a of walk(root, 'asset')) {
    if (!a.attrs.id) continue;
    const rep = kid(a, 'media-rep');
    const src = rep?.attrs?.src || a.attrs.src || '';
    assets.set(a.attrs.id, {
      name: baseName(src) || a.attrs.name || '',
      alt: a.attrs.name || '',
      path: src || null,
      start: fcpTime(a.attrs.start),
      durationSec: fcpTime(a.attrs.duration) || null,
      hasVideo: a.attrs.hasVideo !== '0',
    });
  }

  const out = collector();
  const addUse = (asset, mediaIn, mediaOut, track) => {
    out.add({
      name: asset.name,
      altNames: [asset.alt],
      path: asset.path,
      mediaDurationSec: asset.durationSec,
      inSec: mediaIn - asset.start,
      outSec: mediaOut - asset.start,
      track,
    });
  };

  for (const clip of walk(root, 'asset-clip')) {
    const asset = assets.get(clip.attrs.ref);
    if (!asset) continue;
    const start = clip.attrs.start != null ? fcpTime(clip.attrs.start) : asset.start;
    addUse(asset, start, start + fcpTime(clip.attrs.duration), asset.hasVideo ? 'video' : 'audio');
  }
  // <video>/<audio> inside a <clip>: the clip shows a window of its own
  // timeline, and the media sits in that timeline at `offset`.
  for (const tag of ['video', 'audio']) {
    for (const el of walk(root, tag)) {
      const asset = assets.get(el.attrs.ref);
      if (!asset) continue;
      const s = el.attrs.start != null ? fcpTime(el.attrs.start) : asset.start;
      const o = fcpTime(el.attrs.offset);
      const d = fcpTime(el.attrs.duration);
      const parent = el.parent?.name === 'clip' ? el.parent : null;
      let from = o;
      let to = o + d;
      if (parent) {
        const cs = fcpTime(parent.attrs.start);
        const cd = fcpTime(parent.attrs.duration);
        if (cd > 0) { from = Math.max(o, cs); to = Math.min(o + d, cs + cd); }
      }
      if (to <= from) continue;
      addUse(asset, s + (from - o), s + (to - o), tag);
    }
  }

  const project = walk(root, 'project').next().value ?? null;
  const seq = project ? kid(project, 'sequence') : walk(root, 'sequence').next().value ?? null;
  const fps = formats.get(seq?.attrs?.format) ?? [...formats.values()][0] ?? null;
  return { name: textOf(project?.attrs?.name, NAME_MAX) || null, fps: fps ? round3(fps) : null, ...out.result() };
}

// ── CMX3600 EDL ─────────────────────────────────────────────────────────────
// 001  AX  V  C  00:00:10:00 00:00:15:00 01:00:00:00 01:00:05:00
// * FROM CLIP NAME: interview.mp4
//
// The source in/out are timecode. A file with no timecode of its own (a phone
// video, a screen recording) starts at 00:00:00:00, so they are seconds into
// the file; a camera file that carries timecode does not, which matching spots
// (absoluteTc) when a range runs past the end of the file. An EDL does not say
// its frame rate: FCM says drop-frame (29.97), and otherwise the highest frame
// number seen gives it away — or the caller says.

const TC = '(\\d{1,2}[:;.]\\d\\d[:;.]\\d\\d[:;.]\\d\\d)';
const EDL_EVENT = new RegExp(`^\\s*(\\d{1,6})\\s+(\\S+)\\s+(\\S+)\\s+(C|D|W\\d+|K\\S*)\\s+(?:(\\d+)\\s+)?${TC}\\s+${TC}\\s+${TC}\\s+${TC}`, 'm');
const EDL_EVENT_LINE = new RegExp(EDL_EVENT.source);

const tcParts = (tc) => tc.split(/[:;.]/).map(Number);

function parseEdl(text, { fps: givenFps } = {}) {
  const lines = text.split(/\r?\n/);
  const title = lines.find((l) => /^\s*TITLE:/.test(l))?.replace(/^\s*TITLE:\s*/, '').trim() || null;
  const dropFrame = lines.some((l) => /^\s*FCM:\s*DROP/i.test(l));
  const events = [];
  let last = null;
  let maxFrame = 0;
  for (const line of lines) {
    const m = EDL_EVENT_LINE.exec(line);
    if (m) {
      const [, , reel, track, , , srcIn, srcOut] = m;
      for (const tc of [srcIn, srcOut]) maxFrame = Math.max(maxFrame, tcParts(tc)[3]);
      last = { reel, track, srcIn, srcOut, name: null, path: null };
      events.push(last);
      continue;
    }
    const c = /^\s*\*\s*(FROM|TO) CLIP NAME:(.*)$/i.exec(line);
    if (c && last) {
      const name = c[2].trim();
      if (name && (c[1].toUpperCase() === 'TO' || !last.name)) last.name = name;
      continue;
    }
    const f = /^\s*\*\s*SOURCE FILE:(.*)$/i.exec(line);
    if (f && last) last.path = f[1].trim() || last.path;
  }

  const fps = Number(givenFps) > 0 ? Number(givenFps)
    : dropFrame ? 30000 / 1001
      : maxFrame >= 30 ? 60 : maxFrame >= 25 ? 30 : maxFrame >= 24 ? 25 : 25;
  const seconds = (tc) => {
    const [h, m, s, f] = tcParts(tc);
    return h * 3600 + m * 60 + s + f / fps;
  };

  const out = collector();
  for (const e of events) {
    if (/^(BL|BLACK|BARS)$/i.test(e.reel)) continue;
    const name = e.name || baseName(e.path) || (/^(AX|AUX)$/i.test(e.reel) ? '' : e.reel);
    if (!name) continue;
    const isAudio = /^A/i.test(e.track) && !/V/i.test(e.track);
    out.add({
      name,
      path: e.path,
      inSec: seconds(e.srcIn),
      outSec: seconds(e.srcOut),
      track: isAudio ? 'audio' : 'video',
      absoluteTc: true,
    });
  }
  return { name: textOf(title, NAME_MAX) || null, fps: round3(fps), ...out.result() };
}

// ── OpenTimelineIO ──────────────────────────────────────────────────────────

const OTIO_DEPTH_MAX = 200;
const rt = (t) => (t && Number(t.rate) > 0 ? Number(t.value) / Number(t.rate) : null);

function parseOtio(text) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error('This OTIO file is not valid JSON, so it could not be read.');
  }
  const out = collector();
  let fps = null;
  const visit = (node, trackKind, depth = 0) => {
    if (!node || typeof node !== 'object') return;
    if (depth > OTIO_DEPTH_MAX) throw new Error('The tracks of this OTIO file are nested too deep to be read.');
    const schema = textOf(node.OTIO_SCHEMA, 100);
    const children = Array.isArray(node.children) ? node.children : [];
    if (schema.startsWith('Timeline.')) return visit(node.tracks, trackKind, depth + 1);
    if (schema.startsWith('Track.')) {
      const kind = /audio/i.test(textOf(node.kind, 100)) ? 'audio' : 'video';
      for (const c of children) visit(c, kind, depth + 1);
      return;
    }
    if (schema.startsWith('Stack.')) {
      for (const c of children) visit(c, trackKind, depth + 1);
      return;
    }
    if (!schema.startsWith('Clip.')) return;
    const ref = node.media_reference
      ?? node.media_references?.[node.active_media_reference_key ?? 'DEFAULT_MEDIA']
      ?? null;
    const refSchema = textOf(ref?.OTIO_SCHEMA, 100);
    if (refSchema.startsWith('ImageSequenceReference') || refSchema.startsWith('GeneratorReference')) return;
    const url = textOf(ref?.target_url, PATH_MAX) || null;
    const avail = ref?.available_range ?? null;
    const range = node.source_range ?? avail;
    const start = rt(range?.start_time);
    const dur = rt(range?.duration);
    const availStart = rt(avail?.start_time) ?? 0;
    if (!fps && Number(range?.duration?.rate) > 0) fps = Number(range.duration.rate);
    const known = Number.isFinite(start) && Number.isFinite(dur) && dur > 0;
    out.add({
      name: baseName(url) || textOf(node.name, NAME_MAX) || textOf(ref?.name, NAME_MAX),
      altNames: [node.name, ref?.name],
      path: url,
      mediaDurationSec: rt(avail?.duration),
      inSec: known ? start - availStart : null,
      outSec: known ? start - availStart + dur : null,
      rangeKnown: known,
      track: trackKind ?? 'video',
    });
  };
  visit(doc, null);
  return { name: textOf(doc?.name, NAME_MAX) || null, fps: fps ? round3(fps) : null, ...out.result() };
}
