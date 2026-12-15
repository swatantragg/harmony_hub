// SK-V6.4.0: every endpoint the server has, taken from its own source, so one
// added later is covered the day it is written:
//
//   · without a sign-in it answers 401, unless it is on the short public list
//   · the admin ones answer a User 403, the storage screens both roles share aside
//   · whatever is put in a field it reads, it never answers 500

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { client, start, stop } from './harness.mjs';

const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

/** [{ method, path, file, fields }] for everything mounted under /api. */
function endpoints() {
  const mounts = new Map([...read('index.js').matchAll(/app\.use\('(\/api[^']*)',[^;]*?(\w+Router)\)/g)].map((m) => [m[2], m[1]]));
  const out = [];
  for (const file of readdirSync(new URL('../src/routes/', import.meta.url))) {
    const text = read(`routes/${file}`);
    const fields = new Set();
    for (const m of text.matchAll(/req\.body\??\.(\w+)/g)) fields.add(m[1]);
    for (const m of text.matchAll(/const \{([^}]*)\}\s*=\s*req\.body/g)) {
      for (const part of m[1].split(',')) { const name = /^\s*(\w+)/.exec(part)?.[1]; if (name) fields.add(name); }
    }
    for (const m of text.matchAll(/(\w+Router)\.(get|post|put|patch|delete)\(\s*(\[[^\]]*\]|'[^']+')/g)) {
      assert.ok(mounts.has(m[1]), `${m[1]} in ${file} is mounted`);
      for (const p of m[3].matchAll(/'([^']+)'/g)) {
        out.push({ method: m[2].toUpperCase(), path: `${mounts.get(m[1])}${p[1] === '/' ? '' : p[1]}`, file, fields: [...fields] });
      }
    }
  }
  return out;
}
const ALL = endpoints();

// Open on purpose: signing in, the addresses a share link works through, and file tickets, which carry their own signature.
const PUBLIC = [/^\/api\/auth\//, /^\/api\/s\//, /^\/api\/files\//];
// Keeping the library in step with Drive is everybody's here: `admin:storage` belongs to both roles (src/catalogue.js).
const SHARED = /^\/api\/admin\/(health$|storage\/)/;
const isPublic = (e) => PUBLIC.some((p) => p.test(e.path));

const now = new Date(Date.now() - 86_400_000).toISOString();
const folder = (id) => ({ _id: id, name: `Folder ${id}`, description: '', tags: [], parentId: null, driveFolderId: `drv_${id}`, createdBy: 'harness', createdAt: now, updatedAt: now, deletedAt: null });
const asset = (id, extra = {}) => ({
  assetId: id, displayName: `${id}.mp4`, originalName: `${id}.mp4`, description: '', type: 'Reel', family: 'Video', folderId: 'f1',
  drive: { fileId: `drive_${id}`, name: `${id}.mp4`, revisionId: 'r', sizeBytes: 10, mimeType: 'video/mp4', trashed: false, createdAt: now, modifiedAt: now },
  availability: { status: 'AVAILABLE', lastCheckedAt: now }, versionGroupId: `vg_${id}`, version: 'V1', isCurrent: true, supersedes: null, mimeType: 'video/mp4',
  durationSec: 60, tags: [], chapters: [{ id: 'ch1', title: 'One', startSec: 1, endSec: 5, createdAt: now, updatedAt: now }], uploadedBy: 'system', createdAt: now, updatedAt: now, deletedAt: null, ...extra,
});

const MEMBER = { name: 'Sweep Person', email: 'harness-sweep@example.test', password: 'Quiet-Lantern-Verse-7742!' };
let admin;
let memberId;
const signedInAdmin = async () => { const c = client(); assert.equal((await c.signIn()).status, 200); return c; };

before(async () => {
  await start({
    env: { RATE_LIMIT_HEAVY_MAX: '1000000', RATE_LIMIT_FILES_MAX: '1000000' },
    seed: {
      folders: [folder('f1'), folder('f2')],
      unfiled: [asset('a1'), asset('a2'), asset('tl', {
        displayName: 'Edit v1.xml', family: 'Document', mimeType: 'application/xml',
        timeline: { status: 'PARSED', kind: 'fcp7_xml', signature: 'drive_tl|r|10', refs: [{ key: 'a1|', name: 'a1.mp4', names: ['a1.mp4'], mediaDurationSec: null, ranges: [[1, 2]], rangeKnown: true, tracks: ['video'] }], folderIds: ['f1'] },
      })],
    },
  });
  admin = await signedInAdmin();
  const made = await admin.send('/api/admin/users', { method: 'POST', body: { name: MEMBER.name, email: MEMBER.email, role: 'User', password: MEMBER.password } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  memberId = (await admin.send('/api/admin/users')).body.data.find((u) => u.email === MEMBER.email)._id;
});
after(async () => { await stop(); });

const fill = (path) => path
  .replace(/^(\/api\/admin\/users)\/:\w+/, `$1/${memberId}`)
  .replace(/^(\/api\/folders)\/:\w+/, '$1/f1').replace(/^(\/api\/timelines)\/:\w+/, '$1/tl')
  .replace(/:chapterId/, 'ch1').replace(/:\w+(\([^)]*\))?/g, 'a1');

describe('every endpoint', () => {
  test('the list read from the source is the whole of it', () => {
    assert.ok(ALL.length >= 115, `${ALL.length} endpoints`);
    assert.equal(new Set(ALL.map((e) => e.file)).size, readdirSync(new URL('../src/routes/', import.meta.url)).length, 'every route file has at least one');
  });

  test('without a sign-in: 401, unless it is public on purpose', async () => {
    const open = [];
    for (const e of ALL.filter((x) => !isPublic(x))) {
      const res = await client().send(fill(e.path), { method: e.method, ...(e.method === 'GET' ? {} : { body: {} }) });
      if (res.status !== 401) open.push(`${res.status} ${e.method} ${e.path}`);
    }
    assert.deepEqual(open, []);
  });

  test('an admin endpoint refuses a User', async () => {
    const m = client();
    const first = await m.signIn({ email: MEMBER.email, password: MEMBER.password });
    assert.equal(first.status, 200);
    if (first.body.user?.mustChangePassword) {
      const set = await m.send('/api/auth/password', { method: 'POST', body: { currentPassword: MEMBER.password, newPassword: 'Second-Quiet-Lantern-Verse-8815!' } });
      m.token = set.body.accessToken;
    }
    const let_in = [];
    for (const e of ALL.filter((x) => x.path.startsWith('/api/admin/') && !SHARED.test(x.path))) {
      const res = await m.send(fill(e.path), { method: e.method, ...(e.method === 'GET' ? {} : { body: {} }) });
      if (res.status !== 403) let_in.push(`${res.status} ${e.method} ${e.path}`);
    }
    assert.deepEqual(let_in, []);
  });

  test('nobody signed out can stop the server, whatever they send the sign-in screens', async () => {
    // One of these, sent by anybody at all, ended the process until V6.4.0.
    for (const e of ALL.filter((x) => isPublic(x) && x.method !== 'GET')) {
      for (const value of [{ toString: 1, valueOf: 1 }, [{ toString: 1 }], { $ne: null }, [], 1, true, null, 'x'.repeat(50_000)]) {
        const res = await client().send(fill(e.path), { method: e.method, body: Object.fromEntries(e.fields.map((f) => [f, value])) });
        assert.ok(res.status >= 400 && res.status < 500 || res.status === 200 || res.status === 202, `${res.status} ${e.method} ${e.path} ${JSON.stringify(value).slice(0, 40)}`);
        assert.ok(!res.body?.accessToken, `${e.path} signs nobody in for that`);
      }
    }
    assert.equal((await client().send('/healthz')).status, 200);
  });

  test('a handler that fails after waiting for something is an error, not the end of the server', async () => {
    const { default: express } = await import('express');
    await import('../src/util/async-routes.js');
    const app = express();
    app.get('/late', async () => { await null; throw new Error('late'); });
    app.get('/now', () => { throw new Error('now'); });
    app.get('/nothing', async () => Promise.reject()); // eslint-disable-line prefer-promise-reject-errors
    app.get('/fine', async (_req, res) => { await null; res.json({ ok: true }); });
    app.use((err, _req, res, _next) => res.status(500).json({ said: err.message }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => { server.once('listening', r); });
    const ask = async (p) => { const r = await fetch(`http://127.0.0.1:${server.address().port}${p}`); return [r.status, await r.json()]; };
    assert.deepEqual(await ask('/late'), [500, { said: 'late' }]);
    assert.deepEqual(await ask('/now'), [500, { said: 'now' }]);
    assert.equal((await ask('/nothing'))[0], 500);
    assert.deepEqual(await ask('/fine'), [200, { ok: true }]);
    server.close();
    server.closeAllConnections();
  });

  test('the wrong thing in any field, or in the query: never a 500', async () => {
    const evil = [{ toString: 1, valueOf: 1 }, [{ toString: 1 }], [null], { $ne: null }, 'x'.repeat(50_000), -1, true, null, '__proto__'];
    // Not swept: what would sign this test out, or take the account it is using away.
    const skip = (e) => /\/auth\/(logout|password|refresh|step-up)/.test(e.path);
    const broke = new Set();
    const ask = async (e, options, what) => {
      let res = await admin.send(`${fill(e.path)}${options.query ?? ''}`, { method: e.method, body: options.body });
      if (res.status === 401 && !isPublic(e)) { admin = await signedInAdmin(); res = await admin.send(`${fill(e.path)}${options.query ?? ''}`, { method: e.method, body: options.body }); }
      // 502 and 503 are Google Drive being out of reach, which here it always is.
      if (res.status >= 500 && ![502, 503].includes(res.status)) broke.add(`${res.status} ${e.method} ${e.path} ${what}`);
    };
    const order = { GET: 0, POST: 1, PUT: 2, PATCH: 3, DELETE: 4 };
    for (const e of ALL.filter((x) => !skip(x)).sort((a, b) => order[a.method] - order[b.method])) {
      if (e.method === 'GET') {
        for (const q of ['?q[$ne]=1&state[]=1&limit[a]=b&page=-1&sort=__proto__&type[]=x&tag[$gt]=&from=nonsense&to[]=1&cursor=%00', `?q=${'('.repeat(200)}&limit=1e99&page=1e99&offset=NaN`]) await ask(e, { query: q }, q.slice(0, 20));
        continue;
      }
      // One field at a time with a few of them, then every field at once with each. The ones that check a password take a quarter of a second.
      for (const field of e.fields) for (const value of [evil[0], evil[2], evil[5]]) await ask(e, { body: { [field]: value } }, `${field}=${JSON.stringify(value).slice(0, 30)}`);
      for (const value of evil) await ask(e, { body: Object.fromEntries(e.fields.map((f) => [f, value])) }, `all=${JSON.stringify(value).slice(0, 30)}`);
    }
    assert.deepEqual([...broke], []);
    assert.equal((await admin.send('/api/dashboard')).status, 200, 'and the server is still up');
  });
});
