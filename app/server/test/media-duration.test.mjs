// Playing time read from the first few kilobytes of a file, as pure logic: the
// files here are put together byte by byte, the way each format lays out its
// header, so what is pinned down is the parsing — and that anything it cannot
// make sense of is null, never a made-up number.
//
// Large files are "sparse": only the bytes a parser should read exist, and a
// read anywhere else returns zeros. That proves a 6 GB video is timed from a
// few KB at its start and end, not by reading it.

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

const {
  probeDuration, durationOfBuffer, sniff, id3Skip, mpegFrame, isTimed, HEAD_BYTES, TAIL_BYTES,
} = await import('../src/util/media-duration.js');

// ── Building files ──────────────────────────────────────────────────────────

const u16le = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32le = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64le = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const i64le = (n) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; };
const u16be = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32be = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const u64be = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; };
const text = (s) => Buffer.from(s, 'latin1');
const cat = (...parts) => Buffer.concat(parts);

/**
 * A file of `size` bytes where only `pieces` ({ at, bytes }) hold anything.
 * Counts what was read, so a test can say a parser did not read the middle.
 */
function sparse(size, pieces) {
  const reads = [];
  const read = async (offset, length) => {
    reads.push([offset, length]);
    const n = Math.max(0, Math.min(length, size - offset));
    const out = Buffer.alloc(n);
    for (const { at, bytes } of pieces) {
      const from = Math.max(at, offset);
      const to = Math.min(at + bytes.length, offset + n);
      if (from < to) bytes.copy(out, from - offset, from - at, to - at);
    }
    return out;
  };
  return { read, size, reads, bytesRead: () => reads.reduce((t, [o, l]) => t + Math.max(0, Math.min(l, size - o)), 0) };
}

/** A canonical WAV header: PCM, `rate` Hz, `channels`, 16-bit. */
function wavHeader({ rate = 44100, channels = 2, dataLength }) {
  const byteRate = rate * channels * 2;
  return cat(
    text('RIFF'), u32le(dataLength === 0xffffffff ? 0xffffffff : 36 + dataLength), text('WAVE'),
    text('fmt '), u32le(16), u16le(1), u16le(channels), u32le(rate), u32le(byteRate), u16le(channels * 2), u16le(16),
    text('data'), u32le(dataLength),
  );
}

/** ID3v2 tag of `size` bytes of body, sizes written syncsafe. */
function id3(size) {
  const ss = Buffer.from([(size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f]);
  return cat(text('ID3'), Buffer.from([3, 0, 0]), ss, Buffer.alloc(size));
}

/** One MPEG-1 Layer III frame header: 128 kbps, 44.1 kHz, stereo. 417 bytes long. */
const MP3_HEADER = Buffer.from([0xff, 0xfb, 0x90, 0x00]);
const MP3_FRAME_LENGTH = 417;
const mp3Frame = (body = Buffer.alloc(0)) => {
  const f = Buffer.alloc(MP3_FRAME_LENGTH);
  MP3_HEADER.copy(f, 0);
  body.copy(f, 4);
  return f;
};

/** An MP4 box. */
const mp4Box = (type, ...body) => {
  const inner = cat(...body);
  return cat(u32be(8 + inner.length), text(type), inner);
};
const mvhd0 = (scale, length) => mp4Box('mvhd', Buffer.from([0, 0, 0, 0]), u32be(0), u32be(0), u32be(scale), u32be(length), Buffer.alloc(80));
const mvhd1 = (scale, length) => mp4Box('mvhd', Buffer.from([1, 0, 0, 0]), u64be(0), u64be(0), u32be(scale), u64be(length), Buffer.alloc(80));
const ftyp = mp4Box('ftyp', text('isom'), u32be(512), text('isomiso2mp41'));

/** One Ogg page holding a single packet. */
function oggPage({ granule = 0, type = 0, packet }) {
  return cat(
    text('OggS'), Buffer.from([0, type]), i64le(granule), u32le(1), u32le(0), u32le(0),
    Buffer.from([1, packet.length]), packet,
  );
}

/** An EBML variable-length size of `n` bytes. */
const ebmlSize = (value) => Buffer.from([0x80 | value]);
const ebml = (idBytes, body) => cat(Buffer.from(idBytes), ebmlSize(body.length), body);

const near = (actual, expected, within = 0.01) =>
  assert.ok(actual != null && Math.abs(actual - expected) <= within, `${actual} is about ${expected}`);

// ── The formats ─────────────────────────────────────────────────────────────

describe('WAV', () => {
  test('bytes of audio over the byte rate', async () => {
    const data = 44100 * 4 * 3; // three seconds of 16-bit stereo
    const file = cat(wavHeader({ dataLength: data }), Buffer.alloc(data));
    near(await durationOfBuffer(file), 3);
  });

  test('a chunk before fmt is stepped over, odd lengths padded', async () => {
    const data = 48000 * 2 * 10; // ten seconds of 16-bit mono at 48 kHz
    const base = wavHeader({ rate: 48000, channels: 1, dataLength: data });
    const junk = cat(text('LIST'), u32le(5), text('abcde'), Buffer.alloc(1));
    const file = cat(base.subarray(0, 12), junk, base.subarray(12), Buffer.alloc(data));
    near(await durationOfBuffer(file), 10);
  });

  test('a recorder that never wrote the length: the size of the file decides', async () => {
    const head = wavHeader({ dataLength: 0xffffffff });
    const f = sparse(head.length + 44100 * 4 * 60, [{ at: 0, bytes: head }]);
    near(await probeDuration(f), 60);
  });

  test('a WAV cut short is as long as what is there', async () => {
    const head = wavHeader({ dataLength: 44100 * 4 * 100 });
    const f = sparse(head.length + 44100 * 4 * 5, [{ at: 0, bytes: head }]);
    near(await probeDuration(f), 5);
  });

  test('RF64 over 4 GB takes its length from ds64, and is read from its header alone', async () => {
    const dataLength = 44100 * 4 * 7200; // two hours: 1.27 GB — over 4 GB at 24-bit 96k, here enough
    const head = cat(
      text('RF64'), u32le(0xffffffff), text('WAVE'),
      text('ds64'), u32le(28), u64le(dataLength + 72), u64le(dataLength), u64le(44100 * 7200), u32le(0),
      text('fmt '), u32le(16), u16le(1), u16le(2), u32le(44100), u32le(44100 * 4), u16le(4), u16le(16),
      text('data'), u32le(0xffffffff),
    );
    const f = sparse(head.length + dataLength, [{ at: 0, bytes: head }]);
    near(await probeDuration(f), 7200);
    assert.ok(f.bytesRead() <= HEAD_BYTES, 'only the start was read');
  });
});

describe('AIFF', () => {
  test('frames over the 80-bit sample rate', async () => {
    const rate44100 = Buffer.from([0x40, 0x0e, 0xac, 0x44, 0, 0, 0, 0, 0, 0]);
    const comm = cat(text('COMM'), u32be(18), u16be(2), u32be(44100 * 2), u16be(16), rate44100);
    const file = cat(text('FORM'), u32be(4 + comm.length), text('AIFF'), comm, Buffer.alloc(64));
    near(await durationOfBuffer(file), 2);
  });
});

describe('FLAC', () => {
  const streaminfo = (rate, samples) => {
    const info = Buffer.alloc(34);
    info[10] = (rate >> 12) & 0xff;
    info[11] = (rate >> 4) & 0xff;
    info[12] = ((rate & 0x0f) << 4) | (1 << 1); // stereo, 16-bit
    info[13] = (15 << 4) | Math.floor(samples / 2 ** 32);
    info.writeUInt32BE(samples % 2 ** 32, 14);
    return cat(text('fLaC'), Buffer.from([0x80, 0, 0, 34]), info);
  };

  test('total samples over the sample rate, from STREAMINFO', async () => {
    near(await durationOfBuffer(cat(streaminfo(48000, 48000 * 90), Buffer.alloc(100))), 90);
  });

  test('behind an ID3 tag too', async () => {
    const file = cat(id3(300), streaminfo(44100, 44100 * 12), Buffer.alloc(100));
    assert.equal(sniff(file), 'flac');
    near(await durationOfBuffer(file), 12);
  });

  test('a stream that does not know its length is unknown, not zero', async () => {
    assert.equal(await durationOfBuffer(cat(streaminfo(44100, 0), Buffer.alloc(100))), null);
  });
});

describe('MP3', () => {
  test('reads a frame header', () => {
    const f = mpegFrame(MP3_HEADER, 0);
    assert.deepEqual(
      { mpeg1: f.mpeg1, layer: f.layer, kbps: f.kbps, rate: f.rate, samples: f.samples, length: f.length },
      { mpeg1: true, layer: 3, kbps: 128, rate: 44100, samples: 1152, length: MP3_FRAME_LENGTH },
    );
    assert.equal(mpegFrame(Buffer.from([0xff, 0xfb, 0xf0, 0]), 0), null, 'a bad bit rate index is not a frame');
  });

  test('constant bit rate: the audio bytes over the bit rate', async () => {
    const frames = 1000;
    const file = cat(...Array.from({ length: frames }, () => mp3Frame()));
    near(await durationOfBuffer(file), (frames * MP3_FRAME_LENGTH * 8) / 128000);
  });

  test('constant bit rate behind an ID3 tag, with an ID3v1 tag at the end', async () => {
    const frames = 500;
    const audio = cat(...Array.from({ length: frames }, () => mp3Frame()));
    const v1 = cat(text('TAG'), Buffer.alloc(125));
    const file = cat(id3(2000), audio, v1);
    assert.equal(id3Skip(file), 2010);
    near(await durationOfBuffer(file), (audio.length * 8) / 128000);
  });

  test('a big file is timed from its start and its end only', async () => {
    const start = cat(id3(100), mp3Frame(), mp3Frame(), mp3Frame());
    const size = 40 * 1024 * 1024;
    const f = sparse(size, [{ at: 0, bytes: start }]);
    near(await probeDuration(f), ((size - 110) * 8) / 128000, 0.05);
    assert.ok(f.bytesRead() <= HEAD_BYTES + TAIL_BYTES, `read ${f.bytesRead()} bytes of ${size}`);
  });

  test('variable bit rate: the frame count in a Xing header', async () => {
    const xing = Buffer.alloc(40);
    text('Xing').copy(xing, 32);
    xing.writeUInt32BE(1, 36); // flags: frame count present
    const first = mp3Frame(cat(xing, u32be(5000)));
    const file = cat(first, mp3Frame(), mp3Frame());
    near(await durationOfBuffer(file), (5000 * 1152) / 44100);
  });

  test('variable bit rate: the frame count in a VBRI header', async () => {
    const body = Buffer.alloc(32 + 18);
    text('VBRI').copy(body, 32);
    body.writeUInt32BE(2500, 32 + 14);
    const file = cat(mp3Frame(body), mp3Frame(), mp3Frame());
    near(await durationOfBuffer(file), (2500 * 1152) / 44100);
  });

  test('padding before the first frame: the MIME type says what it is', async () => {
    const file = cat(Buffer.alloc(50), mp3Frame(), mp3Frame(), mp3Frame());
    assert.equal(sniff(file), null);
    near(await durationOfBuffer(file, { mimeType: 'audio/mpeg' }), ((file.length - 50) * 8) / 128000);
    assert.equal(await durationOfBuffer(file), null, 'without it, nothing is guessed');
  });
});

describe('AAC (ADTS)', () => {
  test('frames of 1024 samples each', async () => {
    const frame = (length) => {
      const f = Buffer.alloc(length);
      f.set([0xff, 0xf1, 0x50, 0x80 | ((length >> 11) & 3), (length >> 3) & 0xff, ((length & 7) << 5) | 0x1f, 0xfc]);
      return f;
    };
    const file = cat(...Array.from({ length: 100 }, () => frame(200)));
    assert.equal(sniff(file), 'adts');
    near(await durationOfBuffer(file), (100 * 1024) / 44100);
  });
});

describe('MP4, M4A, MOV', () => {
  test('moov first, the way a streaming file is laid out', async () => {
    const file = cat(ftyp, mp4Box('moov', mvhd0(1000, 183_500)), mp4Box('mdat', Buffer.alloc(1000)));
    near(await durationOfBuffer(file), 183.5);
  });

  test('moov after the media data: one jump to it, the media is not read', async () => {
    const mdatLength = 900 * 1024 * 1024;
    const mdatHeader = cat(u32be(8 + mdatLength), text('mdat'));
    const moov = mp4Box('moov', mvhd0(600, 600 * 754));
    const moovAt = ftyp.length + 8 + mdatLength;
    const f = sparse(moovAt + moov.length, [
      { at: 0, bytes: cat(ftyp, mdatHeader) },
      { at: moovAt, bytes: moov },
    ]);
    near(await probeDuration(f), 754);
    assert.ok(f.bytesRead() < HEAD_BYTES + 128 * 1024, `read ${f.bytesRead()} bytes of ${f.size}`);
  });

  test('a 64-bit box size, and a version 1 movie header', async () => {
    const mdatLength = 6 * 1024 ** 3; // 6 GB
    const mdatHeader = cat(u32be(1), text('mdat'), u64be(16 + mdatLength));
    const moov = mp4Box('moov', mvhd1(90_000, 90_000 * 3600));
    const moovAt = ftyp.length + 16 + mdatLength;
    const f = sparse(moovAt + moov.length, [
      { at: 0, bytes: cat(ftyp, mdatHeader) },
      { at: moovAt, bytes: moov },
    ]);
    near(await probeDuration(f), 3600);
  });

  test('no moov at all is unknown', async () => {
    const file = cat(ftyp, mp4Box('mdat', Buffer.alloc(500)));
    assert.equal(await durationOfBuffer(file), null);
  });
});

describe('Ogg', () => {
  const vorbisId = (rate) => cat(text('\x01vorbis'), u32le(0), Buffer.from([2]), u32le(rate), Buffer.alloc(14));
  const opusId = (preskip) => cat(text('OpusHead'), Buffer.from([1, 2]), u16le(preskip), u32le(48000), Buffer.alloc(3));

  test('Vorbis: the last granule position over the sample rate', async () => {
    const file = cat(
      oggPage({ type: 2, packet: vorbisId(44100) }),
      Buffer.alloc(3000),
      oggPage({ granule: 44100 * 12, type: 4, packet: Buffer.alloc(10) }),
    );
    assert.equal(sniff(file), 'ogg');
    near(await durationOfBuffer(file), 12);
  });

  test('Opus: always 48 kHz, less the pre-skip', async () => {
    const file = cat(
      oggPage({ type: 2, packet: opusId(312) }),
      Buffer.alloc(500),
      oggPage({ granule: 48000 * 5 + 312, type: 4, packet: Buffer.alloc(10) }),
    );
    near(await durationOfBuffer(file), 5);
  });
});

describe('WebM, Matroska', () => {
  test('Duration in the Info element, in timecode-scale units', async () => {
    const duration = Buffer.alloc(8);
    duration.writeDoubleBE(95_500); // milliseconds at the default scale
    const info = cat(
      ebml([0x2a, 0xd7, 0xb1], Buffer.from([0x0f, 0x42, 0x40])), // TimecodeScale 1,000,000
      ebml([0x44, 0x89], duration),
    );
    const file = cat(
      ebml([0x1a, 0x45, 0xdf, 0xa3], text('webm')),
      Buffer.from([0x18, 0x53, 0x80, 0x67]), Buffer.from([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), // Segment, unknown size
      ebml([0x15, 0x49, 0xa9, 0x66], info),
      Buffer.alloc(100),
    );
    assert.equal(sniff(file), 'ebml');
    near(await durationOfBuffer(file), 95.5);
  });

  test('a 4-byte float duration', async () => {
    const duration = Buffer.alloc(4);
    duration.writeFloatBE(2000);
    const file = cat(
      ebml([0x1a, 0x45, 0xdf, 0xa3], text('webm')),
      Buffer.from([0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]),
      ebml([0x15, 0x49, 0xa9, 0x66], ebml([0x44, 0x89], duration)),
    );
    near(await durationOfBuffer(file), 2);
  });
});

describe('what it will not guess', () => {
  test('bytes it does not recognise, an empty file, a failed read', async () => {
    assert.equal(await durationOfBuffer(Buffer.from('just some text, not audio at all')), null);
    assert.equal(await durationOfBuffer(Buffer.alloc(0)), null);
    assert.equal(await probeDuration({ read: async () => null, size: 1000 }), null);
  });

  test('a misread past two days is null', async () => {
    // A byte rate of 1 makes a 300 KB WAV "last" 3.5 days.
    const head = wavHeader({ dataLength: 300_000 });
    head.writeUInt32LE(1, 28);
    const f = sparse(head.length + 300_000, [{ at: 0, bytes: head }]);
    assert.equal(await probeDuration(f), null);
  });

  test('isTimed: audio and video by family or MIME type, nothing else', () => {
    assert.equal(isTimed({ family: 'Audio' }), true);
    assert.equal(isTimed({ family: 'Video' }), true);
    assert.equal(isTimed({ family: 'Other', mimeType: 'video/quicktime' }), true);
    assert.equal(isTimed({ family: 'Other', drive: { mimeType: 'audio/flac' } }), true);
    assert.equal(isTimed({ family: 'Image', mimeType: 'image/jpeg' }), false);
    assert.equal(isTimed(null), false);
  });
});
