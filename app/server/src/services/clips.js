// ── Chapter downloads ───────────────────────────────────────────────────────
// Cuts one chapter out of an audio or video file with ffmpeg, so it can be
// downloaded on its own.
//
// Accuracy first. Stream copy ("-c copy") can only cut where the file has a
// keyframe, which in a phone video is every one to four seconds, so a chapter
// would start up to four seconds early. Everything here is re-encoded instead,
// at high quality, which lets the cut land on the exact frame and the exact
// audio sample:
//
//   - Video (mp4, mov, mkv, webm): ffmpeg seeks to the keyframe before the start
//     using the file's index, decodes from there and throws away every frame
//     before the start ("accurate seek", trimming audio to the sample). Only
//     the bytes from there on are read, over HTTP Range.
//   - Audio: decoded from the beginning and counted. An MP3 has no index, and
//     seeking one by bytes lands somewhere near the right moment, not on it.
//     WAV, FLAC and M4A do have exact positions and seek like video.
//
// The source is read through this server's own file link (/api/files/:token,
// on the loopback address), which streams from Google Drive with Range — so
// the Drive credentials never reach ffmpeg's command line, and a 300 MB video
// is not downloaded to cut ten seconds out of the middle of it.
//
// A cut runs in the background as a job: the browser asks for it, watches its
// progress, and downloads the finished file from a short-lived link. Finished
// cuts are kept a while (CLIP_KEEP_MIN), so asking for the same chapter again
// is instant.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

import { CLIPS } from '../config.js';
import { formatTime, ms } from './chapters.js';

const VIDEO_SEEKABLE = new Set(['mp4', 'm4v', 'mov', 'mkv', 'webm', '3gp']);
const AUDIO_SEEKABLE = new Set(['wav', 'wave', 'flac', 'm4a', 'aiff', 'aif']);

/** The file's extension, lower case, from its name or its type. */
export function extensionOf(name, mimeType = '') {
  const fromName = /\.([a-z0-9]{1,5})$/i.exec(String(name ?? ''))?.[1]?.toLowerCase();
  if (fromName) return fromName;
  const type = String(mimeType).toLowerCase();
  const known = {
    'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav',
    'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac',
    'audio/ogg': 'ogg', 'audio/opus': 'opus', 'video/mp4': 'mp4', 'video/quicktime': 'mov',
    'video/webm': 'webm', 'video/x-matroska': 'mkv',
  };
  return known[type.split(';')[0].trim()] ?? '';
}

/**
 * How a file's chapters are cut: what comes out, which codec writes it, and
 * whether ffmpeg may seek in the input or has to decode up to the start.
 */
export function clipPlan({ family, displayName, mimeType }) {
  const ext = extensionOf(displayName, mimeType);
  const isVideo = family === 'Video' || (family !== 'Audio' && String(mimeType).startsWith('video/'));

  if (isVideo) {
    return {
      kind: 'video',
      ext: 'mp4',
      contentType: 'video/mp4',
      inputSeek: VIDEO_SEEKABLE.has(ext),
      // The first video and the first audio stream; either may be absent.
      map: ['-map', '0:v:0?', '-map', '0:a:0?'],
      codec: [
        // H.264 needs even dimensions; a phone's odd crop would stop it cold.
        '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '192k',
        '-movflags', '+faststart',
      ],
    };
  }

  const audio = (out, contentType, codec, inputSeek = false) => ({
    kind: 'audio', ext: out, contentType, inputSeek, map: ['-map', '0:a:0'], codec,
  });
  switch (ext) {
    case 'wav':
    case 'wave':
      // 24-bit holds a 16- or a 24-bit original exactly.
      return audio('wav', 'audio/wav', ['-c:a', 'pcm_s24le'], true);
    case 'aif':
    case 'aiff':
      return audio('wav', 'audio/wav', ['-c:a', 'pcm_s24le'], true);
    case 'flac':
      return audio('flac', 'audio/flac', ['-c:a', 'flac'], true);
    case 'mp3':
      return audio('mp3', 'audio/mpeg', ['-c:a', 'libmp3lame', '-b:a', '320k']);
    case 'ogg':
    case 'oga':
      return audio('ogg', 'audio/ogg', ['-c:a', 'libvorbis', '-q:a', '6']);
    case 'opus':
      return audio('opus', 'audio/ogg', ['-c:a', 'libopus', '-b:a', '192k']);
    case 'm4a':
      return audio('m4a', 'audio/mp4', ['-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart'], true);
    default:
      return audio('m4a', 'audio/mp4', ['-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart']);
  }
}

/**
 * ffmpeg's arguments for one cut. Times are written to the millisecond.
 *
 * With `inputSeek`, -ss goes before -i: ffmpeg jumps to the keyframe before
 * the start and, because it is re-encoding, decodes forward and drops what
 * comes before the start — exact, without reading the file up to there.
 * Without it, -ss goes after -i: everything is decoded and counted.
 */
export function ffmpegArgs({ input, output, startSec, endSec, plan, threads = CLIPS.threads }) {
  const start = ms(startSec).toFixed(3);
  const length = ms(ms(endSec) - ms(startSec)).toFixed(3);
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1',
    // Reading over HTTP: reconnect through a dropped connection.
    ...(/^https?:/i.test(input) ? ['-reconnect', '1', '-reconnect_on_network_error', '1', '-reconnect_delay_max', '4'] : []),
    ...(plan.inputSeek ? ['-ss', start] : []),
    '-i', input,
    ...(plan.inputSeek ? [] : ['-ss', start]),
    '-t', length,
    ...plan.map,
    '-map_metadata', '0', '-map_chapters', '-1',
    '-threads', String(threads),
    ...plan.codec,
    '-y', output,
  ];
}

/** "Song – Chorus (1:05–1:32).mp3" — safe on every operating system. */
export function clipFilename(displayName, chapter, plan) {
  const base = String(displayName ?? 'clip').replace(/\.[a-z0-9]{1,5}$/i, '');
  // "1m05s", "1h02m03.5s": a colon is not allowed in a Windows file name.
  const at = (sec) => {
    const parts = formatTime(sec).split(':');
    const [s, m, h] = parts.reverse();
    return h ? `${h}h${m}m${s}s` : `${m}m${s}s`;
  };
  const span = `${at(chapter.startSec)}-${at(chapter.endSec)}`;
  const raw = `${base} - ${chapter.title} (${span}).${plan.ext}`;
  // eslint-disable-next-line no-control-regex
  const safe = raw.replace(/[\x00-\x1F\x7F/\\:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (safe.length <= 180) return safe;
  return `${safe.slice(0, 180 - plan.ext.length - 1).trim()}.${plan.ext}`;
}

// ── Is ffmpeg here? ─────────────────────────────────────────────────────────

let available = null;
let checkedAt = 0;

/** Whether ffmpeg runs. Asked again after a minute, so installing it needs no restart. */
export function ffmpegAvailable() {
  if (available && Date.now() - checkedAt < 60_000) return available;
  checkedAt = Date.now();
  available = new Promise((resolve) => {
    let proc;
    try {
      proc = spawn(CLIPS.ffmpeg, ['-hide_banner', '-version'], { stdio: 'ignore' });
    } catch {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => { proc.kill('SIGKILL'); resolve(false); }, 10_000);
    proc.once('error', () => { clearTimeout(timer); resolve(false); });
    proc.once('exit', (code) => { clearTimeout(timer); resolve(code === 0); });
  });
  return available;
}

// ── Running one cut ─────────────────────────────────────────────────────────

/**
 * Cuts [startSec, endSec) of `input` (a path or an http URL) into `output`.
 * Calls onProgress with 0..1. Resolves with the output's size; rejects with
 * ffmpeg's own last words.
 */
export function cut({ input, output, startSec, endSec, plan, onProgress = () => {}, signal } = {}) {
  return new Promise((resolve, reject) => {
    const length = Math.max(0.001, ms(endSec) - ms(startSec));
    const proc = spawn(CLIPS.ffmpeg, ffmpegArgs({ input, output, startSec, endSec, plan }), {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    let buffered = '';
    const onAbort = () => proc.kill('SIGKILL');
    signal?.addEventListener('abort', onAbort, { once: true });

    proc.stdout.on('data', (chunk) => {
      buffered += chunk.toString();
      const lines = buffered.split('\n');
      buffered = lines.pop() ?? '';
      for (const line of lines) {
        const m = /^out_time_(us|ms)=(\d+)/.exec(line.trim());
        // Both are microseconds — "out_time_ms" is misnamed in ffmpeg itself.
        if (m) onProgress(Math.max(0, Math.min(0.99, Number(m[2]) / 1e6 / length)));
      }
    });
    proc.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });
    proc.once('error', (err) => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error(err.code === 'ENOENT' ? 'ffmpeg is not installed on the server.' : err.message));
    });
    proc.once('close', async (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) return reject(new Error('Cancelled.'));
      if (code !== 0) {
        const last = stderr.split('\n').map((l) => l.trim()).filter(Boolean).pop();
        return reject(new Error(last || `ffmpeg stopped with code ${code}.`));
      }
      try {
        const { size } = await fsp.stat(output);
        if (!size) return reject(new Error('ffmpeg wrote nothing for that stretch of the file.'));
        onProgress(1);
        resolve({ size });
      } catch (err) {
        reject(err);
      }
    });
  });
}

// ── Jobs ────────────────────────────────────────────────────────────────────

const jobs = new Map();
const queue = [];
let running = 0;

const clipDir = () => path.resolve(CLIPS.dir || path.join(os.tmpdir(), 'gcloud-clips'));

/** What the browser is told about a job. Never the path on disk. */
export const publicJob = (job) => job && ({
  jobId: job.id,
  assetId: job.assetId,
  chapterId: job.chapterId,
  status: job.status,
  progress: Math.round((job.progress ?? 0) * 100) / 100,
  filename: job.filename,
  sizeBytes: job.size ?? null,
  error: job.error ?? null,
  startSec: job.startSec,
  endSec: job.endSec,
  createdAt: job.createdAt,
  finishedAt: job.finishedAt ?? null,
});

export const getJob = (id) => jobs.get(String(id ?? '')) ?? null;

function remove(job) {
  jobs.delete(job.id);
  if (job.file) fs.rm(job.file, { force: true }, () => {});
}

/** Forget finished jobs past their keep time, and their files with them. */
export function sweep(now = Date.now()) {
  for (const job of [...jobs.values()]) {
    const done = job.status === 'ready' || job.status === 'failed';
    if (done && now - Date.parse(job.finishedAt ?? job.createdAt) > CLIPS.keepMs) remove(job);
  }
}
setInterval(() => sweep(), 60_000).unref();

/** Leftovers from a previous run of the server: nothing points at them now. */
export async function clearLeftovers() {
  const dir = clipDir();
  const names = await fsp.readdir(dir).catch(() => []);
  await Promise.all(names.filter((n) => n.startsWith('clip_')).map((n) => fsp.rm(path.join(dir, n), { force: true })));
}

function pump() {
  while (running < CLIPS.concurrency && queue.length) {
    const job = queue.shift();
    if (job.status !== 'queued') continue;
    running += 1;
    job.status = 'running';
    job.startedAt = new Date().toISOString();
    void (async () => {
      try {
        await fsp.mkdir(clipDir(), { recursive: true });
        const { size } = await cut({
          input: job.source(),
          output: job.file,
          startSec: job.startSec,
          endSec: job.endSec,
          plan: job.plan,
          onProgress: (p) => { job.progress = p; },
          signal: job.controller.signal,
        });
        job.size = size;
        job.status = 'ready';
        job.progress = 1;
      } catch (err) {
        job.status = 'failed';
        job.error = explain(err);
        fs.rm(job.file, { force: true }, () => {});
      } finally {
        job.finishedAt = new Date().toISOString();
        running -= 1;
        pump();
      }
    })();
  }
}

/** ffmpeg's last line, said so that somebody can act on it. */
function explain(err) {
  const text = String(err?.message ?? err ?? '');
  if (/not installed/i.test(text)) return text;
  if (/(HTTP error|Server returned) 4(\d\d|XX)/i.test(text)) return 'Google Drive would not give the file to the cutter. Open the file again and retry.';
  if (/(HTTP error|Server returned) 5(\d\d|XX)|Connection refused|timed out/i.test(text)) return 'Google Drive did not answer while the chapter was being cut. Try again in a moment.';
  if (/No space left/i.test(text)) return 'The server ran out of room for the cut chapter. Try a shorter chapter, or ask an admin to free space.';
  if (/Invalid data|could not find codec|does not contain any stream|Output file is empty|matches no streams/i.test(text)) {
    return 'This file could not be read as audio or video, so the chapter could not be cut from it.';
  }
  return `The chapter could not be cut: ${text.slice(0, 300)}`;
}

/**
 * A job for one chapter of one file. The same stretch of the same contents
 * asked for again — by anybody — gets the job already running, or the file
 * already cut, instead of a second ffmpeg.
 */
export function startJob({ asset, chapter, userId, source }) {
  const plan = clipPlan(asset);
  const startSec = ms(chapter.startSec);
  const endSec = ms(chapter.endSec);
  const key = [
    asset.assetId, asset.drive?.fileId, asset.drive?.revisionId ?? asset.drive?.md5 ?? asset.drive?.modifiedAt ?? '',
    startSec, endSec, plan.ext,
  ].join('|');

  for (const job of jobs.values()) {
    if (job.key !== key || job.status === 'failed') continue;
    if (job.status === 'ready' && !(job.file && fs.existsSync(job.file))) { remove(job); continue; }
    job.filename = clipFilename(asset.displayName, chapter, plan);
    return job;
  }

  const mine = [...jobs.values()].filter((j) => j.userId === userId && ['queued', 'running'].includes(j.status));
  if (mine.length >= 3) {
    const error = new Error('Three chapters are already being cut for you. Wait for one to finish.');
    error.status = 429;
    throw error;
  }

  const id = `clip_${randomBytes(9).toString('base64url')}`;
  const job = {
    id,
    key,
    assetId: asset.assetId,
    fileId: asset.drive?.fileId ?? null,
    chapterId: chapter.id,
    userId,
    startSec,
    endSec,
    plan,
    filename: clipFilename(asset.displayName, chapter, plan),
    contentType: plan.contentType,
    file: path.join(clipDir(), `${id}.${plan.ext}`),
    status: 'queued',
    progress: 0,
    createdAt: new Date().toISOString(),
    controller: new AbortController(),
    source,
  };
  jobs.set(id, job);
  queue.push(job);
  pump();
  return job;
}

/** For tests: forget every job and stop the running ones. */
export function resetJobs() {
  for (const job of jobs.values()) {
    job.controller.abort();
    remove(job);
  }
  queue.length = 0;
}
