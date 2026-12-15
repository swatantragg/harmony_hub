// Boots the real server against a scratch database and drives it over HTTP.
//
// Deliberately not an in-process app import with mocked middleware. Every
// finding these tests exist to catch was a *wiring* bug — a limiter mounted
// before the thing that populates its key, a CSRF guard on a route that cannot
// have a token yet, a notification filter applied in one handler and not the
// next. Mounting the app by hand reproduces the wiring you meant, not the
// wiring you shipped. So: real process, real middleware order, real fetch.

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(HERE, '../src/index.js');

const TEST_MONGO = process.env.TEST_MONGODB_URI
  || 'mongodb://gcloud:gcloud@127.0.0.1:27017/?authSource=admin';

export const ADMIN = {
  email: 'harness-admin@example.test',
  password: 'harness-Admin-Passw0rd!',
  name: 'Harness Admin',
};

// Exported so a test that needs to mint a token the server will accept can use
// the real key instead of repeating a literal — which is how the old hardcoded
// secret ended up in two files, and how a scanner found it in both.
export const SIGNING_KEY = randomBytes(32).toString('hex');
export const FILE_KEY = randomBytes(32).toString('hex');

let child = null;
let base = null;
let currentDb = null;

// A test server must never reach a real Google Drive. It used to: config.js
// read app/.env, which holds the live credentials, so every POST /api/folders a
// test made created a real folder in the real Drive — the "Harness folder
// 1790573744235" and "Harness tags one …" litter — and the live app's Drive sync
// then adopted each one into the library. Nothing here cleans Drive up, and the
// scratch database dropped after a run takes no Drive folder with it.
//
// So the harness shuts every door: app/.env is not read at all, and each
// credential the parent shell might export is blanked. `blankIsUnset` in
// config.js turns '' into "not configured", and dotenv never overrides a key
// that is already present.
const NO_DRIVE = {
  GCLOUD_SKIP_DOTENV: '1',
  GOOGLE_CLIENT_ID: '',
  GOOGLE_CLIENT_SECRET: '',
  GOOGLE_REFRESH_TOKEN: '',
  GOOGLE_SERVICE_ACCOUNT_EMAIL: '',
  GOOGLE_PRIVATE_KEY: '',
  GOOGLE_SERVICE_ACCOUNT_KEY_FILE: '',
  GOOGLE_IMPERSONATE_SUBJECT: '',
  GOOGLE_SIGNIN_CLIENT_ID: '',
  GOOGLE_SIGNIN_CLIENT_SECRET: '',
  DRIVE_ID: '',
  DRIVE_ROOT_FOLDER_ID: '',
  DRIVE_WHOLE_DRIVE: 'false',
  ALERT_WEBHOOK_URL: '',
  KEEPALIVE_ENABLED: 'false',
};

/**
 * Writes rows straight into the scratch database before the server boots, so
 * it loads them the way it loads a real library.
 *
 * This is how a test gets folders and files to work on. Creating them through
 * the API needs Drive, and Drive is exactly what the harness must not touch.
 * `seed` maps a collection name to its rows; each row needs the id field that
 * collection is keyed on (`_id`, or `assetId` for `unfiled`).
 */
async function seedScratchDb(dbName, seed) {
  const entries = Object.entries(seed ?? {}).filter(([, rows]) => rows?.length);
  if (!entries.length) return;
  const { default: mongoose } = await import('mongoose');
  const conn = await mongoose.createConnection(TEST_MONGO, {
    dbName,
    serverSelectionTimeoutMS: 4000,
  }).asPromise();
  try {
    for (const [name, rows] of entries) {
      await conn.collection(name).insertMany(rows.map((row, i) => ({
        ...row,
        _id: String(row._id ?? row.assetId),
        _seq: i,
      })));
    }
  } finally {
    await conn.close();
  }
}

export async function start({
  env = {}, seed = null, port = 8300 + Math.floor(Math.random() * 400), dbName = `gcloudtest_${Date.now()}_${Math.floor(Math.random() * 1e5)}`,
} = {}) {
  await seedScratchDb(dbName, seed);

  child = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env,
      ...NO_DRIVE,
      NODE_ENV: 'development',
      PORT: String(port),
      PUBLIC_ORIGIN: `http://localhost:${port}`,
      APP_ORIGIN: `http://localhost:${port}`,
      CORS_ORIGINS: `http://localhost:${port}`,
      MONGODB_URI: TEST_MONGO,
      MONGODB_DB: dbName,
      // Minted per run rather than written down. A literal here is a
      // high-entropy string in a tracked file, which is indistinguishable from
      // a real leaked key to every scanner that looks — and it made the
      // credential-scanning job fail on every push. Generating them also means
      // no two runs share signing material.
      JWT_SECRET: SIGNING_KEY,
      FILE_TOKEN_SECRET: FILE_KEY,
      ADMIN_EMAIL: ADMIN.email,
      ADMIN_NAME: ADMIN.name,
      ADMIN_PASSWORD: ADMIN.password,
      SEED_PASSWORD: 'harness-Seed-Passw0rd!',
      MIN_PASSWORD_LENGTH: '8',
      SEED_ON_BOOT: 'false',
      RECONCILE_ENABLED: 'false',
      // The Drive mirror runs on a timer and behind library reads. Drive is
      // unreachable here so every pass is a no-op, but a background timer doing
      // nothing useful during a test run is a flake waiting to happen.
      DRIVE_SYNC_ENABLED: 'false',
      PASSWORD_BREACH_CHECK: 'false',
      RATE_LIMIT_STORE: 'memory',
      // A suite deliberately fails sign-ins dozens of times. With production
      // thresholds it locks the account out halfway through and every later
      // case fails for the wrong reason. The limiters and the lockout get their
      // own file, which starts a server with real thresholds and tests them
      // directly — see limits.test.mjs.
      RATE_LIMIT_AUTH_MAX: '100000',
      RATE_LIMIT_AUTH_IP_MAX: '100000',
      RATE_LIMIT_MAX: '100000',
      LOGIN_MAX_FAILURES: '100000',
      RESET_MAX_PER_HOUR: '100000',
      OTP_RESEND_COOLDOWN_SEC: '0',
      OTP_ENABLED: 'true',
      // No Brevo key: the code comes back in the response body, which is the
      // documented development behaviour and the only way to test the flow
      // without a mail account.
      BREVO_API_KEY: '',
      LOG_LEVEL: 'error',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  base = `http://127.0.0.1:${port}`;
  const dbNameUsed = dbName;

  const ready = new Promise((resolve, reject) => {
    let out = '';
    const onData = (chunk) => {
      out += chunk.toString();
      if (/G C L O U D/.test(out)) resolve();
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    // SHOW_SERVER=1 prints what the server logs: the stack behind a 500.
    if (process.env.SHOW_SERVER) child.stderr.pipe(process.stderr);
    child.once('exit', (code) => reject(new Error(`server exited early (${code})\n${out.slice(-4000)}`)));
    // Unref'd: a pending timer keeps the test process alive, and this one used
    // to hold every file open for the full minute after its tests had finished.
    setTimeout(() => reject(new Error(`server did not start in time\n${out.slice(-4000)}`)), 60_000).unref();
  });

  await ready;
  currentDb = dbNameUsed;

  // Tripwire. /healthz only reports ok when Google Drive is configured and
  // answering, which a harness server must never be. Better to stop the whole
  // run here than to find out from the Drive web UI again.
  const health = await fetch(`${base}/healthz`).then((r) => r.json()).catch(() => null);
  if (health?.ok) {
    await stop();
    throw new Error('The test server reached a real Google Drive. Refusing to run — tests would write into it.');
  }

  return { base, dbName: dbNameUsed };
}

/**
 * Drop the scratch database this run created.
 *
 * Every `start()` makes a fresh `gcloudtest_*` database and nothing used to
 * remove it, so a machine that had run the suite a few times was carrying
 * dozens of dead databases — each one files MongoDB has to keep open. That is
 * how a suite that passes one file at a time starts failing at the eighth,
 * with a connection the server cannot explain.
 *
 * Best effort: a failure here is not a test failure, and must not mask one.
 */
async function dropScratchDb(dbName) {
  if (!dbName) return;
  try {
    const { default: mongoose } = await import('mongoose');
    const conn = await mongoose.createConnection(TEST_MONGO, {
      dbName,
      serverSelectionTimeoutMS: 4000,
    }).asPromise();
    await conn.dropDatabase();
    await conn.close();
  } catch {
    // The database outlives the run rather than the run failing over cleanup.
  }
}

async function stopServer() {
  if (!child) return;
  child.kill('SIGTERM');
  await Promise.race([once(child, 'exit'), new Promise((r) => { setTimeout(r, 5000); })]);
  child.kill('SIGKILL');
  child = null;
}

export async function stop() {
  const dbName = currentDb;
  currentDb = null;
  await stopServer();
  await dropScratchDb(dbName);
}

/** Stops the server and starts another on the same database: what a deploy does. Sign in again afterwards. */
export async function restart(options = {}) {
  const dbName = currentDb;
  await stopServer();
  return start({ ...options, dbName });
}

// ── A tiny client that keeps cookies, like a browser does ────────────────────

export function client() {
  const jar = new Map();
  let accessToken = null;

  const cookieHeader = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');

  const absorb = (res) => {
    for (const raw of res.headers.getSetCookie?.() ?? []) {
      const [pair] = raw.split(';');
      const eq = pair.indexOf('=');
      if (eq < 1) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (value === '' || /Max-Age=0/i.test(raw)) jar.delete(name);
      else jar.set(name, value);
    }
  };

  async function send(pathname, { method = 'GET', body, headers = {}, token = accessToken } = {}) {
    const res = await fetch(`${base}${pathname}`, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(jar.has('gcloud.csrf') ? { 'x-csrf-token': jar.get('gcloud.csrf') } : {}),
        ...(jar.size ? { cookie: cookieHeader() } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'manual',
    });
    absorb(res);
    const text = await res.text();
    let payload = null;
    try { payload = text ? JSON.parse(text) : null; } catch { payload = text; }
    return { status: res.status, body: payload, headers: res.headers };
  }

  return {
    send,
    jar,
    get token() { return accessToken; },
    set token(t) { accessToken = t; },
    /** Password, then today's passcode — the whole front door in one call. */
    async signIn({ email = ADMIN.email, password = ADMIN.password } = {}) {
      await send('/api/auth/providers');
      const first = await send('/api/auth/login', { method: 'POST', body: { email, password } });
      if (first.status !== 202) return first;

      const second = await send('/api/auth/otp', {
        method: 'POST',
        body: { otpToken: first.body.otpToken, code: first.body.devCode },
      });
      if (second.status === 200) accessToken = second.body.accessToken;
      return second;
    },
  };
}
