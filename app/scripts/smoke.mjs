import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import dotenv from 'dotenv';

const here = path.dirname(new URL(import.meta.url).pathname);
for (const file of [path.resolve(here, '../.env'), path.resolve(here, '../server/.env')]) {
  if (fs.existsSync(file)) dotenv.config({ path: file });
}

const API = (process.env.SMOKE_API || process.env.PUBLIC_ORIGIN || 'http://localhost:8100') + '/api';
const EMAIL = process.env.SMOKE_EMAIL || process.env.ADMIN_EMAIL || 'swatantra.goongoonalo@gmail.com';
const PASSWORD = process.env.SMOKE_PASSWORD || process.env.ADMIN_PASSWORD || '12345678';

let token = null;
let passed = 0;
let failed = 0;

const ok = (label, extra = '') => { passed += 1; console.log(`  ✓ ${label}${extra ? `  ${extra}` : ''}`); };
const bad = (label, err) => { failed += 1; console.log(`  ✗ ${label}\n      ${err}`); };
const gb = (n) => (n == null ? '—' : n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : `${(n / 1024 ** 2).toFixed(0)} MB`);
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function call(pathname, { method = 'GET', body, auth = true } = {}) {
  const res = await fetch(`${API}${pathname}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(auth && token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const payload = text ? JSON.parse(text) : null;
  if (!res.ok) {
    throw new Error(`${method} ${pathname} → ${res.status} ${payload?.title || ''} ${payload?.detail || ''}`);
  }
  return payload;
}

function makeWav(seconds = 2, sampleRate = 8000) {
  const n = seconds * sampleRate;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + n, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write('data', 36);
  header.writeUInt32LE(n, 40);
  const data = Buffer.alloc(n);
  for (let i = 0; i < n; i += 1) {
    data[i] = Math.round(128 + Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 90);
  }
  return Buffer.concat([header, data]);
}

async function main() {
  console.log(`\nGCloud · smoke test  →  ${API}\n`);

  const health = await fetch(`${API.replace(/\/api$/, '')}/healthz`).then((r) => r.json());
  console.log(`  storage: ${health.storage.provider} · ${health.storage.authMode}`
    + `${health.storage.sharedDrive ? ' · shared drive' : ' · my drive'}`);
  console.log(`  mongo:   ${health.mongo.db} (${health.mongo.connected ? 'connected' : 'DOWN'})\n`);

  const auth = await call('/auth/login', { method: 'POST', auth: false, body: { email: EMAIL, password: PASSWORD } });
  token = auth.accessToken;
  ok('sign in', `as ${auth.user.name} (${auth.user.role})`);

  // Files are added in Google Drive now, never through the app. So this puts
  // its test files straight into Drive with the Drive API — exactly what a
  // person does from drive.google.com — and checks the app picks them up.
  const drive = await import('../server/src/storage/drive.js');
  const sync = (full = false) => call('/admin/storage/sync', { method: 'POST', body: { full } });
  // Everything the sync just brought in is on the review list, which matches
  // names by plain substring — so that is where a new file is looked up.
  const assetByFileId = async (fileId, q) => {
    const found = await call(`/review?reason=new&limit=200&q=${encodeURIComponent(q)}`);
    return (found.files?.data || []).find((a) => a.drive?.fileId === fileId) ?? null;
  };

  const stamp = Date.now();
  const body = makeWav(2);
  const filename = `smoke_test_${stamp}.wav`;
  const big = Buffer.alloc(20 * 1024 * 1024);
  for (let i = 0; i < big.length; i += 4096) big.writeUInt32LE(i, i);
  const driveIds = [];
  let driveFolder = null;
  let assetId;
  let bigIds = [];

  try {
    const pending = await call('/review/count');
    const rootId = pending.driveUrl?.split('/folders/')[1];
    if (!rootId) throw new Error('the app did not say where the library is in Google Drive — is Drive reachable?');
    ok('the library in Google Drive', pending.driveUrl);

    driveFolder = await drive.createFolder({ name: `Smoke folder ${stamp}`, parentId: rootId });
    driveIds.push(driveFolder.id);
    const added = await drive.uploadSimple({ name: filename, parentId: driveFolder.id, mimeType: 'audio/wav', body });
    driveIds.push(added.id);
    const bigA = await drive.uploadSimple({ name: `smoke_big_a_${stamp}.bin`, parentId: rootId, mimeType: 'application/octet-stream', body: big });
    const bigB = await drive.uploadSimple({ name: `smoke_big_b_${stamp}.bin`, parentId: rootId, mimeType: 'application/octet-stream', body: big });
    driveIds.push(bigA.id, bigB.id);
    ok('files and a folder put straight into Google Drive', `${filename} in “${driveFolder.name}”, and two identical 20 MB files`);

    const first = await sync();
    if (first.counts.filesAdopted < 3 || first.counts.foldersAdopted < 1) {
      throw new Error(`the sync adopted ${first.counts.filesAdopted} files and ${first.counts.foldersAdopted} folders, expected at least 3 and 1`);
    }
    ok('the sync picks them up', `${first.mode} pass · ${first.counts.filesAdopted} files, ${first.counts.foldersAdopted} folders · ${first.durationMs} ms`);

    const asset = await assetByFileId(added.id, filename);
    if (!asset) throw new Error('the file added in Drive is not in the library after a sync');
    assetId = asset.assetId;
    if (asset.folderName !== driveFolder.name) throw new Error(`filed under “${asset.folderName}”, expected “${driveFolder.name}”`);
    if (asset.drive.sizeBytes !== body.length) throw new Error(`size mismatch: put ${body.length}, catalogued ${asset.drive.sizeBytes}`);
    ok('it lands in the folder Drive has it in', `${asset.folderName}/${asset.displayName}`);

    const queue = await call(`/review?q=${encodeURIComponent(`smoke_test_${stamp}`)}`);
    const queued = queue.files.data.find((a) => a.assetId === assetId);
    if (queued?.reviewReason !== 'NEW') throw new Error('the new file is not waiting on the review list');
    ok('and waits on the review list as New');

    if (asset.drive.sha256 && asset.drive.sha256 !== sha256(body)) {
      throw new Error(`Drive's sha256 ${asset.drive.sha256} does not match ours ${sha256(body)}`);
    }
    ok('Google returns a checksum', asset.drive.sha256 ? `sha256 ${asset.drive.sha256.slice(0, 16)}…` : `md5 ${asset.drive.md5}`);

    const verified = await call(`/assets/${assetId}/verify`, { method: 'POST' });
    if (verified.status !== 'AVAILABLE') throw new Error(`expected AVAILABLE, got ${verified.status}: ${verified.detail}`);
    ok('verify availability (live files.get)', verified.status);

    const dl = await call(`/assets/${assetId}/download`, { method: 'POST' });
    const fetched = Buffer.from(await (await fetch(dl.url)).arrayBuffer());
    if (!fetched.equals(body)) throw new Error('downloaded bytes differ from what was put in Drive');
    ok('signed download returns the exact bytes', `${fetched.length} bytes`);

    const tagged = await call(`/assets/${assetId}`, { method: 'PATCH', body: { tags: ['Demo'], type: 'Audio Snippet' } });
    if (tagged.awaitingReview) throw new Error('saving its details did not take it off the review list');
    ok('tagging it counts as reviewing it');

    const newName = `renamed_${filename}`;
    const renamed = await call(`/assets/${assetId}/rename`, { method: 'PATCH', body: { displayName: newName } });
    if (renamed.drive.fileId !== added.id) throw new Error(`the Drive file id changed: ${added.id} → ${renamed.drive.fileId}`);
    if (renamed.drive.name !== newName) throw new Error(`Drive still calls it ${renamed.drive.name}`);
    const dl2 = await call(`/assets/${assetId}/download`, { method: 'POST' });
    const disp = (await fetch(dl2.url)).headers.get('content-disposition') || '';
    if (!disp.includes(newName)) throw new Error(`Content-Disposition does not carry the new name: ${disp}`);
    ok('rename from the app', 'same file id, renamed in Drive, downloads as the new name');

    const pv = await call(`/assets/${assetId}/preview`, { method: 'POST' });
    const ranged = await fetch(pv.url, { headers: { Range: 'bytes=0-1023' } });
    if (ranged.status !== 206) throw new Error(`expected 206 Partial Content, got ${ranged.status}`);
    ok('HTTP Range request', `206 · ${ranged.headers.get('content-range')}`);

    const share = await call('/shares', {
      method: 'POST',
      body: { assetId, audience: 'PUBLIC', expiresIn: '1h', canDownload: true, maxDownloads: 3, note: 'smoke test' },
    });
    const opened = await call(`/s/${share.token}`, { auth: false });
    if (opened.asset.assetId !== assetId) throw new Error('the share resolved to the wrong asset');
    const shareDl = await call(`/s/${share.token}/download`, { method: 'POST', auth: false });
    const shareBytes = Buffer.from(await (await fetch(shareDl.url)).arrayBuffer());
    if (!shareBytes.equals(body)) throw new Error('the shared download returned different bytes');
    ok('public share link', `anonymous open + download · ${shareDl.downloadsRemaining} left`);
    await call(`/shares/${share._id}`, { method: 'DELETE' });
    const revoked = await fetch(`${API}/s/${share.token}`);
    if (revoked.status !== 410) throw new Error(`a revoked link should answer 410, got ${revoked.status}`);
    ok('revocation takes effect immediately', '410 Gone');

    // Somebody reorganises in Drive: renames the file and moves it out of its folder.
    const driveName = `moved_in_drive_${stamp}.wav`;
    await drive.updateFile(added.id, { name: driveName, addParents: [rootId], removeParents: [driveFolder.id] });
    await sync();
    const followed = await call(`/assets/${assetId}`);
    if (followed.displayName !== driveName) throw new Error(`a rename made in Drive was not followed: still ${followed.displayName}`);
    if (followed.folderId) throw new Error(`a move made in Drive was not followed: still in ${followed.folderName}`);
    const kinds = (followed.driveChanges || []).map((c) => c.kind).sort().join('+');
    if (followed.reviewReason !== 'CHANGED' || kinds !== 'MOVED+RENAMED') {
      throw new Error(`expected it back on the review list as Changed (MOVED+RENAMED), got ${followed.reviewReason} (${kinds})`);
    }
    ok('a rename and a move made in Drive are followed', 'and the file asks for its tags to be checked again');
    await call('/review/done', { method: 'POST', body: { assetIds: [assetId] } });

    const dupes = await call('/dedupe/scan?level=exact');
    bigIds = await Promise.all([bigA, bigB].map(async (f) => (await assetByFileId(f.id, f.name))?.assetId));
    const group = dupes.groups.find((g) => bigIds.every((id) => g.members.some((m) => m.assetId === id)));
    if (!group) throw new Error('two byte-identical files added in Drive were not detected as duplicates');
    ok('de-duplication finds identical files by checksum', `${gb(group.reclaimableBytes)} recoverable, confidence ${group.confidence}`);

    // The folder goes in the Drive bin: it leaves the library's lists.
    await drive.trashFile(driveFolder.id);
    await sync();
    const folders = await call('/folders');
    if (folders.data.some((f) => f.driveFolderId === driveFolder.id)) throw new Error('a folder binned in Drive is still listed');
    ok('a folder put in the Drive bin leaves the folder list');

    const quota = await call('/admin/storage/quota');
    ok('Drive quota', quota.unlimited
      ? 'unlimited (pooled Shared Drive)'
      : `${gb(quota.available)} free of ${gb(quota.limit)} · library holds ${gb(quota.libraryBytes)}`);

    const run = await call('/admin/storage/reconcile', { method: 'POST' });
    ok('reconciliation', `${run.objectsScanned} Drive files · ${run.assetsScanned} catalogued · ${run.durationMs} ms`);
  } catch (err) {
    bad('add-in-Drive / sync / retrieve / rename / move / share / dedupe flow', err.message);
  } finally {
    for (const id of [assetId, ...bigIds].filter(Boolean)) {
      try {
        const current = await call(`/assets/${id}`);
        await call(`/assets/${id}/purge`, { method: 'DELETE', body: { confirm: current.displayName } });
        const gone = await fetch(`${API}/assets/${id}`, { headers: { authorization: `Bearer ${token}` } });
        if (gone.status !== 404) throw new Error(`purged asset still resolves (HTTP ${gone.status})`);
      } catch (err) {
        bad('cleanup', err.message);
      }
    }
    // Whatever the purges did not reach — and the folder — is removed from Drive directly.
    for (const id of driveIds.reverse()) await drive.deleteFile(id).catch(() => null);
    if (driveIds.length) ok('cleanup', 'test files purged, test folder removed from Drive');
  }

  console.log(`\n  ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('\nSmoke test could not run:', err.message, '\n');
  process.exit(1);
});
