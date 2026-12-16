import express from 'express';
import { db, persist, allAssets, assetContext } from '../db.js';
import { authenticate, requires, problem } from '../middleware/auth.js';
import { record } from '../services/audit.js';
import { FINAL_STAGE, NOT_FINAL_STAGE, can } from '../catalogue.js';
import * as storage from '../services/storage.js';
import { scanAsset, scanPending } from '../services/timeline-scan.js';
import { formatTime } from '../services/chapters.js';
import { folderPaths } from '../services/folder-paths.js';
import {
  arrivedAt, assetUsage, attachFolders, chainDeliverables, deliveryBatch, hasSources, isFinalStage, isParsed, isTimelineAsset, linkBrief,
  LOW_MATCH, matchTimeline, outputOf, standings, stemOf, suggestFolders, suggestLinks, timelineRows, timelineSummary, topUsage,
} from '../services/usage.js';

// ── Edit timelines ──────────────────────────────────────────────────────────
// The timelines editors send back, read from Drive (services/timeline-scan.js),
// and what it takes to count them: attaching each to the folders its files are
// in or the links they went out on, settling the files the matcher could not
// place, saying which video came of it, and setting the edit to final.
// services/usage.js has the rules.

export const timelinesRouter = express.Router();
export const usageRouter = express.Router();
timelinesRouter.use(authenticate);
usageRouter.use(authenticate);

const LINKS_MAX = 10;
const FOLDERS_MAX = 25;
const RESOLUTIONS = ['asset', 'external', 'ignore', 'clear'];
const ORDER = ['NEEDS_LINK', 'NEEDS_ATTENTION', 'PENDING', 'UNREADABLE', 'UNSUPPORTED', 'TOO_LARGE', 'EMPTY', 'LINKED', 'SUPERSEDED'];

const gone = (asset) => Boolean(asset?.deletedAt) || ['TRASHED', 'MISSING'].includes(asset?.availability?.status);

/** The timeline behind :id, or a reason there is none. */
function timelineOr404(req, res) {
  const ctx = assetContext(req.params.id);
  if (!ctx || ctx.asset.deletedAt || !isTimelineAsset(ctx.asset)) {
    problem(res, 404, 'Not Found', 'No edit timeline with that id.');
    return null;
  }
  return ctx.asset;
}

/** A file as the timeline screens name it. */
const fileBrief = (asset) => asset && ({
  assetId: asset.assetId, name: asset.displayName, family: asset.family ?? null,
  durationSec: asset.durationSec ?? null, folderId: asset.folderId ?? null,
});

/** The finished video: the file, and whether its own stage is a final one. */
function outputBrief(asset, byId) {
  const video = outputOf(asset, byId);
  if (!video) return null;
  return { ...(fileBrief(byId.get(video.assetId)) ?? { assetId: video.assetId, durationSec: null, folderId: null }), ...video };
}

/**
 * Where this timeline's files probably came from: the links that carried them,
 * the folders they are in, and which of the two to tick. A link somebody made
 * for the job is the better record when it accounts for as much; with no such
 * link, the folders.
 */
function suggestSources(asset, rows, mayLink) {
  const folders = suggestFolders(asset, { rows });
  const links = mayLink ? suggestLinks(asset, { rows }) : { recommended: [], links: [], coveredRefs: 0, totalRefs: folders.totalRefs };
  const byLink = links.recommended.length > 0 && links.coveredRefs >= folders.coveredRefs;
  return {
    totalRefs: folders.totalRefs,
    // The links', as before folders could be chosen.
    coveredRefs: links.coveredRefs,
    recommended: links.recommended,
    links: links.links,
    folders: folders.folders,
    recommendedFolders: folders.recommended,
    coveredByFolders: folders.coveredRefs,
    pick: { shareIds: byLink ? links.recommended : [], folderIds: byLink ? [] : folders.recommended },
  };
}

/** Everything the timeline page shows. */
function detail(asset, req, rows = allAssets()) {
  const t = asset.timeline;
  const linked = hasSources(asset);
  const match = isParsed(asset) && linked ? matchTimeline(asset, { rows, suggest: true }) : null;
  const mayLink = can(req.user.role, 'share:create');
  const suggestions = isParsed(asset) ? suggestSources(asset, rows, mayLink) : null;
  // Not attached yet: what the suggestion would give, so attaching is a decision made seeing the result.
  const picked = suggestions?.pick ?? null;
  const preview = !linked && picked && picked.shareIds.length + picked.folderIds.length
    ? matchTimeline(asset, { ...picked, rows, suggest: true })
    : null;

  const byId = new Map(rows.map((r) => [r.asset.assetId, r.asset]));
  const { of } = standings(rows);
  const deliverableId = t.deliverableId ?? asset.assetId;
  const versions = timelineRows(rows)
    .map((r) => r.asset)
    .filter((a) => isParsed(a) && (a.timeline.deliverableId ?? a.assetId) === deliverableId)
    .map((a) => ({
      ...fileBrief(a), arrivedAt: a.drive?.createdAt ?? a.createdAt ?? null, supersededBy: a.timeline.supersededBy ?? null,
      current: !a.timeline.supersededBy, output: of(a).output, final: of(a).final,
    }))
    .sort((a, b) => Date.parse(b.arrivedAt ?? 0) - Date.parse(a.arrivedAt ?? 0));
  const stem = stemOf(asset.displayName);
  const otherTimelines = timelineRows(rows)
    .map((r) => r.asset)
    .filter((a) => a.assetId !== asset.assetId && isParsed(a))
    .map((a) => ({ ...fileBrief(a), sameName: stemOf(a.displayName) === stem, arrivedAt: a.drive?.createdAt ?? a.createdAt ?? null }))
    .sort((a, b) => Number(b.sameName) - Number(a.sameName) || Date.parse(b.arrivedAt ?? 0) - Date.parse(a.arrivedAt ?? 0))
    .slice(0, 50);
  const batch = deliveryBatch(asset, rows);

  return {
    timeline: timelineSummary(asset, { match, rows, paths: folderPaths(), standing: of(asset) }),
    fps: t.fps ?? null,
    refs: match?.refs ?? null,
    stats: match?.stats ?? null,
    suggestions,
    preview: preview ? { ...picked, refs: preview.refs, stats: preview.stats } : null,
    mayLink,
    lowMatch: LOW_MATCH,
    output: outputBrief(asset, byId),
    deliveryFiles: [...batch].map((id) => byId.get(id)).filter((a) => a && !isTimelineAsset(a)).map(fileBrief),
    versions,
    otherTimelines,
    deliverableManual: Boolean(t.deliverableManual),
  };
}

/** Ids are text. Anything else in their place is the sender's mistake, and never reaches a lookup. */
const isId = (value) => typeof value === 'string' && value.length > 0;

/** The folders a request names, checked. */
function readFolderIds(body) {
  const raw = body?.folderIds ?? [];
  if (!Array.isArray(raw) || !raw.every(isId)) return { problem: 'Send folderIds: [ … ] — the folders this edit’s files are in.' };
  const ids = [...new Set(raw)];
  if (ids.length > FOLDERS_MAX) return { problem: `An edit can be attached to at most ${FOLDERS_MAX} folders. Choose the folder above them instead.` };
  const missing = ids.find((id) => !db.folders.some((f) => f._id === id && !f.deletedAt));
  if (missing) return { problem: 'One of those folders does not exist any more.', status: 404 };
  return { value: ids };
}

/** The links a request names, checked. */
function readShareIds(body) {
  const raw = body?.shareIds;
  if (!Array.isArray(raw) || !raw.every(isId)) return { problem: 'Send shareIds: [ … ] — the links this edit was cut from.' };
  const ids = [...new Set(raw)];
  if (ids.length > LINKS_MAX) return { problem: `An edit can be attached to at most ${LINKS_MAX} links.` };
  const missing = ids.find((id) => !db.shares.some((s) => s._id === id));
  if (missing) return { problem: 'One of those links does not exist any more.', status: 404 };
  return { value: ids };
}

// ── The list ────────────────────────────────────────────────────────────────

timelinesRouter.get('/', requires('asset:read'), (req, res) => {
  // Anything that has arrived since the last read is read in the background.
  scanPending().catch(() => null);
  const rows = allAssets();
  const want = typeof req.query.state === 'string' ? req.query.state.toUpperCase() : null;
  const paths = folderPaths();
  const { of } = standings(rows);
  const all = timelineRows(rows).map(({ asset }) => timelineSummary(asset, { rows, paths, standing: of(asset) }));
  const counts = {};
  for (const t of all) counts[t.state] = (counts[t.state] ?? 0) + 1;
  const data = (want ? all.filter((t) => t.state === want) : all)
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state)
      || Date.parse(b.arrivedAt ?? 0) - Date.parse(a.arrivedAt ?? 0));
  res.json({ data, total: data.length, counts });
});

/** For the sidebar badge: how many are waiting on a person. */
timelinesRouter.get('/counts', requires('asset:read'), (_req, res) => {
  const rows = allAssets();
  let needsLink = 0;
  let needsAttention = 0;
  const { of } = standings(rows);
  for (const { asset } of timelineRows(rows)) {
    const { state } = timelineSummary(asset, { rows, standing: of(asset) });
    if (state === 'NEEDS_LINK') needsLink += 1;
    if (state === 'NEEDS_ATTENTION') needsAttention += 1;
  }
  res.json({ needsLink, needsAttention, waiting: needsLink + needsAttention });
});

timelinesRouter.get('/:id', requires('asset:read'), (req, res) => {
  const asset = timelineOr404(req, res);
  if (!asset) return;
  const body = detail(asset, req);
  persist(); // a link's manifest may have been built while matching
  res.json(body);
});

/** What attaching these folders and links would give, without attaching them. */
timelinesRouter.post('/:id/preview', requires('asset:read'), (req, res) => {
  const asset = timelineOr404(req, res);
  if (!asset) return;
  if (!isParsed(asset)) return problem(res, 409, 'Conflict', 'This timeline has not been read, so there is nothing to match yet.');
  const ids = readShareIds({ shareIds: req.body?.shareIds ?? [] });
  const folders = readFolderIds(req.body);
  const bad = ids.problem ? ids : folders.problem ? folders : null;
  if (bad) return problem(res, bad.status ?? 422, bad.status ? 'Not Found' : 'Unprocessable Entity', bad.problem);
  const { refs, stats } = matchTimeline(asset, { shareIds: ids.value, folderIds: folders.value, live: true });
  res.json({ shareIds: ids.value, folderIds: folders.value, refs, stats, lowMatch: LOW_MATCH });
});

// ── Reading it again ────────────────────────────────────────────────────────

timelinesRouter.post('/:id/scan', requires('asset:edit'), async (req, res) => {
  const ctx = assetContext(req.params.id);
  if (!ctx || ctx.asset.deletedAt) return problem(res, 404, 'Not Found', 'No file with that id.');
  if (!storage.driveReady()) return problem(res, 503, 'Service Unavailable', 'Google Drive is not reachable, so the timeline cannot be read now.');
  if (gone(ctx.asset)) return problem(res, 409, 'Conflict', 'This file is in the Drive bin or missing from Drive.');
  if (ctx.asset.timeline) ctx.asset.timeline.signature = null;
  await scanAsset(ctx.asset);
  persist();
  if (!isTimelineAsset(ctx.asset)) {
    return problem(res, 422, 'Unprocessable Entity', 'This file is not an edit timeline: not a Premiere / Final Cut XML, FCPXML, EDL or OTIO export.');
  }
  record(req, {
    action: 'TIMELINE_SCAN', entity: 'asset', entityId: ctx.asset.assetId,
    label: `Read the timeline ${ctx.asset.displayName} again`,
    after: { status: ctx.asset.timeline.status, refs: (ctx.asset.timeline.refs ?? []).length },
  });
  res.json(detail(ctx.asset, req));
});

// ── Where its files came from ───────────────────────────────────────────────

/** Attaches a timeline to exactly these links and folders, and answers with its page. */
function attach(req, res, asset, shareIds, folderIds) {
  const rows = allAssets();
  const t = asset.timeline;
  const before = { shareIds: t.shareIds ?? [], folderIds: t.folderIds ?? [] };
  const any = shareIds.length + folderIds.length > 0;
  let stats = null;
  if (any) {
    ({ stats } = matchTimeline(asset, { shareIds, folderIds, live: true, rows }));
    // Gap 7: the wrong place finds almost nothing. Said before it is saved.
    if (stats.total > 0 && stats.foundRate < LOW_MATCH && req.body?.confirmLowMatch !== true) {
      const several = shareIds.length + folderIds.length > 1;
      const what = folderIds.length && shareIds.length ? 'those folders and links'
        : folderIds.length ? (several ? 'those folders' : 'that folder')
          : several ? 'those links' : 'that link';
      return problem(
        res, 409, 'Conflict',
        `Only ${stats.matched + stats.ambiguous} of the ${stats.total - stats.external - stats.ignored} files this timeline uses are in ${what}. It may be the wrong ${folderIds.length ? 'place' : 'link'}. Send confirmLowMatch: true to attach it anyway.`,
        { code: 'LOW_MATCH', stats },
      );
    }
  }

  const now = new Date().toISOString();
  t.shareIds = shareIds;
  attachFolders(asset, folderIds, { rows });
  t.linkedAt = any ? now : null;
  t.linkedBy = any ? req.user.sub : null;
  t.linkedByName = any ? req.user.name : null;
  t.attachedBy = any ? (req.body?.suggested === true ? 'suggested' : 'manual') : null;
  t.lowMatchConfirmedAt = stats && stats.foundRate < LOW_MATCH ? now : null;
  if (!any && !t.deliverableManual) t.supersededBy = null;
  chainDeliverables(asset, { rows });
  persist();

  const names = [
    ...folderIds.map((id) => db.folders.find((f) => f._id === id)?.name),
    ...shareIds.map((id) => linkBrief(db.shares.find((s) => s._id === id)).name),
  ];
  record(req, {
    action: 'TIMELINE_LINK', entity: 'asset', entityId: asset.assetId,
    label: any
      ? `Attached the timeline ${asset.displayName} to ${names.map((n) => `“${n}”`).join(', ')}`
      : `Detached the timeline ${asset.displayName} from its folders and links`,
    before,
    after: { shareIds, folderIds, foundRate: stats?.foundRate ?? null, lowMatchConfirmed: Boolean(t.lowMatchConfirmedAt) },
  });
  return res.json(detail(asset, req, rows));
}

const sameIds = (a, b) => a.length === b.length && a.every((id) => b.includes(id));

/** The folders and links a timeline was cut from. Links can only be changed by somebody who may make them. */
timelinesRouter.put('/:id/sources', requires('asset:edit'), (req, res) => {
  const asset = timelineOr404(req, res);
  if (!asset) return;
  if (!isParsed(asset)) return problem(res, 409, 'Conflict', 'This timeline could not be read, so it cannot be attached to anything.');
  const had = asset.timeline.shareIds ?? [];
  const folders = readFolderIds(req.body);
  const ids = readShareIds({ shareIds: req.body?.shareIds ?? had });
  const bad = folders.problem ? folders : ids.problem ? ids : null;
  if (bad) return problem(res, bad.status ?? 422, bad.status ? 'Not Found' : 'Unprocessable Entity', bad.problem);
  if (!sameIds(ids.value, had) && !can(req.user.role, 'share:create')) {
    return problem(res, 403, 'Forbidden', 'Choosing a share link needs permission to make share links. Choose folders instead, or ask an admin.');
  }
  return attach(req, res, asset, ids.value, folders.value);
});

/** The links alone; the folders stay as they are. */
timelinesRouter.put('/:id/links', requires('asset:edit'), requires('share:create'), (req, res) => {
  const asset = timelineOr404(req, res);
  if (!asset) return;
  if (!isParsed(asset)) return problem(res, 409, 'Conflict', 'This timeline could not be read, so it cannot be attached to a link.');
  const ids = readShareIds(req.body);
  if (ids.problem) return problem(res, ids.status ?? 422, ids.status ? 'Not Found' : 'Unprocessable Entity', ids.problem);
  return attach(req, res, asset, ids.value, asset.timeline.folderIds ?? []);
});

// ── Files the matcher could not place ───────────────────────────────────────

timelinesRouter.put('/:id/resolutions', requires('asset:edit'), (req, res) => {
  const asset = timelineOr404(req, res);
  if (!asset) return;
  if (!isParsed(asset)) return problem(res, 409, 'Conflict', 'This timeline could not be read.');
  const { key, action } = req.body ?? {};
  const ref = (asset.timeline.refs ?? []).find((r) => r.key === key);
  if (!ref) return problem(res, 404, 'Not Found', 'This timeline does not use that file any more. Reload it.');
  if (!RESOLUTIONS.includes(action)) return problem(res, 422, 'Unprocessable Entity', `action is one of ${RESOLUTIONS.join(', ')}.`);

  let source = null;
  let offsetSec = 0;
  if (action === 'asset') {
    const ctx = isId(req.body?.assetId) ? assetContext(req.body.assetId) : null;
    if (!ctx || gone(ctx.asset)) return problem(res, 404, 'Not Found', 'That file is not in the library, or not in Drive.');
    if (ctx.asset.assetId === asset.assetId || isTimelineAsset(ctx.asset)) {
      return problem(res, 422, 'Unprocessable Entity', 'A timeline cannot be the source of a clip.');
    }
    if (req.body?.offsetSec != null) {
      offsetSec = ['number', 'string'].includes(typeof req.body.offsetSec) ? Number(req.body.offsetSec) : NaN;
      if (!Number.isFinite(offsetSec) || offsetSec < 0 || offsetSec > 48 * 3600) {
        return problem(res, 422, 'Unprocessable Entity', 'offsetSec is where in the source the downloaded file starts, in seconds.');
      }
    }
    source = ctx.asset;
  }

  const t = asset.timeline;
  t.resolutions ??= {};
  const before = t.resolutions[key] ?? null;
  if (action === 'clear') delete t.resolutions[key];
  else {
    t.resolutions[key] = {
      action, assetId: source?.assetId ?? null, offsetSec, at: new Date().toISOString(), by: req.user.sub, byName: req.user.name,
    };
  }
  persist();
  const said = {
    asset: `is ${source?.displayName}${offsetSec ? ` from ${formatTime(offsetSec)}` : ''}`,
    external: 'did not come from the library',
    ignore: 'is not counted',
    clear: 'is matched automatically again',
  }[action];
  record(req, {
    action: 'TIMELINE_RESOLVE', entity: 'asset', entityId: asset.assetId,
    label: `Said that “${ref.name}” in ${asset.displayName} ${said}`,
    before, after: t.resolutions[key] ?? null,
  });
  res.json(detail(asset, req));
});

// ── Revisions and the delivered video ───────────────────────────────────────

const editOf = (asset) => asset.timeline.deliverableId ?? asset.assetId;

/**
 * Takes a timeline out of the edit it is a version of, and leaves the rest of
 * that edit whole: what it had replaced is now replaced by the newest one left,
 * and an edit known by this timeline's id is known by its oldest one instead —
 * otherwise the two would still read as one. `taking` goes along with it.
 */
function leaveEdit(asset, rows, taking = new Set()) {
  const edit = editOf(asset);
  const left = timelineRows(rows).map((r) => r.asset)
    .filter((a) => a.assetId !== asset.assetId && isParsed(a) && editOf(a) === edit && !taking.has(a.assetId))
    .sort((a, b) => arrivedAt(a) - arrivedAt(b) || a.assetId.localeCompare(b.assetId));
  const orphans = left.filter((a) => a.timeline.supersededBy === asset.assetId);
  const next = left.find((a) => a.assetId === asset.timeline.supersededBy) ?? orphans.at(-1);
  for (const a of orphans) a.timeline.supersededBy = a === next ? null : next.assetId;
  if (edit === asset.assetId) for (const a of left) a.timeline.deliverableId = left[0].assetId;
}

/** The ids of every timeline this one replaced, and what those replaced. */
function replacedBy(asset, rows) {
  const all = timelineRows(rows).map((r) => r.asset).filter(isParsed);
  const out = new Set();
  const queue = [asset.assetId];
  while (queue.length) {
    const id = queue.pop();
    for (const a of all) {
      if (a.timeline.supersededBy !== id || out.has(a.assetId) || a.assetId === asset.assetId) continue;
      out.add(a.assetId);
      queue.push(a.assetId);
    }
  }
  return out;
}

timelinesRouter.put('/:id/deliverable', requires('asset:edit'), (req, res) => {
  const asset = timelineOr404(req, res);
  if (!asset) return;
  if (!isParsed(asset)) return problem(res, 409, 'Conflict', 'This timeline could not be read.');
  const t = asset.timeline;
  const replaces = req.body?.replaces ?? null;
  if (replaces !== null && !isId(replaces)) return problem(res, 422, 'Unprocessable Entity', 'replaces is the id of the older timeline, "auto", or null for an edit of its own.');
  const rows = allAssets();

  if (replaces === 'auto') {
    leaveEdit(asset, rows);
    t.deliverableManual = false;
    t.deliverableId = asset.assetId;
    t.supersededBy = null;
    chainDeliverables(asset, { rows });
  } else if (replaces) {
    const ctx = assetContext(replaces);
    if (!ctx || !isParsed(ctx.asset) || ctx.asset.assetId === asset.assetId) {
      return problem(res, 404, 'Not Found', 'That is not another edit timeline in the library.');
    }
    const older = ctx.asset.timeline;
    // A version of another edit until now: what it replaced there comes with it.
    if (editOf(asset) !== editOf(ctx.asset)) {
      const along = replacedBy(asset, rows);
      leaveEdit(asset, rows, along);
      for (const { asset: other } of timelineRows(rows)) {
        if (along.has(other.assetId)) other.timeline.deliverableId = editOf(ctx.asset);
      }
    }
    t.deliverableId = editOf(ctx.asset);
    t.supersedes = ctx.asset.assetId;
    t.supersededBy = null;
    t.deliverableManual = true;
    older.supersededBy = asset.assetId;
    older.deliverableId = t.deliverableId;
    older.deliverableManual = true;
    // Whatever the older one had replaced stays in the same edit.
    for (const { asset: other } of timelineRows(rows)) {
      if (other.timeline?.supersededBy === ctx.asset.assetId) other.timeline.deliverableId = t.deliverableId;
    }
  } else {
    // A separate edit: it stands alone, and nothing is a version of it.
    leaveEdit(asset, rows);
    t.deliverableId = asset.assetId;
    t.supersededBy = null;
    t.supersedes = null;
    t.deliverableManual = true;
  }
  persist();
  record(req, {
    action: 'TIMELINE_DELIVERABLE', entity: 'asset', entityId: asset.assetId,
    label: replaces === 'auto'
      ? `Let the library decide which edit ${asset.displayName} is a version of`
      : replaces
        ? `Said that ${asset.displayName} replaces ${assetContext(replaces)?.asset.displayName}`
        : `Said that ${asset.displayName} is an edit of its own`,
    after: { deliverableId: t.deliverableId, replaces },
  });
  res.json(detail(asset, req));
});

timelinesRouter.put('/:id/output', requires('asset:edit'), (req, res) => {
  const asset = timelineOr404(req, res);
  if (!asset) return;
  const id = req.body?.assetId ?? null;
  if (id !== null && !isId(id)) return problem(res, 422, 'Unprocessable Entity', 'assetId is the id of the finished video, or null when there is none.');
  if (id) {
    const ctx = assetContext(id);
    if (!ctx || ctx.asset.deletedAt || isTimelineAsset(ctx.asset) || ctx.asset.assetId === asset.assetId) {
      return problem(res, 404, 'Not Found', 'That is not a file in the library that could be the finished edit.');
    }
  }
  asset.timeline.outputAssetId = id;
  asset.timeline.outputManual = true;
  delete asset.timeline.outputRecord;
  persist();
  record(req, {
    action: 'TIMELINE_OUTPUT', entity: 'asset', entityId: asset.assetId,
    label: id
      ? `Said that ${assetContext(id).asset.displayName} is the finished edit of ${asset.displayName}`
      : `Said that ${asset.displayName} came back without its finished edit`,
    after: { outputAssetId: id },
  });
  res.json(detail(asset, req));
});

/**
 * Sets an edit to final, or takes that back: what makes every file it used
 * count as used in a final video. It is a content stage, the one Edit details
 * sets — the finished video's, or the timeline file's own when no finished
 * video is here to carry it. Taken back, it comes off whichever had it.
 */
timelinesRouter.put('/:id/final', requires('asset:edit'), async (req, res) => {
  const asset = timelineOr404(req, res);
  if (!asset) return;
  if (!isParsed(asset)) return problem(res, 409, 'Conflict', 'This timeline could not be read, so there is nothing for it to count.');
  const final = req.body?.final;
  if (typeof final !== 'boolean') return problem(res, 422, 'Unprocessable Entity', 'Send final: true or false.');
  const standing = standings().of(asset);
  // A video another version has claimed is that version's: this one says it on its own file.
  const found = standing.ownsOutput ? assetContext(standing.output.assetId) : null;
  const video = found && !gone(found.asset) ? found : null;
  const own = assetContext(asset.assetId);

  let change = [];
  if (final && !standing.final) change = [video ?? own];
  if (!final) {
    change = [video, own].filter((ctx) => ctx && isFinalStage(ctx.asset.contentStage));
    if (!video && standing.ownsOutput && standing.output.final) {
      return problem(res, 409, 'Conflict', 'The finished video was final when it was deleted, so this edit stays final. Restore the video, or choose another one, to change that.');
    }
  }

  const before = change.map((ctx) => ctx.asset.contentStage ?? null);
  for (const { asset: file } of change) {
    file.contentStage = final ? FINAL_STAGE : NOT_FINAL_STAGE;
    file.updatedAt = new Date().toISOString();
  }
  if (change.length) persist();
  for (const [i, ctx] of change.entries()) {
    await storage.syncMetadata(ctx.asset, { song: ctx.song, artist: ctx.artist, folder: ctx.folder, renameFile: false });
    record(req, {
      action: 'ASSET_UPDATE', entity: 'asset', entityId: ctx.asset.assetId,
      label: final ? `Set ${ctx.asset.displayName} to final` : `Took ${ctx.asset.displayName} back from final`,
      before: { contentStage: before[i] }, after: { contentStage: ctx.asset.contentStage },
    });
  }
  if (change.length) persist();
  res.json(detail(asset, req));
});

// ── Usage ───────────────────────────────────────────────────────────────────

const FAMILIES = ['Video', 'Audio', 'Image'];

usageRouter.get('/top', requires('asset:read'), (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const family = FAMILIES.includes(req.query.family) ? req.query.family : null;
  res.json(topUsage({ limit, family }));
});

usageRouter.get('/assets/:id', requires('asset:read'), (req, res) => {
  const ctx = assetContext(req.params.id);
  if (!ctx || ctx.asset.deletedAt) return problem(res, 404, 'Not Found', 'No file with that id.');
  res.json(assetUsage(ctx.asset));
});
