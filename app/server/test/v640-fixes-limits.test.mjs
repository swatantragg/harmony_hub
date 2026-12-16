// The throttles in front of passwords, with real thresholds. Its own file and
// server: using a limiter up is the point of every case here.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN, client, start, stop } from './harness.mjs';

const MAX = 6;
const FAILURES = 4;
const post = (c, path, body = {}) => c.send(path, { method: 'POST', body });
const MEMBER = { email: 'limit-person@example.test', password: 'Quiet-Lantern-Verse-7742!' };
let admin;
let member;

before(async () => {
  await start({
    env: {
      RATE_LIMIT_AUTH_MAX: String(MAX), RATE_LIMIT_AUTH_IP_MAX: '1000', RATE_LIMIT_AUTH_WINDOW_SEC: '900',
      RATE_LIMIT_MAX: '100000', LOGIN_MAX_FAILURES: String(FAILURES), LOGIN_LOCKOUT_SEC: '900', RESET_MAX_PER_HOUR: '2', OTP_RESEND_COOLDOWN_SEC: '45',
    },
  });
  admin = client();
  assert.equal((await admin.signIn()).status, 200);
  const first = `First-${MEMBER.password}`;
  assert.equal((await post(admin, '/api/admin/users', { name: 'Limit Person', email: MEMBER.email, role: 'User', password: first })).status, 201);
  member = client();
  assert.equal((await member.signIn({ email: MEMBER.email, password: first })).status, 200);
  const set = await post(member, '/api/auth/password', { currentPassword: first, newPassword: MEMBER.password });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  member.token = set.body.accessToken;
});
after(async () => { await stop(); });

describe('signing in again straight after a passcode was sent', () => {
  test('takes the code already in the inbox', async () => {
    const login = { email: MEMBER.email, password: MEMBER.password };
    await post(admin, '/api/admin/users', { name: 'Twice Over', email: 'twice-over@example.test', role: 'User', password: MEMBER.password });
    login.email = 'twice-over@example.test';
    const first = await post(client(), '/api/auth/login', login);
    assert.equal(first.status, 202, JSON.stringify(first.body));
    const again = await post(client(), '/api/auth/login', login);
    assert.equal(again.status, 202, JSON.stringify(again.body));
    assert.ok(again.body.otpToken, 'and gives somewhere to type it');
    assert.equal(again.body.devCode, undefined, 'no second code was made');
    const done = await post(client(), '/api/auth/otp', { otpToken: again.body.otpToken, code: first.body.devCode });
    assert.equal(done.status, 200, JSON.stringify(done.body));
  });
});

describe('one person’s budget is their own', () => {
  test('strangers failing on the password screens do not shut everybody out of them', async () => {
    for (let i = 0; i < MAX + 4; i += 1) await post(client(), '/api/auth/step-up', { password: 'x' });
    for (let i = 0; i < MAX + 4; i += 1) await post(client(), '/api/auth/password', { currentPassword: 'x', newPassword: 'y' });
    const res = await post(admin, '/api/auth/step-up', { password: ADMIN.password });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  });

  test('spaces and capitals in an address do not buy more guesses or more reset emails', async () => {
    const seen = [];
    for (let i = 0; i < MAX + 3; i += 1) {
      const email = `${' '.repeat(i)}${i % 2 ? 'Nobody' : 'nobody'}@example.test${' '.repeat(i)}`;
      seen.push((await post(client(), '/api/auth/login', { email, password: 'x' })).status);
    }
    assert.ok(seen.includes(429), seen.join());
    const asked = [];
    for (let i = 0; i < 4; i += 1) asked.push((await post(client(), '/api/auth/forgot', { email: `${' '.repeat(i)}someone@example.test` })).status);
    assert.deepEqual(asked, [202, 202, 429, 429]);
  });
});

describe('guessing a password with somebody’s open session', () => {
  test('is cut off in the password box of a deletion, and the right password is refused until it unlocks', async () => {
    // The box asks on its own route, behind no sign-in limiter.
    const seen = [];
    for (let i = 0; i < FAILURES + 2; i += 1) {
      const res = await admin.send('/api/admin/users/nobody-by-this-id', { method: 'DELETE', body: { confirmPassword: `guess ${i}` } });
      seen.push(res.status);
    }
    assert.deepEqual(seen.slice(0, FAILURES), Array(FAILURES).fill(401), seen.join());
    assert.ok(seen.slice(FAILURES).every((s) => s === 429), seen.join());
    const right = await admin.send('/api/admin/users/nobody-by-this-id', { method: 'DELETE', body: { confirmPassword: ADMIN.password } });
    assert.equal(right.status, 429);
    assert.equal((await admin.send('/api/me')).status, 200, 'the session itself goes on working');
  });

  test('and on the password screens', async () => {
    const seen = [];
    for (let i = 0; i < FAILURES; i += 1) seen.push((await post(member, '/api/auth/step-up', { password: `guess ${i}` })).status);
    assert.deepEqual(seen, Array(FAILURES).fill(401));
    assert.equal((await post(member, '/api/auth/step-up', { password: MEMBER.password })).status, 429);
    const change = await post(member, '/api/auth/password', { currentPassword: MEMBER.password, newPassword: 'Copper-Willow-Tide-5518!' });
    assert.equal(change.status, 429, JSON.stringify(change.body));
  });
});
