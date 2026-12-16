// Small pieces put right in the V6.4.0 pass, each on its own: no server, no
// database, no Drive.

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.GCLOUD_SKIP_DOTENV = '1';
process.env.JWT_SECRET ??= 'fixes-unit-test-only-key-material-long-enough';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27018/fixes-unit-never-connected';
process.env.FILE_TOKEN_SECRET = 'current-file-key-material-long-enough-000';
process.env.FILE_TOKEN_SECRET_PREVIOUS = 'previous-file-key-material-long-enough-00';
process.env.FILE_TOKEN_KEY_VERSION = '2';
process.env.FILE_TOKEN_GRACE_SEC = '600';

const { mintFileToken, verifyFileToken } = await import('../src/services/signing.js');
const { endOfDay } = await import('../src/services/otp.js');
const { contentDisposition } = await import('../src/services/storage.js');
const { db } = await import('../src/db.js');
const { scanPending } = await import('../src/services/timeline-scan.js');

describe('file links', () => {
  const signed = (claims, key) => {
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return `${payload}.${crypto.createHmac('sha256', key).update(payload).digest('base64url')}`;
  };
  const old = (ageSec) => {
    const now = Math.floor(Date.now() / 1000);
    return signed({ f: 'file', k: 1, b: now - ageSec, e: now + 3600 }, process.env.FILE_TOKEN_SECRET_PREVIOUS);
  };

  test('one signed with the key before works for the grace time, and no longer', () => {
    assert.equal(verifyFileToken(mintFileToken({ fileId: 'file' })).ok, true);
    assert.equal(verifyFileToken(old(60)).ok, true);
    assert.deepEqual(verifyFileToken(old(601)), { ok: false, reason: 'rotated' });
  });

  test('one that is not a ticket at all is refused, not crashed on', () => {
    for (const claims of [null, 1, 'x', [], true]) {
      assert.equal(verifyFileToken(signed(claims, process.env.FILE_TOKEN_SECRET)).ok, false, JSON.stringify(claims));
    }
  });
});

describe('when today’s passcode stops working', () => {
  const cases = [
    ['Asia/Kolkata', '2026-12-16T09:07:31.250Z', '2026-12-16T18:30:00.000Z'],
    ['Asia/Kolkata', '2026-12-16T18:29:59.999Z', '2026-12-16T18:30:00.000Z'],
    ['Asia/Kolkata', '2026-12-16T18:30:00.000Z', '2026-12-17T18:30:00.000Z'],
    ['UTC', '2026-12-16T00:00:00.000Z', '2026-12-17T00:00:00.000Z'],
    // A day an hour longer, and one an hour shorter.
    ['Europe/London', '2026-10-25T00:30:00.000Z', '2026-10-26T00:00:00.000Z'],
    ['Europe/London', '2026-03-29T00:30:00.000Z', '2026-03-29T23:00:00.000Z'],
  ];
  for (const [zone, at, want] of cases) {
    test(`${zone} at ${at}`, () => assert.equal(endOfDay(new Date(at), zone), want));
  }
});

test('a file name cut off in the middle of an emoji can still be downloaded', () => {
  const header = contentDisposition('party \ud83c.mp4');
  assert.match(header, /^attachment; filename="party \.mp4"; filename\*=UTF-8''party%20%EF%BF%BD\.mp4$/);
});

test('a timeline that cannot be dealt with does not keep the next ones unread', async () => {
  const now = new Date().toISOString();
  const timeline = (id) => ({
    assetId: id, displayName: `${id}.edl`, family: 'Document', type: 'Other', folderId: null, tags: [], createdAt: now, deletedAt: null,
    drive: { fileId: `d_${id}`, revisionId: 'r', sizeBytes: 200 }, availability: { status: 'AVAILABLE' },
  });
  const bad = timeline('bad');
  Object.defineProperty(bad, 'createdAt', { get() { throw new Error('a row nobody expected'); } });
  db.unfiled = [bad, timeline('good')];
  const edl = 'TITLE: T\nFCM: NON-DROP FRAME\n\n001  AX V C 00:00:00:00 00:00:05:00 01:00:00:00 01:00:05:00\n* FROM CLIP NAME: one.wav\n';
  const quiet = console.error;
  console.error = () => {};
  try {
    const out = await scanPending({ read: async () => Buffer.from(edl) });
    assert.equal(out.scanned, 2);
  } finally {
    console.error = quiet;
  }
  assert.equal(db.unfiled[1].timeline?.status, 'PARSED');
  assert.ok(bad.timeline.scanFailedAt, 'and it is tried again later');
  assert.equal(bad.timeline.signature, undefined);
});
