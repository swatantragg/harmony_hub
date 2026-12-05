// How long an audio or video file plays, read from a few kilobytes of it.
//
// Google Drive reports a duration for video it has processed, and never for
// audio. Downloading a whole master to time it is not an option, so this reads
// the container's own header — the first part of the file, and for a couple of
// formats the end of it — the way a player does before it starts.
//
// Pure: every read goes through `read(offset, length)`, which the caller backs
// with Drive range requests, or with a Buffer in the tests. Anything it cannot
// make sense of is `null`, never a guess dressed up as a number.

/** How much of the start of a file is read first. Most headers are in the first few KB. */
export const HEAD_BYTES = 256 * 1024;
/** How much of the end, for formats that keep their length there (Ogg, MP3 tags). */
export const TAIL_BYTES = 64 * 1024;

const MEDIA_MIME = /^(audio|video)\//i;

/** Whether a file plays, so has a duration worth showing. */
export const isTimed = (asset) =>
  ['Audio', 'Video'].includes(asset?.family) || MEDIA_MIME.test(String(asset?.mimeType || asset?.drive?.mimeType || ''));

const ascii = (buf, at, n) => (buf.length >= at + n ? buf.toString('latin1', at, at + n) : '');

/** The longest a library file could sensibly play: two days. Past that it is a misread. */
const MAX_SECONDS = 48 * 3600;
const sane = (sec) => (Number.isFinite(sec) && sec >= 0 && sec <= MAX_SECONDS ? sec : null);

// ── Detecting the container ──────────────────────────────────────────────────

/** Where the audio starts after an ID3v2 tag, or 0 when there is none. */
export function id3Skip(buf, at = 0) {
  if (ascii(buf, at, 3) !== 'ID3' || buf.length < at + 10) return 0;
  const flags = buf[at + 5];
  const size = ((buf[at + 6] & 0x7f) << 21) | ((buf[at + 7] & 0x7f) << 14) | ((buf[at + 8] & 0x7f) << 7) | (buf[at + 9] & 0x7f);
  return 10 + size + (flags & 0x10 ? 10 : 0);
}

export function sniff(head) {
  if (!head || head.length < 12) return null;
  const four = ascii(head, 0, 4);
  if ((four === 'RIFF' || four === 'RF64') && ascii(head, 8, 4) === 'WAVE') return 'wav';
  if (four === 'FORM' && ['AIFF', 'AIFC'].includes(ascii(head, 8, 4))) return 'aiff';
  if (four === 'fLaC') return 'flac';
  if (four === 'OggS') return 'ogg';
  if (head.readUInt32BE(0) === 0x1a45dfa3) return 'ebml';
  if (['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].includes(ascii(head, 4, 4))) return 'mp4';
  const skip = id3Skip(head);
  if (skip && ascii(head, skip, 4) === 'fLaC') return 'flac';
  if (skip || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) {
    // ADTS AAC and MPEG audio share the sync word; the layer bits tell them apart.
    const at = skip;
    if (head.length > at + 1 && head[at] === 0xff && (head[at + 1] & 0xf6) === 0xf0) return 'adts';
    return 'mp3';
  }
  return null;
}

// ── WAV ──────────────────────────────────────────────────────────────────────

function wavDuration(head, size) {
  const rf64 = ascii(head, 0, 4) === 'RF64';
  let at = 12;
  let byteRate = 0;
  let dataSize = null;
  let dataStart = null;
  let ds64Data = null;
  while (at + 8 <= head.length) {
    const id = ascii(head, at, 4);
    const len = head.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === 'ds64' && head.length >= body + 16) {
      ds64Data = Number(head.readBigUInt64LE(body + 8));
    } else if (id === 'fmt ' && head.length >= body + 12) {
      byteRate = head.readUInt32LE(body + 8);
    } else if (id === 'data') {
      dataStart = body;
      dataSize = rf64 && len === 0xffffffff && ds64Data != null ? ds64Data : len;
      break;
    }
    at = body + len + (len % 2);
  }
  if (!byteRate || dataStart == null) return null;
  const room = size ? Math.max(0, size - dataStart) : Infinity;
  // Streamed recorders leave 0 or 0xFFFFFFFF here and never come back for it.
  const bytes = !dataSize || dataSize === 0xffffffff ? room : Math.min(dataSize, room);
  return Number.isFinite(bytes) ? bytes / byteRate : null;
}

// ── AIFF ─────────────────────────────────────────────────────────────────────

/** An 80-bit IEEE 754 extended float, as AIFF writes its sample rate. */
function extended(buf, at) {
  const exp = ((buf[at] & 0x7f) << 8) | buf[at + 1];
  const mant = buf.readUInt32BE(at + 2) * 2 ** 32 + buf.readUInt32BE(at + 6);
  if (!exp && !mant) return 0;
  const value = mant * 2 ** (exp - 16383 - 63);
  return buf[at] & 0x80 ? -value : value;
}

function aiffDuration(head) {
  let at = 12;
  while (at + 8 <= head.length) {
    const id = ascii(head, at, 4);
    const len = head.readUInt32BE(at + 4);
    const body = at + 8;
    if (id === 'COMM' && head.length >= body + 18) {
      const frames = head.readUInt32BE(body + 2);
      const rate = extended(head, body + 8);
      return rate > 0 ? frames / rate : null;
    }
    at = body + len + (len % 2);
  }
  return null;
}

// ── FLAC ─────────────────────────────────────────────────────────────────────

function flacDuration(head) {
  const at = ascii(head, 0, 4) === 'fLaC' ? 0 : id3Skip(head);
  if (ascii(head, at, 4) !== 'fLaC' || head.length < at + 8 + 18) return null;
  if ((head[at + 4] & 0x7f) !== 0) return null; // STREAMINFO is always first
  const info = at + 8;
  const rate = (head[info + 10] << 12) | (head[info + 11] << 4) | (head[info + 12] >> 4);
  const samples = (head[info + 13] & 0x0f) * 2 ** 32 + head.readUInt32BE(info + 14);
  return rate > 0 && samples > 0 ? samples / rate : null;
}

// ── MPEG audio (MP3) ─────────────────────────────────────────────────────────

const BITRATES = {
  // [version-is-MPEG1][layer] → kbps by index
  '1-1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  '1-2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  '1-3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  '2-1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  '2-2': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  '2-3': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

/** One MPEG audio frame header, or null when these four bytes are not one. */
export function mpegFrame(buf, at) {
  if (at + 4 > buf.length || buf[at] !== 0xff || (buf[at + 1] & 0xe0) !== 0xe0) return null;
  const version = (buf[at + 1] >> 3) & 3; // 0 = 2.5, 2 = 2, 3 = 1
  const layerBits = (buf[at + 1] >> 1) & 3; // 1 = III, 2 = II, 3 = I
  const bitrateIndex = buf[at + 2] >> 4;
  const rateIndex = (buf[at + 2] >> 2) & 3;
  if (version === 1 || layerBits === 0 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return null;
  const layer = 4 - layerBits;
  const mpeg1 = version === 3;
  const kbps = BITRATES[`${mpeg1 ? 1 : 2}-${layer}`][bitrateIndex];
  const rate = RATES[version][rateIndex];
  const padding = (buf[at + 2] >> 1) & 1;
  const mono = (buf[at + 3] >> 6) === 3;
  const samples = layer === 1 ? 384 : layer === 2 ? 1152 : mpeg1 ? 1152 : 576;
  const length = layer === 1
    ? (Math.floor((12 * kbps * 1000) / rate) + padding) * 4
    : Math.floor(((samples / 8) * kbps * 1000) / rate) + padding;
  return { mpeg1, layer, kbps, rate, samples, length, mono };
}

function mp3Duration(head, size, tail) {
  let at = id3Skip(head);
  // Some files carry two tags back to back.
  while (ascii(head, at, 3) === 'ID3') {
    const more = id3Skip(head, at);
    if (!more) break;
    at += more;
  }
  // The first real frame: one whose successor is where its length says.
  let frame = null;
  const limit = Math.min(head.length - 4, at + 64 * 1024);
  for (; at < limit; at += 1) {
    const f = mpegFrame(head, at);
    if (!f || f.length < 24) continue;
    const next = mpegFrame(head, at + f.length);
    if (next && next.rate === f.rate && next.layer === f.layer) { frame = f; break; }
    if (at + f.length >= head.length - 4 && size && head.length >= size) { frame = f; break; }
  }
  if (!frame) return null;

  // A VBR file says how many frames it has, in a Xing/Info or VBRI header.
  const side = frame.mpeg1 ? (frame.mono ? 17 : 32) : (frame.mono ? 9 : 17);
  const xing = at + 4 + side;
  const tagName = ascii(head, xing, 4);
  if ((tagName === 'Xing' || tagName === 'Info') && head.length >= xing + 12) {
    const flags = head.readUInt32BE(xing + 4);
    if (flags & 1) {
      const frames = head.readUInt32BE(xing + 8);
      if (frames > 0) return (frames * frame.samples) / frame.rate;
    }
  }
  const vbri = at + 4 + 32;
  if (ascii(head, vbri, 4) === 'VBRI' && head.length >= vbri + 18) {
    const frames = head.readUInt32BE(vbri + 14);
    if (frames > 0) return (frames * frame.samples) / frame.rate;
  }

  // Otherwise constant bit rate: the bytes of audio over the rate they play at.
  if (!size) return null;
  let end = size;
  if (tail && tail.length >= 128 && ascii(tail, tail.length - 128, 3) === 'TAG') end -= 128;
  const bytes = end - at;
  return bytes > 0 ? (bytes * 8) / (frame.kbps * 1000) : null;
}

// ── ADTS AAC ─────────────────────────────────────────────────────────────────

const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

function adtsDuration(head, size) {
  let at = id3Skip(head);
  let frames = 0;
  let bytes = 0;
  let rate = 0;
  while (at + 7 <= head.length && frames < 2000) {
    if (head[at] !== 0xff || (head[at + 1] & 0xf6) !== 0xf0) break;
    const rateIndex = (head[at + 2] >> 2) & 0x0f;
    rate = AAC_RATES[rateIndex] ?? 0;
    const length = ((head[at + 3] & 0x03) << 11) | (head[at + 4] << 3) | (head[at + 5] >> 5);
    if (!rate || length < 7) break;
    frames += 1;
    bytes += length;
    at += length;
  }
  if (!frames || !rate) return null;
  // Every frame here was counted, or the rest is estimated from their average length.
  const total = size && at < size ? Math.round((frames * (size - id3Skip(head))) / bytes) : frames;
  return (total * 1024) / rate;
}

// ── MP4, M4A, MOV ────────────────────────────────────────────────────────────

/** The box at `at` in `buf`: its type, where its contents start, and where it ends. */
function box(buf, at, fileEnd) {
  if (at + 8 > buf.length) return null;
  let size = buf.readUInt32BE(at);
  const type = ascii(buf, at, 4 + 4).slice(4);
  let header = 8;
  if (size === 1) {
    if (at + 16 > buf.length) return null;
    size = Number(buf.readBigUInt64BE(at + 8));
    header = 16;
  } else if (size === 0) {
    size = fileEnd - at;
  }
  if (size < header) return null;
  return { type, start: at + header, end: at + size };
}

function mvhd(buf, start) {
  const version = buf[start];
  if (version === 1) {
    if (buf.length < start + 32) return null;
    const scale = buf.readUInt32BE(start + 20);
    const length = Number(buf.readBigUInt64BE(start + 24));
    return scale ? length / scale : null;
  }
  if (buf.length < start + 20) return null;
  const scale = buf.readUInt32BE(start + 12);
  const length = buf.readUInt32BE(start + 16);
  return scale && length !== 0xffffffff ? length / scale : null;
}

/** The movie header inside a moov box held whole in `buf`. */
function moovDuration(buf, from, to) {
  let at = from;
  while (at + 8 <= Math.min(to, buf.length)) {
    const b = box(buf, at, to);
    if (!b || b.end <= at) return null;
    if (b.type === 'mvhd') return mvhd(buf, b.start);
    at = b.end;
  }
  return null;
}

async function mp4Duration(read, head, size) {
  // Walk the top-level boxes. The moov box is at the start of a file prepared
  // for streaming, and after the (huge) media data otherwise — one jump away.
  let at = 0;
  let buf = head;
  let base = 0;
  for (let hops = 0; hops < 64; hops += 1) {
    if (size && at >= size) return null;
    if (at - base + 16 > buf.length) {
      buf = await read(at, 64 * 1024);
      base = at;
      if (!buf || buf.length < 8) return null;
    }
    const b = box(buf, at - base, (size || Infinity) - base);
    if (!b) return null;
    const end = b.end + base;
    if (!Number.isFinite(end)) return null;
    if (b.type === 'moov') {
      // mvhd is the first thing in moov; the first few KB of it are enough.
      let moov = buf;
      let moovBase = base;
      if (b.start + 4096 > buf.length && (!size || b.start + base < size)) {
        moov = await read(b.start + base, 64 * 1024);
        moovBase = b.start + base;
        if (!moov) return null;
      }
      return moovDuration(moov, b.start + base - moovBase, end - moovBase);
    }
    if (end <= at) return null;
    at = end;
  }
  return null;
}

// ── Ogg (Vorbis, Opus) ───────────────────────────────────────────────────────

function oggDuration(head, tail) {
  if (!tail) return null;
  const segments = head[26];
  const packet = 27 + segments;
  let rate = 0;
  let preskip = 0;
  if (ascii(head, packet, 7) === '\x01vorbis' && head.length >= packet + 16) {
    rate = head.readUInt32LE(packet + 12);
  } else if (ascii(head, packet, 8) === 'OpusHead' && head.length >= packet + 12) {
    rate = 48000; // Opus granules always count at 48 kHz
    preskip = head.readUInt16LE(packet + 10);
  } else if (ascii(head, packet, 5) === '\x7fFLAC' && head.length >= packet + 9 + 8 + 18) {
    const info = packet + 9 + 8;
    rate = (head[info + 10] << 12) | (head[info + 11] << 4) | (head[info + 12] >> 4);
  }
  if (!rate) return null;
  // The last page's granule position is the number of samples played.
  for (let at = tail.length - 27; at >= 0; at -= 1) {
    if (tail[at] !== 0x4f || ascii(tail, at, 4) !== 'OggS') continue;
    const granule = Number(tail.readBigInt64LE(at + 6));
    if (granule > 0) return Math.max(0, granule - preskip) / rate;
  }
  return null;
}

// ── Matroska, WebM ───────────────────────────────────────────────────────────

function vint(buf, at, keepMarker) {
  const first = buf[at];
  if (first === undefined || first === 0) return null;
  let length = 1;
  while (length <= 8 && !(first & (0x80 >> (length - 1)))) length += 1;
  if (length > 8 || at + length > buf.length) return null;
  let value = keepMarker ? first : first & (0xff >> length);
  let unknown = value === (0xff >> length);
  for (let i = 1; i < length; i += 1) {
    value = value * 256 + buf[at + i];
    if (buf[at + i] !== 0xff) unknown = false;
  }
  return { value, length, unknown: !keepMarker && unknown };
}

const EBML_SEGMENT = 0x18538067;
const EBML_INFO = 0x1549a966;
const EBML_SCALE = 0x2ad7b1;
const EBML_DURATION = 0x4489;

function ebmlDuration(head) {
  let at = 0;
  let end = head.length;
  let scale = 1_000_000;
  let length = null;
  while (at < end) {
    const id = vint(head, at, true);
    if (!id) return null;
    const size = vint(head, at + id.length, false);
    if (!size) return null;
    const body = at + id.length + size.length;
    if (id.value === EBML_SEGMENT) { at = body; continue; } // step inside
    if (id.value === EBML_INFO) {
      end = size.unknown ? head.length : Math.min(head.length, body + size.value);
      at = body;
      continue;
    }
    if (id.value === EBML_SCALE) {
      let v = 0;
      for (let i = 0; i < size.value; i += 1) v = v * 256 + head[body + i];
      if (v) scale = v;
    } else if (id.value === EBML_DURATION) {
      if (size.value === 8 && body + 8 <= head.length) length = head.readDoubleBE(body);
      else if (size.value === 4 && body + 4 <= head.length) length = head.readFloatBE(body);
    }
    if (size.unknown) return null;
    at = body + size.value;
  }
  return length != null ? (length * scale) / 1e9 : null;
}

// ── Putting it together ──────────────────────────────────────────────────────

/**
 * Seconds of playing time, or null.
 *
 * `read(offset, length)` resolves to a Buffer of up to `length` bytes from
 * `offset`, or null. `size` is the file's size in bytes, when known.
 */
export async function probeDuration({ read, size = 0, mimeType = '', name = '' }) {
  const head = await read(0, size ? Math.min(HEAD_BYTES, size) : HEAD_BYTES);
  if (!head || head.length < 12) return null;
  // An MP3 that starts with padding instead of a frame or a tag still says what it is.
  const kind = sniff(head)
    ?? (/mpeg|mp3/i.test(String(mimeType)) || /\.mp3$/i.test(String(name)) ? 'mp3' : null);
  const tailOf = async () => {
    if (!size) return null;
    if (head.length >= size) return head;
    const from = Math.max(0, size - TAIL_BYTES);
    return read(from, size - from);
  };
  let seconds = null;
  switch (kind) {
    case 'wav': seconds = wavDuration(head, size); break;
    case 'aiff': seconds = aiffDuration(head); break;
    case 'flac': seconds = flacDuration(head); break;
    case 'mp3': seconds = mp3Duration(head, size, size && size > head.length ? await tailOf() : head); break;
    case 'adts': seconds = adtsDuration(head, size); break;
    case 'mp4': seconds = await mp4Duration(read, head, size); break;
    case 'ogg': seconds = oggDuration(head, await tailOf()); break;
    case 'ebml': seconds = ebmlDuration(head); break;
    default: seconds = null;
  }
  return sane(seconds);
}

/** `probeDuration` over a Buffer already in memory — for tests and small files. */
export const durationOfBuffer = (buf, hints = {}) => probeDuration({
  ...hints,
  size: buf.length,
  read: async (offset, length) => buf.subarray(offset, offset + length),
});
