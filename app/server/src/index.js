import './util/async-routes.js';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import cron from 'node-cron';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';

import {
  ALLOW_DESTRUCTIVE_DEMO, APP_ORIGIN, AUDIT_RETENTION_DAYS, CORS_ORIGINS, DRIVE_ID, ENV,
  FOUNDING_ADMIN, GOOGLE, GOOGLE_CONFIGURED, MAIL_CONFIGURED, NODE_ENV, ORIGIN, OTP, PORT,
  RATE_LIMIT_STORE, RECONCILE_CRON, RECONCILE_ENABLED, RESET_MAX_PER_HOUR,
  ROOT as SERVER_ROOT, ROOTS, SEED_ON_BOOT, SEED_PASSWORD, SHARE_PASSCODE, TRUST_PROXY, env,
} from './config.js';
import { connect, connectionInfo, disconnect } from './db/mongo.js';
import { ensureIndexes } from './db/models.js';
import { db, flushNow, isEmpty, load, readMeta, writeMeta } from './db.js';
import { seed } from './seed.js';
import { ensureAccounts } from './services/accounts.js';
import * as storage from './services/storage.js';
import { runReconciliation } from './services/reconcile.js';
import { freshen, primeSyncState, setAfterSync, setHistoryRecorder, startAutoSync, syncState } from './services/sync.js';
import { scanPending as scanTimelines } from './services/timeline-scan.js';
import { recordRun } from './services/sync-history.js';

import {
  authenticate, clientAddress, identifyForRateLimit, problem, requires,
} from './middleware/auth.js';
import { requireCsrf, seedCsrf } from './middleware/csrf.js';
import { notify, record, sweepAudit } from './services/audit.js';
import { RETIRED_TIDY_MARK, describeTidy, tidyTags } from './services/tag-tidy.js';
import { sweep as sweepSessions } from './services/sessions.js';
import { MongoRateLimitStore, sweep as sweepRateLimits } from './services/ratelimit-store.js';
import { sweep as sweepOtp } from './services/otp.js';
import * as mailer from './services/mailer.js';
import * as keepalive from './services/keepalive.js';

import { authRouter, meRouter } from './routes/auth.js';
import { assetsRouter } from './routes/assets.js';
import { searchRouter } from './routes/search.js';
import { artistsRouter, songsRouter, tagsRouter, typesRouter } from './routes/catalogue.js';
import { directoryRouter } from './routes/directory.js';
import { foldersRouter } from './routes/folders.js';
import { reviewRouter } from './routes/review.js';
import { sharesRouter, publicShareRouter } from './routes/shares.js';
import { adminRouter, notificationsRouter } from './routes/admin.js';
import { dashboardRouter } from './routes/dashboard.js';
import { dedupeRouter } from './routes/dedupe.js';
import { filesRouter } from './routes/files.js';
import { timelinesRouter, usageRouter } from './routes/timelines.js';
import { clearLeftovers as clearClipLeftovers } from './services/clips.js';

const app = express();

app.set('trust proxy', TRUST_PROXY);
app.disable('x-powered-by');
app.locals.corsOrigins = CORS_ORIGINS;

app.use(clientAddress);

// A fresh nonce per response, so the style-src directive below can name it
// instead of allowing every inline style on the page. `'unsafe-inline'` in
// style-src is not the hole script-src would be, but it is what lets an
// injected attribute restyle the page — a login form repainted over the real
// one is a style-only attack.
app.use((_req, res, next) => {
  res.locals.nonce = crypto.randomBytes(16).toString('base64');
  next();
});

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      // Split deliberately, because the two halves of style-src carry very
      // different risk and only one of them can be tightened here.
      //
      //   styleSrcElem — <style> blocks and stylesheet links. This is the half
      //     an injected <style> would use to repaint the page, so it is nonced:
      //     nothing the server did not stamp can define styles.
      //
      //   styleSrcAttr — style="" attributes. React writes one for every
      //     `style={{…}}` prop, and this application uses them throughout, so
      //     'unsafe-inline' has to stay. Removing it does not harden anything;
      //     it blanks the interface. The exposure is restyling, not execution —
      //     script-src is unaffected and carries no 'unsafe-inline'.
      styleSrc: ["'self'"],
      styleSrcElem: ["'self'", (_req, res) => `'nonce-${res.locals.nonce}'`],
      styleSrcAttr: ["'unsafe-inline'"],
      fontSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'blob:', 'https://lh3.googleusercontent.com'],
      mediaSrc: ["'self'", 'blob:'],
      connectSrc: ["'self'", 'https://www.googleapis.com', 'https://storage.googleapis.com'],
      workerSrc: ["'self'", 'blob:'],
      manifestSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      frameSrc: ["'none'"],
      upgradeInsecureRequests: NODE_ENV === 'production' ? [] : null,
    },
  },
  crossOriginResourcePolicy: { policy: 'same-origin' },
  crossOriginOpenerPolicy: { policy: 'same-origin' },
  referrerPolicy: { policy: 'no-referrer' },
  hsts: { maxAge: 63072000, includeSubDomains: true, preload: true },
}));

app.use((_req, res, next) => {
  res.setHeader(
    'Permissions-Policy',
    'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=(), interest-cohort=()',
  );
  next();
});

app.use(
  cors({
    origin(origin, cb) {
      if (!origin || CORS_ORIGINS.includes(origin)) return cb(null, true);
      return cb(null, false);
    },
    credentials: true,
    maxAge: 600,
  }),
);

// Keys that change what an object *is* are dropped as a body is read. Nothing here
// sends them; { toString: 1 } in place of a name makes every String() of it throw.
const NOT_A_FIELD = new Set(['toString', 'valueOf', 'toJSON', '__proto__', 'constructor', 'prototype']);
app.use(express.json({ limit: '1mb', reviver: (key, value) => (NOT_A_FIELD.has(key) ? undefined : value) }));

const tooMany = (detail) => ({
  type: 'https://gcloud.internal/problems/rate-limited',
  title: 'Too Many Requests',
  status: 429,
  detail,
});

// Counters live in MongoDB, not in this process. A per-process Map is not a
// rate limiter as soon as a second task exists — it is two limiters with the
// full budget each, and the degradation is silent. It also resets on every
// deploy, which is exactly when it should not.
const store = () => (RATE_LIMIT_STORE === 'mongo' ? { store: new MongoRateLimitStore() } : {});

const limiter = (max, detail = 'Slow down — this endpoint is rate limited.') =>
  rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_SEC * 1000,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    // `req.rateKey` is set by identifyForRateLimit, mounted ahead of every
    // limiter. Reading `req.user` here — as this did — runs before any router's
    // `authenticate`, so it is always undefined and every signed-in person
    // silently shares one per-address bucket with everybody else behind the
    // same NAT.
    keyGenerator: (req) => req.rateKey || `ip:${req.ip}`,
    ...store(),
    message: tooMany(detail),
  });

const authLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_AUTH_WINDOW_SEC * 1000,
  max: env.RATE_LIMIT_AUTH_IP_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `ip:${req.ip}`,
  ...store(),
  message: tooMany('Too many failed sign-in attempts from this address. Wait a few minutes and try again.'),
});

/** An address as the handlers read it, so a space or a capital is not a fresh budget. */
const typedAddress = (req) => String(req.body?.email || '').trim().toLowerCase();

const perAccount = (keyGenerator) => rateLimit({
  windowMs: env.RATE_LIMIT_AUTH_WINDOW_SEC * 1000,
  max: env.RATE_LIMIT_AUTH_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator,
  ...store(),
  message: tooMany('Too many attempts against this account. Wait a few minutes and try again.'),
});

const accountLimiter = perAccount((req) => `account:${typedAddress(req) || `ip:${req.ip}`}`);

// The password screens behind a sign-in. Keyed by who is signed in — read from
// the token by identifyForRateLimit, because `req.user` is not set this early.
// One counter that everybody fell into was one that any stranger could use up.
const ownPasswordLimiter = perAccount((req) => `password:${req.rateUser?.sub ?? `ip:${req.ip}`}`);

// A passcode-protected link had nothing but the global 600/min ceiling in front
// of it. Two counters now: one per address, and one per link — because the
// second is what a distributed guess runs into.
const sharePasscodeIpLimiter = rateLimit({
  windowMs: SHARE_PASSCODE.windowSec * 1000,
  max: SHARE_PASSCODE.maxAttempts,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `share:${req.params.token ?? 'none'}:${req.ip}`,
  ...store(),
  message: tooMany('Too many passcode attempts on this link from this address. Wait a few minutes.'),
});

const shareTokenLimiter = rateLimit({
  windowMs: SHARE_PASSCODE.windowSec * 1000,
  max: SHARE_PASSCODE.maxAttempts * 4,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `sharetoken:${req.params.token ?? 'none'}`,
  ...store(),
  message: tooMany('Too many passcode attempts on this link. Wait a few minutes.'),
});

// Self-service reset is a mail-sending endpoint keyed by an address somebody
// else owns, so it is a spam cannon unless it is metered hard.
const resetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: RESET_MAX_PER_HOUR,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `reset:${typedAddress(req) || req.ip}`,
  ...store(),
  message: tooMany('Too many reset requests for that address. Try again in an hour.'),
});

const otpLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_AUTH_WINDOW_SEC * 1000,
  max: env.RATE_LIMIT_AUTH_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `otp:${req.ip}`,
  ...store(),
  message: tooMany('Too many passcode attempts from this address. Wait a few minutes and try again.'),
});

app.use('/api/files', limiter(env.RATE_LIMIT_FILES_MAX, 'Too many file requests. Slow down.'), filesRouter);

// Must precede every limiter below: it is what puts a per-account key on the
// request instead of falling back to the address for everybody.
app.use('/api', identifyForRateLimit);
app.use('/api', limiter(env.RATE_LIMIT_MAX));

app.get('/healthz', (_req, res) => {
  const mongo = connectionInfo();
  const drive = storage.driveStatus();
  const live = mongo.readyState === 1;
  const ok = live && GOOGLE_CONFIGURED && drive.ok;
  res.status(live ? 200 : 503).json({
    ok,
    live,
    degraded: live && !ok,
    uptime: Math.round(process.uptime()),
  });
});

app.use('/api/auth/login', authLimiter, accountLimiter);
app.use('/api/auth/password', authLimiter, ownPasswordLimiter);
app.use('/api/auth/step-up', authLimiter, ownPasswordLimiter);
app.use('/api/auth/refresh', authLimiter);
app.use('/api/auth/otp', otpLimiter);
app.use('/api/auth/forgot', resetLimiter);
app.use('/api/auth/reset', otpLimiter);

// Seed the token on any safe request, then require it on exactly the routes
// that are authorised by the refresh *cookie* — the only ambient authority a
// cross-site request could borrow. Sign-in, passcode and reset are deliberately
// not in this list: they carry no ambient authority to abuse, and requiring a
// token on the very first request a browser makes would mean nobody could ever
// get one.
app.use('/api', seedCsrf);
for (const route of ['/api/auth/refresh', '/api/auth/otp/resume', '/api/auth/logout', '/api/auth/logout-all']) {
  app.use(route, requireCsrf);
}

app.use('/api/auth/google', rateLimit({
  windowMs: env.RATE_LIMIT_AUTH_WINDOW_SEC * 1000,
  max: env.RATE_LIMIT_AUTH_IP_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `google:${req.ip}`,
  message: tooMany('Too many sign-in attempts from this address. Wait a few minutes and try again.'),
}));

// Every library screen reads MongoDB. Without this the catalogue only changes
// when somebody uses the app, so a file put straight into Drive stayed invisible
// however many times the page was reloaded. This gives the read path a chance to
// catch up first — briefly, and only when the catalogue has actually gone stale.
// Deliberately not on /api/assets: downloads and previews live there and must
// never wait on Drive. Every screen that *lists* the library is covered.
app.use(
  ['/api/dashboard', '/api/folders', '/api/search', '/api/songs', '/api/artists', '/api/review', '/api/timelines'],
  freshen,
);

app.use('/api/auth', authRouter);
app.use('/api/me', meRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/artists', artistsRouter);
app.use('/api/songs', songsRouter);
app.use('/api/directory', directoryRouter);
app.use('/api/assets/:id/download', limiter(env.RATE_LIMIT_HEAVY_MAX));
app.use('/api/assets/:id/chapters/:chapterId/clip', limiter(env.RATE_LIMIT_HEAVY_MAX));
app.use('/api/assets/:id/purge', limiter(env.RATE_LIMIT_HEAVY_MAX));
app.use('/api/assets/:id/restore', limiter(env.RATE_LIMIT_HEAVY_MAX));
app.use('/api/tags/export.xlsx', limiter(env.RATE_LIMIT_HEAVY_MAX));
app.use('/api/tags/list.xlsx', limiter(env.RATE_LIMIT_HEAVY_MAX));
app.use('/api/assets', assetsRouter);
app.use('/api/review', reviewRouter);
app.use('/api/search', searchRouter);
app.use('/api/tags', tagsRouter);
app.use('/api/asset-types', typesRouter);
app.use('/api/folders', foldersRouter);
app.use('/api/shares', sharesRouter);
app.use('/api/s/:token', sharePasscodeIpLimiter, shareTokenLimiter);
app.use('/api/s', publicShareRouter);
app.use('/api/dedupe', dedupeRouter);
app.use('/api/timelines', timelinesRouter);
app.use('/api/usage', usageRouter);
app.use('/api/admin', adminRouter);
app.use('/api/notifications', notificationsRouter);

if (ALLOW_DESTRUCTIVE_DEMO && NODE_ENV !== 'production') {
  app.post(
    '/api/demo/reset',
    authenticate,
    requires('admin:users'),
    async (req, res, next) => {
      if (req.body?.confirm !== 'RESET THE LIBRARY') {
        return problem(
          res, 428, 'Precondition Required',
          'Type RESET THE LIBRARY to confirm. This permanently deletes every file under the GCloud folder in Drive and empties the catalogue.',
        );
      }
      try {
        console.warn(`[demo] library reset requested by ${req.user.email}`);
        const stats = await seed();
        res.json({ ok: true, seeded: true, stats });
      } catch (err) {
        next(err);
      }
    },
  );
  console.warn('  ⚠  ALLOW_DESTRUCTIVE_DEMO is on: POST /api/demo/reset can wipe the library.');
}

app.use('/api', (_req, res) =>
  res.status(404).type('application/problem+json').json({
    type: 'https://gcloud.internal/problems/not-found',
    title: 'Not Found', status: 404, detail: 'No such endpoint.',
  }),
);

const clientDist = env.CLIENT_DIST || path.resolve(SERVER_ROOT, '../client/dist');
if (fs.existsSync(clientDist)) {
  const IMMUTABLE = /^\/assets\//;
  app.use(
    express.static(clientDist, {
      etag: true,
      lastModified: true,
      dotfiles: 'ignore',
      index: false,
      setHeaders(res, filePath) {
        const rel = `/${path.relative(clientDist, filePath).split(path.sep).join('/')}`;
        if (IMMUTABLE.test(rel)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          return;
        }
        if (rel === '/sw.js') {
          res.setHeader('Cache-Control', 'no-cache');
          res.setHeader('Service-Worker-Allowed', '/');
          return;
        }
        res.setHeader('Cache-Control', 'no-cache');
      },
    }),
  );
  app.get('*', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

app.use((err, req, res, next) => {
  // Part of the answer has gone out already, a download say: all that is left is to break it off.
  if (res.headersSent) {
    console.error(`[error] ${req.method} ${req.originalUrl}, after it had begun to answer`, err);
    return next(err);
  }
  const status = err.status || err.statusCode || 500;
  if (status >= 500) {
    const ref = crypto.randomUUID().slice(0, 8);
    console.error(`[error ${ref}] ${req.method} ${req.originalUrl}`, err);
    return res.status(status).type('application/problem+json').json({
      type: 'https://gcloud.internal/problems/internal',
      title: 'Internal Server Error',
      status,
      detail: `Something went wrong at our end. Quote reference ${ref} if you report this.`,
      reference: ref,
    });
  }
  res.status(status).type('application/problem+json').json({
    type: 'https://gcloud.internal/problems/request-failed',
    title: 'Request Failed',
    status,
    detail: err.message,
  });
});


async function main() {
  await connect();
  await ensureIndexes();
  const loaded = await load();

  const boot = await storage.tryEnsureRoots();
  const folders = boot.report ?? null;
  const space = boot.ok ? await storage.quota().catch(() => null) : null;

  if (!boot.ok) {
    console.error('\n  ⚠  Google Drive is not reachable — starting in a degraded state.\n');
    console.error(`    ${boot.error.message}\n`);
    console.error('  The catalogue, search, sharing records and admin screens all work.');
    console.error('  Sync, downloads and previews will not, until Drive answers again.\n');
    console.error('  Run `npm run drive:check` from app/ for a step-by-step diagnosis,');
    console.error('  or `npm run drive:auth` to mint a fresh refresh token.\n');
  }

  let seeded = false;
  if (isEmpty() && (SEED_ON_BOOT || process.argv.includes('--seed'))) {
    // The seed uploads its sample assets to Drive, so it cannot run while Drive is
    // unreachable. Degraded means serving, not dying: skip the seed and boot empty
    // rather than throwing past the warning printed just above.
    if (boot.ok) {
      await seed();
      seeded = true;
    } else {
      console.error('  Skipping the boot seed — it uploads to Drive, which is unreachable.');
      console.error('  Fix the credential, then restart or POST /api/demo/reset.\n');
    }
  }

  const accountChanges = await ensureAccounts({ log: () => {} });

  let meta = await readMeta();
  // V6.3.1: tags nothing should carry any more — "Imported" and "Adopted" every
  // boot, a retired section's tags once (services/tag-tidy.js).
  const retiredDone = Boolean(meta?.[RETIRED_TIDY_MARK]);
  const tidied = tidyTags({ retired: !retiredDone });
  if (!retiredDone) {
    await writeMeta({ [RETIRED_TIDY_MARK]: new Date().toISOString() });
    meta = await readMeta();
  }
  if (tidied.changed) {
    record({ ip: '127.0.0.1', user: { sub: null, name: 'system', role: 'system' } }, {
      action: 'TAG_TIDY', entity: 'tag', entityId: null,
      label: `Tidied tags at start-up: ${describeTidy(tidied)}`,
      after: tidied,
    });
  }
  const assetCount = db.songs.reduce((n, s) => n + s.assets.length, 0) + db.unfiled.length;

  // Chapters cut before a restart: no job points at them any more.
  void clearClipLeftovers().catch(() => {});
  const server = app.listen(PORT, () => {
    console.log('');
    console.log('  ▁▃▅▂▄  G C L O U D   ·   API');
    console.log('  ─────────────────────────────────────────────');
    console.log(`  API          ${ORIGIN}/api`);
    console.log(`  App          ${APP_ORIGIN}`);
    if (APP_ORIGIN !== ORIGIN) {
      console.log('');
      console.log(`  ⚠  Share links will be built as ${APP_ORIGIN}/#/s/<token>`);
      console.log(`     but this process serves the app on ${ORIGIN}.`);
      console.log('     That is correct only while a separate front end is running there.');
      console.log(`     Otherwise set APP_ORIGIN=${ORIGIN} in app/.env — links made now will not work.`);
    }
    console.log(`  Storage      Google Drive  ·  ${GOOGLE.mode === 'oauth' ? 'OAuth user account' : 'service account'}${DRIVE_ID ? `  ·  Shared Drive ${DRIVE_ID}` : '  ·  My Drive'}`);
    if (space?.account) console.log(`  Account      ${space.account.email}`);
    if (folders?.root) {
      console.log(`  Folder       ${folders.root.name} (${folders.root.id})`);
      if (folders.root.webViewLink) console.log(`               ${folders.root.webViewLink}`);
    } else {
      console.log('  Folder       — unavailable, Google Drive is not answering');
    }
    if (space) {
      console.log(`  Space        ${space.unlimited ? 'unlimited (pooled Shared Drive)' : `${gb(space.usage)} of ${gb(space.limit)} used — ${gb(space.available)} free (${space.percentUsed}%)`}`);
      if (space.usageInTrash > 0) console.log(`               ${gb(space.usageInTrash)} of that is in the trash and still counts`);
    }
    console.log(`  MongoDB      ${connectionInfo().db} @ ${connectionInfo().host}`);
    console.log(`  Passcode     ${OTP.enabled ? `daily, ${OTP.timezone} midnight · ${mailer.configured() ? 'Brevo' : 'NOT DELIVERABLE — set BREVO_API_KEY'}` : 'off'}`);
    console.log(`  Rate limits  ${RATE_LIMIT_STORE === 'mongo' ? 'shared (MongoDB)' : 'per process (memory)'}`);
    console.log(`  Library      ${db.artists.length} artists · ${db.songs.length} songs · ${db.folders.length} folders · ${assetCount} assets`);
    console.log(`  Loaded       ${loaded.total} documents${seeded ? ' (freshly seeded)' : ''}`);
    if (meta?.seededAt) console.log(`  Seeded at    ${meta.seededAt}`);
    for (const line of accountChanges) console.log(`  Accounts     ${line}`);
    if (tidied.changed) console.log(`  Tags         ${describeTidy(tidied)}`);
    console.log('  ─────────────────────────────────────────────');
    if (NODE_ENV !== 'production') {
      console.log(`  Sign in      ${FOUNDING_ADMIN.email}`);
      const pending = db.users.filter((u) => u.mustChangePassword).length;
      if (pending > 0) {
        console.log(`               ${pending} other account${pending === 1 ? '' : 's'} still hold the handover password (${SEED_PASSWORD})`);
        console.log('               and must set their own at first sign-in.');
      }
    }
    console.log('');
  });

  server.headersTimeout = 20_000;
  server.requestTimeout = 120_000;
  server.keepAliveTimeout = 61_000;

  const job = RECONCILE_ENABLED && cron.validate(RECONCILE_CRON)
    ? cron.schedule(RECONCILE_CRON, () => {
      runReconciliation({ ip: '127.0.0.1', get: () => 'scheduler', user: null }, { trigger: 'scheduled', mirror: true })
        .catch((err) => console.error('[reconcile]', err.message));
    })
    : null;
  if (job) console.log(`  Reconciliation scheduled: ${RECONCILE_CRON}`);

  // Every run that changed something, or that somebody asked for, is kept with
  // the files it touched — the history behind "Last synced" in the top bar.
  setHistoryRecorder(recordRun);
  // Edit timelines that arrived with a sync are read right after it; any left
  // from before a restart are read shortly after boot.
  setAfterSync(() => scanTimelines());
  setTimeout(() => { scanTimelines().catch(() => null); }, 30_000).unref();
  primeSyncState().catch(() => null);
  const stopAutoSync = startAutoSync();
  const sync = syncState();
  console.log(sync.enabled
    ? `  Drive sync:      every ${sync.intervalSec}s, and on any library screen older than ${sync.staleAfterSec}s\n`
    : '  Drive sync:      off (DRIVE_SYNC_ENABLED=false)\n');

  const stopDriveWatch = storage.watchDrive({
    onRecover: () => notify({
      audience: 'admin',
      category: 'storage',
      level: 'ok',
      title: 'Google Drive is reachable again',
      body: 'Sync, downloads and previews have resumed.',
      link: '/admin/storage',
    }),
  });

  // Free-tier hosts spin down after a quiet spell. This keeps the idle timer
  // from ever elapsing while the task is up; see services/keepalive.js for why
  // an external pinger is still wanted alongside it.
  const stopKeepAlive = keepalive.start();

  const sweeper = cron.schedule('0 3 * * *', () => {
    Promise.all([sweepAudit(AUDIT_RETENTION_DAYS), sweepSessions(), sweepOtp(), sweepRateLimits()])
      .then(([audit, stale, codes, buckets]) => {
        if (audit || stale || codes || buckets) {
          console.log(`[sweep] ${audit} audit rows, ${stale} spent sessions, ${codes} passcodes, ${buckets} rate buckets removed`);
        }
      })
      .catch((err) => console.error('[sweep]', err.message));
  });

  const shutdown = async (signal) => {
    console.log(`\n${signal} — draining…`);
    job?.stop();
    sweeper.stop();
    stopAutoSync();
    stopDriveWatch();
    stopKeepAlive();
    server.close();
    await flushNow().catch(() => null);
    await disconnect().catch(() => null);
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

function gb(bytes) {
  if (bytes == null) return '—';
  const gib = bytes / 1024 ** 3;
  return gib >= 1 ? `${gib.toFixed(gib >= 10 ? 0 : 1)} GB` : `${(bytes / 1024 ** 2).toFixed(0)} MB`;
}

main().catch((err) => {
  console.error(`\nGCloud failed to start.\n\n  ${err.message}`);
  if (process.env.LOG_LEVEL === 'debug' || process.env.LOG_LEVEL === 'trace') console.error(err.cause ?? err);
  else console.error('  Set LOG_LEVEL=debug for the full error.\n');
  process.exit(1);
});
