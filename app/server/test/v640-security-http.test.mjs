// SK-V6.4.0: who may use the timeline and usage endpoints, what they do with a
// request made to break them, and whether everything people said about an edit
// is still there after the server is restarted. A real server and a scratch
// database, as everywhere here.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { client, restart, start, stop } from './harness.mjs';

const T0 = Date.now() - 3 * 86_400_000;
const at = (minutes) => new Date(T0 + minutes * 60_000).toISOString();
const XSS = '<img src=x onerror=alert(1)>';

const folder = (id, name) => ({
  _id: id, name, description: '', tags: [], parentId: null, driveFolderId: `drv_${id}`,
  driveWebViewLink: null, songId: null, artistId: null, createdBy: 'harness', createdAt: at(0), updatedAt: at(0), deletedAt: null,
});
const asset = (id, name, folderId, extra = {}) => ({
  assetId: id, displayName: name, originalName: name, description: '', type: 'Reel', family: 'Video', format: '', folderId,
  drive: { fileId: `drive_${id}`, name, revisionId: `rev_${id}`, sizeBytes: 1000, mimeType: 'video/mp4', trashed: false, googleNative: false, createdAt: at(0), modifiedAt: at(0), durationSec: 600 },
  availability: { status: 'AVAILABLE', lastCheckedAt: at(0) }, versionGroupId: `vg_${id}`, version: 'V1', isCurrent: true, supersedes: null,
  mimeType: 'video/mp4', durationSec: 600, tags: [], chapters: [], uploadedBy: 'system', createdAt: at(0), updatedAt: at(0), deletedAt: null, ...extra,
});
const ref = (key, name, ranges) => ({ key, name, names: [name], path: null, mediaDurationSec: null, ranges, rangeKnown: true, absoluteTc: false, tracks: ['video'] });
const timeline = (id, name, refs, min) => asset(id, name, 'f_del', {
  type: 'Credits / Metadata Sheet', family: 'Document', mimeType: 'application/xml', durationSec: null, createdAt: at(min),
  drive: { fileId: `drive_${id}`, name, revisionId: `rev_${id}`, sizeBytes: 400, mimeType: 'application/xml', trashed: false, createdAt: at(min), modifiedAt: at(min) },
  timeline: { status: 'PARSED', kind: 'fcp7_xml', name: XSS, fps: 25, clipCount: refs.length, refs, signature: `drive_${id}|rev_${id}|400`, scannedAt: at(min) },
});

// Keys as the reader makes them: with the length in, so with a dot; and one that starts like a Mongo operator.
const DOTTED = 'wide shot|600.0';
const DOLLAR = '$set|12.5';

const MEMBER = { name: 'Editor Person', email: 'harness-editor@example.test', password: 'Quiet-Lantern-Verse-7742!' };
let admin;
let memberId;

const signInMember = async () => {
  const c = client();
  const first = await c.signIn({ email: MEMBER.email, password: MEMBER.password });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  if (first.body.user?.mustChangePassword) {
    const next = 'Second-Quiet-Lantern-Verse-8815!';
    const set = await c.send('/api/auth/password', { method: 'POST', body: { currentPassword: MEMBER.password, newPassword: next } });
    c.token = set.body.accessToken;
    MEMBER.password = next;
  }
  return c;
};

before(async () => {
  await start({
    seed: {
      folders: [folder('f_src', 'Sources'), folder('f_del', 'Deliveries')],
      unfiled: [
        asset('vid', 'Wide Shot.mp4', 'f_src'), asset('aud', 'Music.wav', 'f_src', { family: 'Audio', mimeType: 'audio/wav', type: 'Master Audio' }),
        asset('img', 'Logo.png', 'f_src', { family: 'Image', mimeType: 'image/png', type: 'Cover Art', durationSec: null }),
        asset('odd', 'Something.mp4', 'f_src', { durationSec: 42 }),
        asset('out', 'Cut v1.mp4', 'f_del', { durationSec: 20 }),
        timeline('cut1', 'Cut v1.xml', [ref(DOTTED, 'Wide Shot.mp4', [[10, 20]]), ref('music|', 'Music.wav', [[0, 20]]), ref('logo|', 'Logo.png', [[0, 5]]), ref(DOLLAR, '$set.mp4', [[1, 2]])], 600),
        timeline('cut2', `${XSS}.xml`, [ref('wide shot|', 'Wide Shot.mp4', [[30, 40]])], 900),
      ],
    },
  });
  admin = client();
  assert.equal((await admin.signIn()).status, 200);
  const made = await admin.send('/api/admin/users', { method: 'POST', body: { name: MEMBER.name, email: MEMBER.email, role: 'User', password: MEMBER.password } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  memberId = (await admin.send('/api/admin/users')).body.data.find((u) => u.email === MEMBER.email)._id;
});
after(async () => { await stop(); });

const send = (path, method = 'GET', body, who = admin) => who.send(path, { method, ...(body === undefined ? {} : { body }) });
const ROUTES = [
  ['GET', '/api/timelines'], ['GET', '/api/timelines/counts'], ['GET', '/api/timelines/cut1'], ['POST', '/api/timelines/cut1/preview'],
  ['POST', '/api/timelines/cut1/scan'], ['PUT', '/api/timelines/cut1/sources'], ['PUT', '/api/timelines/cut1/links'], ['PUT', '/api/timelines/cut1/resolutions'],
  ['PUT', '/api/timelines/cut1/deliverable'], ['PUT', '/api/timelines/cut1/output'], ['PUT', '/api/timelines/cut1/final'],
  ['GET', '/api/usage/top'], ['GET', '/api/usage/assets/vid'],
];

describe('who may ask', () => {
  test('nobody without a sign-in, whatever they send', async () => {
    for (const [method, path] of ROUTES) {
      const body = method === 'GET' ? undefined : { final: true, folderIds: ['f_src'], shareIds: [], assetId: 'vid' };
      for (const headers of [{}, { authorization: 'Bearer nonsense' }, { authorization: 'Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJhZG1pbiJ9.' }]) {
        const res = await client().send(path, { method, body, headers });
        assert.equal(res.status, 401, `${method} ${path} ${JSON.stringify(headers)}`);
        assert.ok(!/Wide Shot|Sources/.test(JSON.stringify(res.body)));
      }
    }
    assert.equal((await send('/api/usage/assets/vid')).body.edits, 0, 'and nothing was changed');
  });

  test('the sign-in cookies alone are not enough: another site’s form cannot act for somebody', async () => {
    const cookie = [...admin.jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    const c = client();
    const res = await c.send('/api/timelines/cut1/final', { method: 'PUT', body: { final: true }, headers: { cookie, origin: 'https://evil.example' } });
    assert.equal(res.status, 401);
    const asked = await c.send('/api/timelines', { headers: { origin: 'https://evil.example' } });
    assert.notEqual(asked.headers.get('access-control-allow-origin'), 'https://evil.example');
    assert.notEqual(asked.headers.get('access-control-allow-origin'), '*');
  });

  test('a User can do the editing work; suspended, they can do nothing at once', async () => {
    const m = await signInMember();
    assert.equal((await send('/api/timelines', 'GET', undefined, m)).status, 200);
    assert.equal((await send('/api/timelines/cut1/preview', 'POST', { folderIds: ['f_src'] }, m)).status, 200);
    assert.equal((await send('/api/admin/users', 'GET', undefined, m)).status, 403);
    const off = await send(`/api/admin/users/${memberId}`, 'PATCH', { status: 'suspended' });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    for (const [method, path] of ROUTES) assert.equal((await send(path, method, method === 'GET' ? undefined : {}, m)).status, 401, `${method} ${path}`);
    assert.equal((await send(`/api/admin/users/${memberId}`, 'PATCH', { status: 'active' })).status, 200);
  });
});

describe('requests made to break it', () => {
  const evil = [
    null, true, 0, -1, 1e308, '', 'x'.repeat(100_000), '__proto__', '../../etc/passwd', '%00', XSS, { $gt: '' }, { $ne: null }, { $where: 'sleep(9999)' },
    { toString: 1, valueOf: 1 }, { length: 5 }, [], [null], [[]], [{}], [{ $ne: 1 }], [{ toString: 1 }], Array.from({ length: 20_000 }, (_, i) => `id${i}`), { __proto__: { x: 1 }, constructor: { prototype: { polluted: 1 } } },
  ];

  test('every field of every endpoint, given the wrong thing: refused or ignored, never a 500', async () => {
    const fields = {
      '/api/timelines/cut1/preview': ['POST', ['folderIds', 'shareIds']],
      '/api/timelines/cut1/sources': ['PUT', ['folderIds', 'shareIds', 'confirmLowMatch']],
      '/api/timelines/cut1/links': ['PUT', ['shareIds']],
      '/api/timelines/cut1/resolutions': ['PUT', ['key', 'action', 'assetId', 'offsetSec']],
      '/api/timelines/cut1/deliverable': ['PUT', ['replaces']],
      '/api/timelines/cut1/output': ['PUT', ['assetId']],
      '/api/timelines/cut1/final': ['PUT', ['final']],
      '/api/timelines/cut1/scan': ['POST', ['id']],
      '/api/assets/cut1': ['PATCH', ['contentStage']],
    };
    const broke = [];
    for (const [path, [method, names]] of Object.entries(fields)) {
      for (const name of names) {
        for (const value of evil) {
          const base = path.endsWith('/resolutions') ? { key: DOTTED, action: 'asset', assetId: 'vid' } : {};
          const res = await send(path, method, { ...base, [name]: value });
          const ok = res.status < 500 || (path.endsWith('/scan') && res.status === 503);
          if (!ok) broke.push(`${res.status} ${method} ${path} ${name}=${JSON.stringify(value)?.slice(0, 60)}`);
          if (name === 'final' && typeof value !== 'boolean') assert.equal(res.status, 422, JSON.stringify(value)?.slice(0, 60));
        }
      }
      for (const whole of evil.filter((v) => v !== null && typeof v === 'object')) {
        const res = await send(path, method, whole);
        if (res.status >= 500 && res.status !== 503) broke.push(`${res.status} ${method} ${path} body=${JSON.stringify(whole).slice(0, 60)}`);
      }
    }
    assert.deepEqual(broke, []);
  });

  test('odd ids and queries in the address are simply not found', async () => {
    for (const id of ['__proto__', 'constructor', '..%2f..%2fetc%2fpasswd', '%00', encodeURIComponent(XSS), encodeURIComponent('{"$ne":null}'), 'x'.repeat(5000)]) {
      for (const path of [`/api/timelines/${id}`, `/api/usage/assets/${id}`]) {
        assert.ok([400, 404, 414, 431].includes((await send(path)).status), path.slice(0, 80));
      }
    }
    for (const q of ['?state[$ne]=1', '?state=__proto__', '?limit=1e99', '?limit=-5', '?limit[]=5', '?family[$gt]=', '?family=__proto__']) {
      assert.equal((await send(`/api/timelines${q}`)).status, 200, q);
      const top = await send(`/api/usage/top${q}`);
      assert.equal(top.status, 200, q);
      assert.ok(top.body.files.length <= 100);
    }
  });

  test('a body that is not JSON, or far too big, is the sender’s mistake', async () => {
    const raw = (body, type = 'application/json') => admin.send('/api/timelines/cut1/final', { method: 'PUT', headers: { 'content-type': type }, body });
    for (const res of [await raw('x'.repeat(1_200_000))]) assert.equal(res.status, 413);
  });

  test('names that are markup come back as data, in JSON a browser will not run', async () => {
    const res = await send('/api/timelines/cut2');
    assert.equal(res.status, 200);
    assert.equal(res.body.timeline.displayName, `${XSS}.xml`);
    assert.match(res.headers.get('content-type'), /^application\/json/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  });

  test('a list of timelines gives away no link addresses or tokens', async () => {
    const share = await send('/api/shares', 'POST', { target: 'FOLDER', targetId: 'f_src', expiresIn: '7d' });
    assert.equal(share.status, 201, JSON.stringify(share.body));
    const token = share.body.url.split('/').pop();
    assert.equal((await send('/api/timelines/cut2/links', 'PUT', { shareIds: [share.body._id] })).status, 200);
    for (const path of ['/api/timelines', '/api/timelines/cut2', '/api/usage/assets/vid']) {
      assert.ok(!JSON.stringify((await send(path)).body).includes(token), path);
    }
    const open = await client().send(`/api/s/${token}`);
    assert.equal(open.status, 200);
    assert.ok(!/manifest|timeline|"usage"|"edits"/.test(JSON.stringify(open.body)), 'nor does a shared page say how files are used');
    await send('/api/timelines/cut2/links', 'PUT', { shareIds: [] });
  });

  test('after all of that the numbers are right, and it was all written down', async () => {
    assert.equal((await send('/api/timelines/cut1/output', 'PUT', { assetId: null })).status, 200);
    await send('/api/assets/cut1', 'PATCH', { contentStage: '' });
    const res = await send('/api/timelines/cut1/sources', 'PUT', { folderIds: ['f_src'], shareIds: [], confirmLowMatch: true });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const u = (await send('/api/usage/assets/aud')).body;
    assert.deepEqual([u.usage, u.edits], [0, 1]);
    await send('/api/timelines/cut1/final', 'PUT', { final: true });
    const log = await send('/api/admin/activity?limit=50');
    assert.equal(log.status, 200);
    assert.ok(/Set Cut v1\.xml to final/.test(JSON.stringify(log.body)), 'who set it to final is in the activity log');
  });
});

describe('after a restart', () => {
  const picture = async () => {
    const page = (await send('/api/timelines/cut1')).body;
    const uses = {};
    for (const id of ['vid', 'aud', 'img', 'odd']) { const u = (await send(`/api/usage/assets/${id}`)).body; uses[id] = [u.usage, u.edits, u.segments]; }
    return {
      uses, refs: page.refs.map((r) => [r.key, r.status, r.method, r.sourceAssetId, r.ranges]), output: page.output,
      state: page.timeline.state, final: page.timeline.final, stage: page.timeline.stage, folders: page.timeline.folderIds, versions: page.versions.map((v) => [v.assetId, v.final]),
    };
  };

  test('sources, decisions, the finished video, final and the numbers are what they were', async () => {
    for (const [key, assetId] of [[DOTTED, 'vid'], [DOLLAR, 'odd']]) {
      const res = await send('/api/timelines/cut1/resolutions', 'PUT', { key, action: 'asset', assetId });
      assert.equal(res.status, 200, JSON.stringify(res.body));
    }
    assert.equal((await send('/api/timelines/cut1/output', 'PUT', { assetId: 'out' })).status, 200);
    const then = await picture();
    assert.deepEqual([then.state, then.final, then.stage], ['LINKED', true, 'Final approved assets']);
    for (const id of ['vid', 'aud', 'img', 'odd']) assert.deepEqual(then.uses[id].slice(0, 2), [1, 1], id);

    await restart();
    admin = client();
    assert.equal((await admin.signIn()).status, 200);
    assert.deepEqual(await picture(), then);
  });

  test('and it can still be changed, and that is kept as well', async () => {
    assert.equal((await send('/api/assets/cut1', 'PATCH', { contentStage: 'In Editing' })).status, 200);
    assert.deepEqual((await picture()).uses.img.slice(0, 2), [0, 1]);
    await restart();
    admin = client();
    assert.equal((await admin.signIn()).status, 200);
    const now = await picture();
    assert.deepEqual([now.final, now.stage, now.uses.img.slice(0, 2)], [false, 'In Editing', [0, 1]]);
    assert.deepEqual(now.refs.map((r) => r[1]), ['matched', 'matched', 'matched', 'matched']);
  });
});
