import express from 'express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { assetContext, db } from '../db.js';
import { verifyFileToken } from '../services/signing.js';
import { contentDisposition, dispositionFor, safeContentType } from '../services/storage.js';
import {
  downloadResponse, driveErrorCode, isNotFound, thumbnailResponse,
} from '../storage/drive.js';
import { getJob } from '../services/clips.js';
import { problem } from '../middleware/auth.js';
import { record } from '../services/audit.js';
import { hasExpired } from '../util/shares.js';

export const filesRouter = express.Router();

const SKIP = new Set([
  'content-encoding', 'transfer-encoding', 'connection', 'keep-alive',
  'content-disposition', 'content-type', 'content-security-policy',
  'access-control-allow-origin', 'access-control-expose-headers',
  'alt-svc', 'set-cookie', 'x-frame-options', 'server', 'x-guploader-uploadid',
]);

function stillAuthorised(grant) {
  if (grant.userId) {
    const user = db.users.find((u) => u._id === grant.userId);
    if (!user || user.status !== 'active') {
      return { ok: false, status: 403, detail: 'The account this link was created for is no longer active.' };
    }
    if (grant.tokenVersion != null && Number(grant.tokenVersion) !== Number(user.tokenVersion ?? 0)) {
      return { ok: false, status: 403, detail: 'This link was created before the account’s sessions were reset. Open the file again for a fresh one.' };
    }
  }
  if (grant.shareId) {
    const share = db.shares.find((s) => s._id === grant.shareId);
    if (!share) return { ok: false, status: 410, detail: 'The share this link belongs to no longer exists.' };
    if (share.revokedAt) return { ok: false, status: 410, detail: 'This link has been revoked by its owner.' };
    if (hasExpired(share)) {
      return { ok: false, status: 410, detail: 'The share this link belongs to has expired.' };
    }
  }
  if (grant.assetId) {
    const ctx = assetContext(grant.assetId);
    if (!ctx) return { ok: false, status: 410, detail: 'This file is no longer in the catalogue.' };
    if (ctx.asset.deletedAt) return { ok: false, status: 410, detail: 'This file has been deleted.' };
    if (ctx.asset.drive?.fileId && ctx.asset.drive.fileId !== grant.fileId) {
      return { ok: false, status: 410, detail: 'This file has been replaced. Open it again for a current link.' };
    }
  }
  return { ok: true };
}


function harden(res) {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('content-security-policy', "sandbox; default-src 'none'; frame-ancestors 'none'");
  res.setHeader('cross-origin-resource-policy', 'same-origin');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('cache-control', 'private, max-age=0, no-store');
}
function verify(req, res) {
  const grant = verifyFileToken(req.params.token);
  if (!grant.ok) {
    const expired = grant.reason === 'expired';
    harden(res);
    problem(
      res,
      expired ? 410 : 403,
      expired ? 'Gone' : 'Forbidden',
      expired
        ? 'This link has expired. Links are deliberately short-lived — reopen the file in GCloud for a fresh one.'
        : 'This link is not valid.',
    );
    return null;
  }
  const live = stillAuthorised(grant);
  if (!live.ok) {
    harden(res);

    record(
      { ip: req.ip, socketIp: req.socketIp, get: (h) => req.get(h), user: null },
      {
        action: 'FILE_TICKET_REJECTED', entity: 'asset', entityId: grant.assetId ?? 'unknown',
        label: `Rejected a file link: ${live.detail}`,
        meta: { purpose: grant.purpose, shareId: grant.shareId ?? null, ticketId: grant.ticketId },
      },
    );
    problem(res, live.status, live.status === 410 ? 'Gone' : 'Forbidden', live.detail);
    return null;
  }
  return grant;
}
// ── Preview pictures ────────────────────────────────────────────────────────
// Drive's thumbnails, kept a while in memory: opening the same picture again,
// or the next person opening it, does not go back to Drive. Bounded by bytes,
// oldest out first.
const THUMB_CACHE_BYTES = 32 * 1024 * 1024;
const THUMB_TTL_MS = 30 * 60 * 1000;
const thumbs = new Map();
let thumbBytes = 0;

function rememberThumb(key, entry) {
  if (entry.body.length > 4 * 1024 * 1024) return;
  if (thumbs.has(key)) thumbBytes -= thumbs.get(key).body.length;
  thumbs.delete(key);
  thumbs.set(key, entry);
  thumbBytes += entry.body.length;
  for (const [k, v] of thumbs) {
    if (thumbBytes <= THUMB_CACHE_BYTES) break;
    thumbs.delete(k);
    thumbBytes -= v.body.length;
  }
}

function cachedThumb(key) {
  const hit = thumbs.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > THUMB_TTL_MS) {
    thumbs.delete(key);
    thumbBytes -= hit.body.length;
    return null;
  }
  return hit;
}

/** The thumbnail, when Drive has one. False sends the caller on to the original. */
async function serveThumb(req, res, grant) {
  const key = `${grant.fileId}|${grant.thumb}`;
  let hit = cachedThumb(key);
  if (!hit) {
    const upstream = await thumbnailResponse(grant.fileId, grant.thumb, { signal: AbortSignal.timeout(15_000) })
      .catch(() => null);
    if (!upstream) return false;
    const body = Buffer.from(await upstream.arrayBuffer().catch(() => new ArrayBuffer(0)));
    if (!body.length) return false;
    hit = { body, type: upstream.headers.get('content-type') || 'image/jpeg', at: Date.now() };
    rememberThumb(key, hit);
  }
  harden(res);
  // The link itself expires with the preview; within that, the browser may
  // keep the picture rather than ask again every time the file is opened.
  res.setHeader('cache-control', 'private, max-age=600');
  res.setHeader('content-type', safeContentType(hit.type));
  res.setHeader('content-disposition', contentDisposition(grant.filename, { inline: true }));
  res.setHeader('content-length', String(hit.body.length));
  res.status(200).end(req.method === 'HEAD' ? undefined : hit.body);
  return true;
}

// ── Cut chapters ────────────────────────────────────────────────────────────

function serveClip(_req, res, grant) {
  const job = getJob(grant.clipId);
  harden(res);
  if (!job || job.assetId !== grant.assetId || job.status !== 'ready' || !job.file) {
    return problem(res, 410, 'Gone', 'This chapter download has expired. Ask for it again from the file.');
  }
  res.setHeader('content-type', job.contentType);
  res.setHeader('content-disposition', contentDisposition(job.filename, { inline: false }));
  res.sendFile(job.file, { acceptRanges: true, cacheControl: false, lastModified: false, dotfiles: 'allow' }, (err) => {
    if (err && !res.headersSent) problem(res, 410, 'Gone', 'This chapter download has expired. Ask for it again from the file.');
  });
  return undefined;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

filesRouter.get('/:token', async (req, res) => {
  const grant = verify(req, res);
  if (!grant) return;

  if (grant.purpose === 'clip') return serveClip(req, res, grant);
  // The cutter's own read of the source, from this machine only. A copy of the
  // link carried anywhere else is no download link.
  if (grant.purpose === 'clip-source' && !LOOPBACK.has(req.socket?.remoteAddress ?? '')) {
    harden(res);
    return problem(res, 403, 'Forbidden', 'This link is not valid.');
  }
  if (grant.thumb && !req.headers.range && await serveThumb(req, res, grant)) return;

  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  let upstream;
  try {
    upstream = await downloadResponse(grant.fileId, {

      range: grant.exportMime ? undefined : req.headers.range,
      exportMimeType: grant.exportMime || undefined,
      signal: controller.signal,
    });
  } catch (err) {
    harden(res);
    if (isNotFound(err)) {
      return problem(res, 410, 'Gone', 'Google Drive no longer has this file. GCloud will flag it as missing on the next check.');
    }
    return problem(res, 502, 'Bad Gateway', `Google Drive refused the read: ${driveErrorCode(err)}`);
  }
  res.status(upstream.status === 206 ? 206 : 200);
  for (const [name, value] of upstream.headers) {
    if (!SKIP.has(name.toLowerCase())) res.setHeader(name, value);
  }

  const upstreamType = grant.exportMime || upstream.headers.get('content-type');
  const decision = dispositionFor(upstreamType, { requested: grant.inline });
  harden(res);
  res.setHeader('content-type', safeContentType(decision.type));
  res.setHeader('content-disposition', contentDisposition(grant.filename, { inline: decision.inline }));
  res.setHeader('accept-ranges', 'bytes');
  if (!upstream.body) return res.end();
  try {
    await pipeline(Readable.fromWeb(upstream.body), res);
  } catch (err) {

    if (!res.headersSent) res.status(502);
    if (!res.writableEnded) res.end();
    if (err?.name !== 'AbortError' && err?.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
      console.error('[files] stream failed:', err.message);
    }
  }
});
filesRouter.head('/:token', async (req, res) => {
  const grant = verify(req, res);
  if (!grant) return;
  if (grant.purpose === 'clip') return serveClip(req, res, grant);
  if (grant.purpose === 'clip-source' && !LOOPBACK.has(req.socket?.remoteAddress ?? '')) {
    harden(res);
    return problem(res, 403, 'Forbidden', 'This link is not valid.');
  }
  try {
    const upstream = await downloadResponse(grant.fileId, { range: 'bytes=0-0' });
    const total = Number(String(upstream.headers.get('content-range') || '').split('/')[1] || 0);
    upstream.body?.cancel?.();
    const decision = dispositionFor(upstream.headers.get('content-type'), { requested: grant.inline });
    harden(res);
    res.setHeader('accept-ranges', 'bytes');
    if (total) res.setHeader('content-length', String(total));
    res.setHeader('content-type', safeContentType(decision.type));
    res.setHeader('content-disposition', contentDisposition(grant.filename, { inline: decision.inline }));
    return res.status(200).end();
  } catch {
    harden(res);
    return res.status(502).end();
  }
});