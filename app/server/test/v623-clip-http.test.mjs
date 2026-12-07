// Downloading a time stamp over HTTP, with a real ffmpeg on the server: the
// route, the job, the poll, the loopback read and the download link, wired
// together. There is no Drive here, so the cut itself must fail — and it must
// say so in words, not hang or hand back an empty file. The cutting itself is
// checked to the frame and the sample in clips-engine.test.mjs.
//
// Skipped unless ffmpeg runs: set FFMPEG_PATH to one if it is not on PATH.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { FILE_KEY, SIGNING_KEY, client, start, stop } from './harness.mjs';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const probe = spawnSync(FFMPEG, ['-hide_banner', '-version'], { encoding: 'utf8', timeout: 60_000 });
const skip = probe.status === 0 ? false : `ffmpeg not found (${FFMPEG}); set FFMPEG_PATH to run these`;

// Links this test mints itself must be signed with the key the server uses.
process.env.GCLOUD_SKIP_DOTENV = '1';
process.env.JWT_SECRET = SIGNING_KEY;
process.env.FILE_TOKEN_SECRET = FILE_KEY;
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/v623-clip-never-connected';
const { mintFileToken } = await import('../src/services/signing.js');

let admin;
let base;
const now = new Date().toISOString();

const asset = (id, name, extra = {}) => ({
  assetId: id, displayName: name, originalName: name, description: '',
  type: 'Master Audio', family: 'Audio', format: '', folderId: null,
  drive: {
    fileId: `drive_${id}`, name, parentId: null, driveId: null, path: null, revisionId: null,
    sizeBytes: 1000, md5: null, sha256: null, sha1: null, mimeType: 'audio/mpeg', webViewLink: null,
    thumbnailLink: null, trashed: false, googleNative: false, createdAt: now, modifiedAt: now,
    uploadedAt: now, durationSec: 200, dimensions: null,
  },
  availability: { status: 'AVAILABLE', lastCheckedAt: now, lastVerifiedAt: now, checkMethod: 'DRIVE_SYNC', detail: null },
  lastHead: null, versionGroupId: `vg_${id}`, version: 'V1', isCurrent: true, supersedes: null,
  mimeType: 'audio/mpeg', durationSec: 200, dimensions: null, tags: [],
  uploadedBy: 'system', createdAt: now, updatedAt: now, renamedAt: null, deletedAt: null, reviewedAt: now,
  chapters: [{ id: 'ch_hook', title: 'Hook', startSec: 10, endSec: 20.5 }],
  ...extra,
});

describe('downloading a time stamp, with ffmpeg', { skip }, () => {
  before(async () => {
    ({ base } = await start({
      env: { FFMPEG_PATH: FFMPEG },
      seed: { unfiled: [asset('a_song', 'anthem.mp3')] },
    }));
    admin = client();
    assert.equal((await admin.signIn()).status, 200);
  });

  after(async () => { await stop(); });

  test('the cut is queued, read through this server, and fails in words when Drive cannot be read', async () => {
    const started = await admin.send('/api/assets/a_song/chapters/ch_hook/clip', { method: 'POST' });
    assert.ok([200, 202].includes(started.status), JSON.stringify(started.body));
    const job = started.body;
    assert.match(job.jobId, /^clip_/);
    assert.equal(job.filename, 'anthem - Hook (0m10s-0m20.5s).mp3');
    assert.equal(job.startSec, 10);
    assert.equal(job.endSec, 20.5);
    assert.equal(job.url, undefined, 'no link before there is a file');

    // Asked again while it runs: the same job, not a second cut.
    const again = await admin.send('/api/assets/a_song/chapters/ch_hook/clip', { method: 'POST' });
    if (['queued', 'running'].includes(again.body.status)) assert.equal(again.body.jobId, job.jobId);

    let last = job;
    const deadline = Date.now() + 90_000;
    while (!['failed', 'ready'].includes(last.status) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 300));
      const poll = await admin.send(`/api/assets/a_song/clips/${job.jobId}`);
      assert.equal(poll.status, 200);
      last = poll.body;
    }
    assert.equal(last.status, 'failed', 'no Drive here, so nothing to cut');
    assert.ok(last.error && last.error.length < 400, last.error);
    assert.doesNotMatch(last.error, /\/api\/files\/|ffmpeg version|Stream #/, 'a reason, not the log or the link');
    assert.equal(last.url, undefined);
    assert.ok(last.finishedAt);
  });

  test('the download is in the activity log, with the times and the format', async () => {
    const res = await admin.send('/api/admin/activity?action=CHAPTER_DOWNLOAD');
    assert.equal(res.status, 200);
    const entry = (res.body.data ?? res.body.entries ?? []).find((e) => e.action === 'CHAPTER_DOWNLOAD' && e.entityId === 'a_song');
    assert.ok(entry, 'logged');
    assert.equal(entry.meta.startSec, 10);
    assert.equal(entry.meta.endSec, 20.5);
    assert.equal(entry.meta.format, 'mp3');
  });

  test('a download link for a cut that is not there, or is another file’s, is gone', async () => {
    // Signed for the file as it is: the cut is simply not there (swept, or never made).
    const dead = mintFileToken({ fileId: 'drive_a_song', purpose: 'clip', assetId: 'a_song', clipId: 'clip_nothere', expiresIn: 60 });
    const res = await fetch(`${base}/api/files/${dead}`);
    assert.equal(res.status, 410);
    assert.match((await res.json()).detail, /chapter download has expired/);
    assert.equal((await fetch(`${base}/api/files/${dead}`, { method: 'HEAD' })).status, 410);

    // Signed for what the file was before it was replaced in Drive: refused as such.
    const stale = mintFileToken({ fileId: 'drive_old', purpose: 'clip', assetId: 'a_song', clipId: 'clip_nothere', expiresIn: 60 });
    const old = await fetch(`${base}/api/files/${stale}`);
    assert.equal(old.status, 410);
    assert.match((await old.json()).detail, /replaced/);

    // A failed cut has no file, so even its own link is gone.
    const failed = (await admin.send('/api/admin/activity?action=CHAPTER_DOWNLOAD')).body;
    const jobId = (failed.data ?? failed.entries ?? []).find((e) => e.entityId === 'a_song')?.meta?.jobId;
    assert.ok(jobId);
    const own = mintFileToken({ fileId: 'drive_a_song', purpose: 'clip', assetId: 'a_song', clipId: jobId, expiresIn: 60 });
    assert.equal((await fetch(`${base}/api/files/${own}`)).status, 410);
  });

  test('the cutter’s own read link is only good from this machine — and is never a clip', async () => {
    const source = mintFileToken({ fileId: 'drive_a_song', purpose: 'clip-source', assetId: 'a_song', expiresIn: 60 });
    // From here (loopback) it is let through to Drive, which is not configured.
    const res = await fetch(`${base}/api/files/${source}`);
    assert.notEqual(res.status, 403);
    assert.notEqual(res.status, 200);
  });
});
