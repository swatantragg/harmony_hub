// Cutting a chapter, for real: ffmpeg against generated media, read over HTTP
// with Range the way the server reads Google Drive through /api/files.
//
// What "accurate" means here, checked frame by frame and sample by sample:
//   - Video: a picture whose brightness changes every frame. The first frame of
//     the cut is the frame at the start time — not the keyframe before it,
//     which is what a stream copy would give — and the last is the frame
//     before the end. The source keeps its index at the end of the file, so
//     ffmpeg has to seek over HTTP to read it, as with most phone videos.
//   - MP3 and WAV: silence, then a tone from exactly 3 s. Cut from 2.5 s, the
//     tone must begin 0.5 s into the cut — to the sample for WAV, within a few
//     milliseconds for MP3, which has no index and is decoded and counted.
//   - A job: queued, cut, ready with its size; asked again, the same job.
//
// Needs ffmpeg. Skipped, saying so, when FFMPEG_PATH (default "ffmpeg") does not run.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

process.env.GCLOUD_SKIP_DOTENV = '1';
process.env.JWT_SECRET ??= 'clips-engine-test-key-material-long-enough';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/clips-engine-never-connected';
const BASE = process.env.CLIP_DIR ? path.resolve(process.env.CLIP_DIR) : os.tmpdir();
await fsp.mkdir(BASE, { recursive: true });
const WORK = await fsp.mkdtemp(path.join(BASE, 'clips-engine-'));
process.env.CLIP_DIR = path.join(WORK, 'out');

const clips = await import('../src/services/clips.js');
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const hasFfmpeg = await clips.ffmpegAvailable();

const FPS = 25;
const RATE = 48000;

/** Run ffmpeg; resolve with stdout as a Buffer. */
function ffmpeg(args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [];
    let err = '';
    proc.stdout.on('data', (c) => out.push(c));
    proc.stderr.on('data', (c) => { err += c; });
    proc.once('error', reject);
    proc.once('close', (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(err || `ffmpeg ${code}`))));
  });
}

/** Mean brightness of every frame, 0–255, in order. */
const frameLuma = async (file) => [...await ffmpeg(['-i', file, '-map', '0:v:0', '-vf', 'scale=1:1:flags=area,format=gray', '-f', 'rawvideo', 'pipe:1'])];

/** Mono 16-bit samples at RATE. */
async function samples(file) {
  const raw = await ffmpeg(['-i', file, '-map', '0:a:0', '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'pipe:1']);
  return new Int16Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 2));
}

/** Where the tone starts: the first sample louder than a tenth of full scale. */
function onset(pcm) {
  for (let i = 0; i < pcm.length; i += 1) if (Math.abs(pcm[i]) > 3276) return i;
  return -1;
}

// A tiny file server with Range, like /api/files: what ffmpeg asked for is kept.
let server;
let origin;
const requests = [];
function serve(dir) {
  server = http.createServer((req, res) => {
    const file = path.join(dir, path.basename(decodeURIComponent(req.url.split('?')[0])));
    if (!fs.existsSync(file)) { res.writeHead(404).end(); return; }
    const size = fs.statSync(file).size;
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    requests.push({ url: req.url, range: req.headers.range ?? null });
    res.setHeader('accept-ranges', 'bytes');
    if (!range) {
      res.writeHead(200, { 'content-length': size, 'content-type': 'application/octet-stream' });
      if (req.method === 'HEAD') { res.end(); return; }
      fs.createReadStream(file).pipe(res);
      return;
    }
    const start = range[1] === '' ? Math.max(0, size - Number(range[2])) : Number(range[1]);
    const end = range[1] !== '' && range[2] !== '' ? Math.min(size - 1, Number(range[2])) : size - 1;
    if (start >= size) { res.writeHead(416, { 'content-range': `bytes */${size}` }).end(); return; }
    res.writeHead(206, { 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${size}` });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(file, { start, end }).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    origin = `http://127.0.0.1:${server.address().port}`;
    resolve();
  }));
}

const fx = (name) => path.join(WORK, name);

describe('cutting chapters with ffmpeg', { skip: hasFfmpeg ? false : `ffmpeg not found (${FFMPEG}); set FFMPEG_PATH to run these` }, () => {
  before(async () => {
    // 12 s of video, brightness 2×frame (mod 256), a keyframe every 2 s, the
    // index at the end; with a tone under it.
    await ffmpeg([
      '-f', 'lavfi', '-i', `color=c=black:s=64x48:r=${FPS}:d=12,format=gray,geq=lum='mod(N*2\\,256)'`,
      '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=${RATE}:duration=12`,
      '-c:v', 'libx264', '-g', String(FPS * 2), '-keyint_min', String(FPS * 2), '-sc_threshold', '0',
      '-crf', '4', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-y', fx('ramp.mp4'),
    ]);
    // 10 s of audio: silence, then a 1 kHz tone from exactly 3 s.
    const tone = `aevalsrc='if(gte(t\\,3)\\,0.8*sin(2*PI*1000*t)\\,0)':s=${RATE}:d=10`;
    await ffmpeg(['-f', 'lavfi', '-i', tone, '-c:a', 'pcm_s16le', '-y', fx('tone.wav')]);
    await ffmpeg(['-f', 'lavfi', '-i', tone, '-c:a', 'libmp3lame', '-b:a', '192k', '-y', fx('tone.mp3')]);
    await serve(WORK);
  });

  after(async () => {
    clips.resetJobs();
    await new Promise((r) => (server ? server.close(r) : r()));
    await fsp.rm(WORK, { recursive: true, force: true });
  });

  test('the source really is what the checks assume: one brightness per frame, the index at the end', async () => {
    const luma = await frameLuma(fx('ramp.mp4'));
    assert.equal(luma.length, 12 * FPS);
    assert.ok(Math.abs(luma[105] - 210) <= 3 && Math.abs(luma[100] - 200) <= 3, `${luma[100]} ${luma[105]}`);
    const head = (await fsp.readFile(fx('ramp.mp4'))).subarray(0, 64).toString('latin1');
    assert.ok(!head.includes('moov'), 'moov is not at the front');
  });

  test('video: starts on the exact frame, not the keyframe before it, and ends on the frame before the end', async () => {
    requests.length = 0;
    const plan = clips.clipPlan({ family: 'Video', displayName: 'ramp.mp4', mimeType: 'video/mp4' });
    const output = fx('cut-video.mp4');
    const progress = [];
    const { size } = await clips.cut({
      input: `${origin}/ramp.mp4`, output, startSec: 4.2, endSec: 7, plan, onProgress: (p) => progress.push(p),
    });
    assert.ok(size > 0);

    const luma = await frameLuma(output);
    assert.ok(Math.abs(luma.length - 70) <= 1, `${luma.length} frames, 70 wanted (2.8 s at ${FPS} fps)`);
    // Frame 105 (4.2 s) is 210 bright; the keyframe before it, frame 100, is 200.
    assert.ok(Math.abs(luma[0] - 210) <= 2, `first frame is ${luma[0]}, frame 105 is 210`);
    // Frame 174 (6.96 s) is the last before 7 s: 348 mod 256 = 92.
    assert.ok(Math.abs(luma.at(-1) - 92) <= 2, `last frame is ${luma.at(-1)}, frame 174 is 92`);
    assert.equal(progress.at(-1), 1);

    // It sought over HTTP — to the index at the end, and back — instead of
    // reading the file through from the start.
    assert.ok(requests.some((r) => r.range && !/^bytes=0-$/.test(r.range)), JSON.stringify(requests));

    const head = (await fsp.readFile(output)).subarray(0, 64).toString('latin1');
    assert.ok(head.includes('ftyp'), 'a normal MP4');
  });

  test('WAV: the tone starts exactly where it should, to the sample, and the cut is exactly as long', async () => {
    const plan = clips.clipPlan({ family: 'Audio', displayName: 'tone.wav' });
    const output = fx('cut.wav');
    await clips.cut({ input: `${origin}/tone.wav`, output, startSec: 2.5, endSec: 3.5, plan });
    const pcm = await samples(output);
    assert.equal(pcm.length, RATE, `${pcm.length} samples, ${RATE} wanted`);
    const at = onset(pcm);
    assert.ok(Math.abs(at - RATE / 2) <= 2, `tone at sample ${at}, ${RATE / 2} wanted`);
  });

  test('MP3: decoded and counted from the start, so the tone starts within a few milliseconds of where it should', async () => {
    const plan = clips.clipPlan({ family: 'Audio', displayName: 'tone.mp3' });
    assert.equal(plan.inputSeek, false);
    const output = fx('cut.mp3');
    await clips.cut({ input: `${origin}/tone.mp3`, output, startSec: 2.5, endSec: 3.5, plan });
    const pcm = await samples(output);
    const at = onset(pcm);
    const offMs = Math.abs(at / RATE - 0.5) * 1000;
    assert.ok(offMs <= 5, `tone ${offMs.toFixed(2)} ms from where it should be`);
    assert.ok(Math.abs(pcm.length / RATE - 1) <= 0.03, `${(pcm.length / RATE).toFixed(3)} s long, 1 s wanted`);
  });

  test('a cut from the very start, and one to the very end, are whole', async () => {
    const plan = clips.clipPlan({ family: 'Audio', displayName: 'tone.wav' });
    await clips.cut({ input: fx('tone.wav'), output: fx('first.wav'), startSec: 0, endSec: 0.25, plan });
    assert.equal((await samples(fx('first.wav'))).length, RATE / 4);
    await clips.cut({ input: fx('tone.wav'), output: fx('last.wav'), startSec: 9.75, endSec: 10, plan });
    assert.equal((await samples(fx('last.wav'))).length, RATE / 4);
  });

  test('a source that is not there fails with ffmpeg’s reason, not silence', async () => {
    const plan = clips.clipPlan({ family: 'Audio', displayName: 'gone.mp3' });
    await assert.rejects(
      clips.cut({ input: `${origin}/gone.mp3`, output: fx('gone.mp3'), startSec: 0, endSec: 1, plan }),
      /404|Not Found|Server returned/i,
    );
  });

  test('a job: queued, cut, ready; the same chapter asked again is the same job', async () => {
    const asset = {
      assetId: 'a1', displayName: 'tone.wav', family: 'Audio', mimeType: 'audio/wav',
      drive: { fileId: 'f1', revisionId: 'r1' },
    };
    const chapter = { id: 'c1', title: 'Drop', startSec: 2.5, endSec: 3.5 };
    let sourced = 0;
    const source = () => { sourced += 1; return `${origin}/tone.wav`; };
    const job = clips.startJob({ asset, chapter, userId: 'u1', source });
    assert.ok(['queued', 'running'].includes(job.status));
    assert.equal(clips.startJob({ asset, chapter, userId: 'u1', source }), job, 'while running');

    const until = Date.now() + 60_000;
    while (!['ready', 'failed'].includes(job.status) && Date.now() < until) await new Promise((r) => { setTimeout(r, 100); });
    assert.equal(job.status, 'ready', job.error ?? '');
    const shown = clips.publicJob(job);
    assert.equal(shown.filename, 'tone - Drop (0m02.5s-0m03.5s).wav');
    assert.ok(shown.sizeBytes > 0);
    assert.equal(shown.progress, 1);
    assert.ok(!('file' in shown) && !JSON.stringify(shown).includes(WORK), 'never the path on disk');
    assert.ok(fs.existsSync(job.file));

    assert.equal(clips.startJob({ asset, chapter, userId: 'u2', source }), job, 'ready: anybody gets the cut file');
    assert.equal(sourced, 1, 'ffmpeg ran once');
    assert.equal(clips.getJob(job.id), job);

    const changed = clips.startJob({ asset: { ...asset, drive: { fileId: 'f1', revisionId: 'r2' } }, chapter, userId: 'u1', source });
    assert.notEqual(changed, job, 'new contents in Drive: cut again');
  });

  test('three cuts at once for one person is the limit', async () => {
    clips.resetJobs();
    const asset = { assetId: 'a2', displayName: 'tone.mp3', family: 'Audio', drive: { fileId: 'f2' } };
    const source = () => `${origin}/tone.mp3`;
    for (let i = 0; i < 3; i += 1) clips.startJob({ asset, chapter: { id: `c${i}`, title: `T${i}`, startSec: i, endSec: i + 1 }, userId: 'busy', source });
    assert.throws(
      () => clips.startJob({ asset, chapter: { id: 'c9', title: 'T9', startSec: 5, endSec: 6 }, userId: 'busy', source }),
      (err) => err.status === 429,
    );
    clips.resetJobs();
  });
});
