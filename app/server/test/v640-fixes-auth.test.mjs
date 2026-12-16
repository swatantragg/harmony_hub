// Sign-in, sessions, passcodes and file links: each case here was a hole or a
// bug found in the V6.4.0 security pass, and fails if it comes back.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { ADMIN, FILE_KEY, client, start, stop } from './harness.mjs';

const TEST_MONGO = process.env.TEST_MONGODB_URI
  || 'mongodb://gcloud:gcloud@127.0.0.1:27017/?authSource=admin';

let conn;
const post = (c, path, body = {}) => c.send(path, { method: 'POST', body });
const row = (name) => conn.collection(name);
const sha = (v) => createHash('sha256').update(v).digest('hex');
const refreshCookie = (c) => [...c.jar.entries()].find(([k]) => /\.rt$/.test(k));
const signedIn = async (who) => {
  const c = client();
  const res = await c.signIn(who);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return c;
};

const PEOPLE = {
  reset: { email: 'reset-person@example.test', password: 'Quiet-Lantern-Verse-7742!' },
  resume: { email: 'resume-person@example.test', password: 'Amber-Quill-Meadow-3391!' },
  guess: { email: 'guess-person@example.test', password: 'Copper-Willow-Tide-5518!' },
};

before(async () => {
  const { dbName } = await start();
  const { default: mongoose } = await import('mongoose');
  conn = await mongoose.createConnection(TEST_MONGO, { dbName }).asPromise();

  const admin = await signedIn();
  for (const [name, p] of Object.entries(PEOPLE)) {
    const first = `First-${p.password}`;
    const made = await post(admin, '/api/admin/users', { name: `Person ${name}x`, email: p.email, role: 'User', password: first });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    p.id = made.body._id;
    const c = await signedIn({ email: p.email, password: first });
    assert.equal((await post(c, '/api/auth/password', { currentPassword: first, newPassword: p.password })).status, 200);
  }
});
after(async () => { await conn?.close(); await stop(); });

describe('a password reset code', () => {
  test('sets a password and does nothing else: it signs nobody in', async () => {
    const c = client();
    const asked = await post(c, '/api/auth/forgot', { email: PEOPLE.reset.email });
    const res = await post(c, '/api/auth/otp', { otpToken: asked.body.resetToken, code: asked.body.devCode });
    assert.equal(res.status, 401, JSON.stringify(res.body));
    assert.equal(res.body.accessToken, undefined);
    assert.equal((await post(c, '/api/auth/otp/resend', { otpToken: asked.body.resetToken })).status, 401);

    const set = await post(c, '/api/auth/reset', { resetToken: asked.body.resetToken, code: asked.body.devCode, newPassword: 'Velvet-Harbour-Stone-2207!' });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    PEOPLE.reset.password = 'Velvet-Harbour-Stone-2207!';
    await signedIn(PEOPLE.reset);
  });

  test('an address with no account is answered the same way, all the way through', async () => {
    const steps = async (email) => {
      const c = client();
      const asked = await post(c, '/api/auth/forgot', { email });
      const shape = ({ devCode, resetToken, ...rest }) => ({ ...rest, token: typeof resetToken });
      const claims = JSON.parse(Buffer.from(String(asked.body.resetToken ?? '').split('.')[0] || 'e30', 'base64url').toString());
      const out = [asked.status, shape(asked.body), Object.keys(claims).sort(), claims.u ?? null];
      // Seven digits is never the code, so this is a wrong one every time.
      for (let i = 0; i < 7; i += 1) {
        const res = await post(c, '/api/auth/reset', { resetToken: asked.body.resetToken, code: '0000000', newPassword: 'Velvet-Harbour-Stone-2207!' });
        out.push([res.status, res.body.detail, res.body.attemptsLeft]);
      }
      return out;
    };
    const known = await steps(PEOPLE.reset.email);
    assert.equal(known[1].token, 'string');
    assert.deepEqual(await steps('nobody-at-all@example.test'), known);
  });
});

describe('carrying on the next morning', () => {
  const yesterday = (c) => row('sessions').updateOne({ tokenHash: sha(refreshCookie(c)[1]) }, { $set: { dayKey: '2020-01-01' } });

  test('a session from yesterday is asked for a passcode, and works', async () => {
    const c = await signedIn(PEOPLE.resume);
    await yesterday(c);
    assert.equal((await post(c, '/api/auth/refresh')).body.canResume, true);
    const asked = await post(c, '/api/auth/otp/resume');
    assert.equal(asked.status, 202, JSON.stringify(asked.body));
    const res = await post(c, '/api/auth/otp', { otpToken: asked.body.otpToken, code: asked.body.devCode });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  });

  test('a session that was ended cannot be carried on', async () => {
    const c = await signedIn(PEOPLE.resume);
    const other = await signedIn(PEOPLE.resume);
    assert.equal((await post(other, '/api/auth/logout-all')).status, 200);
    const asked = await post(c, '/api/auth/otp/resume');
    assert.equal(asked.status, 401, JSON.stringify(asked.body));
  });

  test('nor one ended while its passcode was on the way', async () => {
    const c = await signedIn(PEOPLE.resume);
    await yesterday(c);
    const asked = await post(c, '/api/auth/otp/resume');
    assert.equal(asked.status, 202);
    const other = await signedIn(PEOPLE.resume);
    assert.equal((await post(other, '/api/auth/logout-all')).status, 200);
    const again = await post(c, '/api/auth/otp/resend', { otpToken: asked.body.otpToken });
    assert.equal(again.status, 401, 'no second code for it either');
    const res = await post(c, '/api/auth/otp', { otpToken: asked.body.otpToken, code: asked.body.devCode });
    assert.equal(res.status, 401, JSON.stringify(res.body));
    assert.equal(res.body.accessToken, undefined);
  });

  test('a sign-in token already exchanged cannot ask for one', async () => {
    const c = await signedIn(PEOPLE.resume);
    const [name, spent] = refreshCookie(c);
    assert.equal((await post(c, '/api/auth/refresh')).status, 200);
    c.jar.set(name, spent);
    assert.equal((await post(c, '/api/auth/otp/resume')).status, 401);
  });
});

describe('two requests at the same moment', () => {
  test('one passcode opens one session', async () => {
    const c = client();
    const first = await post(c, '/api/auth/login', { email: ADMIN.email, password: ADMIN.password });
    const all = await Promise.all(Array.from({ length: 6 }, () => post(client(), '/api/auth/otp', { otpToken: first.body.otpToken, code: first.body.devCode })));
    assert.equal(all.filter((r) => r.status === 200).length, 1, all.map((r) => r.status).join());
  });

  test('wrong guesses sent together are all counted', async () => {
    const c = client();
    const first = await post(c, '/api/auth/login', { email: PEOPLE.guess.email, password: PEOPLE.guess.password });
    await Promise.all(Array.from({ length: 20 }, () => post(client(), '/api/auth/otp', { otpToken: first.body.otpToken, code: '0000000' })));
    const late = await post(c, '/api/auth/otp', { otpToken: first.body.otpToken, code: first.body.devCode });
    assert.equal(late.status, 401, 'the guesses used up every attempt');
  });

  const replay = (cookie, csrf, headers = {}) => client().send('/api/auth/refresh', {
    method: 'POST', headers: { cookie: `gcloud.rt=${cookie}; gcloud.csrf=${csrf}`, 'x-csrf-token': csrf, ...headers },
  });

  test('a reload that loses the answer, again and again, does not sign anybody out', async () => {
    const c = await signedIn();
    const spent = c.jar.get('gcloud.rt');
    const csrf = c.jar.get('gcloud.csrf');
    for (let i = 0; i < 4; i += 1) assert.equal((await replay(spent, csrf)).status, 200, `reload ${i}`);
    const family = (await row('sessions').find({ userId: 'user_admin' }).sort({ createdAt: -1 }).limit(1).toArray())[0].familyId;
    assert.equal(await row('sessions').countDocuments({ familyId: family, rotatedAt: null, revokedAt: null }), 1, 'and leaves one live token, not four');
  });

  test('a copied token used by another browser still ends the session', async () => {
    const c = await signedIn();
    const spent = c.jar.get('gcloud.rt');
    const csrf = c.jar.get('gcloud.csrf');
    assert.equal((await c.send('/api/auth/refresh', { method: 'POST' })).status, 200);
    assert.equal((await replay(spent, csrf, { 'user-agent': 'somebody-else/1.0' })).status, 401);
    assert.equal((await c.send('/api/auth/refresh', { method: 'POST' })).status, 401, 'for the thief and the owner alike');
  });

  test('two tabs renewing at once: one is renewed, and neither is signed out', async () => {
    const c = await signedIn();
    const [name, cookie] = refreshCookie(c);
    const csrf = c.jar.get('gcloud.csrf');
    const tab = (t) => t.send('/api/auth/refresh', {
      method: 'POST', headers: { cookie: `${name}=${cookie}; gcloud.csrf=${csrf}`, 'x-csrf-token': csrf },
    });
    const tabs = [client(), client(), client(), client()];
    const all = await Promise.all(tabs.map(tab));
    const good = all.filter((r) => r.status === 200);
    // One that arrives a moment after the exchange is answered too, and takes its place.
    assert.ok(good.length >= 1 && all.every((r) => [200, 409].includes(r.status)), all.map((r) => r.status).join());
    // The one renewed can go on renewing: the others asking did not end it.
    const winner = tabs[all.indexOf(good.at(-1))];
    const again = await winner.send('/api/auth/refresh', { method: 'POST', headers: { 'x-csrf-token': winner.jar.get('gcloud.csrf') } });
    assert.equal(again.status, 200, JSON.stringify(again.body));
  });
});

describe('signing out', () => {
  test('ends the session even when the access token has run out', async () => {
    const c = await signedIn(PEOPLE.resume);
    const kept = refreshCookie(c);
    c.token = null;
    const res = await post(c, '/api/auth/logout');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(refreshCookie(c), undefined, 'the cookie is taken away');
    c.jar.set(...kept);
    assert.equal((await post(c, '/api/auth/refresh')).status, 401, 'and it is worth nothing');
  });

  test('still needs the token another site cannot read', async () => {
    const c = await signedIn(PEOPLE.resume);
    const res = await c.send('/api/auth/logout', { method: 'POST', headers: { 'x-csrf-token': 'guess' } });
    assert.equal(res.status, 403);
    assert.equal((await post(c, '/api/auth/refresh')).status, 200);
  });

  test('a request that only lacks a fresh access token says so, and a wrong password does not', async () => {
    const c = await signedIn(PEOPLE.resume);
    const wrong = await post(c, '/api/auth/step-up', { password: 'not-it' });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.tokenExpired, undefined);
    c.token = 'expired.or.garbage';
    const stale = await post(c, '/api/auth/step-up', { password: PEOPLE.resume.password });
    assert.equal(stale.status, 401);
    assert.equal(stale.body.tokenExpired, true);
  });
});

describe('links to files', () => {
  const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
  const sign = (p) => createHmac('sha256', FILE_KEY).update(p).digest('base64url');

  test('a token that is not an object is refused, not an error', async () => {
    for (const v of ['null', '1', '"x"', '[]', 'true']) {
      const unsigned = await client().send(`/api/files/${b64(v)}.x`);
      assert.ok(unsigned.status >= 400 && unsigned.status < 500, `${v}: ${unsigned.status}`);
      const signed = await client().send(`/api/files/${b64(v)}.${sign(b64(v))}`);
      assert.ok(signed.status >= 400 && signed.status < 500, `signed ${v}: ${signed.status}`);
    }
  });
});
