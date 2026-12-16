// ── Clip usage ──────────────────────────────────────────────────────────────
// Which source files — video, audio and images — went into edits, and which
// stretches of them, worked out from the editors' timelines
// (services/timeline-parse.js) and where the sources came from: the folders
// they are in, or the links they went out on (services/share-manifest.js).
//
// The flow: an editor cuts an edit and sends back the final video and the
// timeline export. Somebody puts those in Google Drive; the sync adopts them;
// the timeline is read (services/timeline-scan.js) and attached to the folders
// or links it was cut from. Each file the timeline names is then looked for
// among those files only — a handful, not the library — and counted.
//
// Two counts, kept apart:
//   Used in edits — every version of every edit that used the file: v1, v2 and
//                   v3 are three.
//   Usage         — the final ones among them: the content stage of the
//                   finished video, or of the timeline file itself, is Final
//                   approved or Published. Two versions both final are two.
//
// Nothing here is stored as a count. Both are worked out from the current
// timelines and stages every time they are asked for, so setting a video to
// final counts at once, and taking it back, or deleting a timeline, uncounts.
//
// The gaps this closes, by name, so the code can be read against them:
//   1. a folder link changing after it went out  → manifests keep dated entries
//   2. the delivery itself being taken for a source → deliveries are excluded
//   3. versions mixed up with final videos       → two counts; one version is one finished video
//   4. two files with one name                   → name + duration; else ask, from the link's files only
//   5. a file renamed on the editor's machine    → duration alone, inside the link
//   6. footage that never came from these links  → library suggestions, or marked external
//   7. the wrong link attached                   → a low match rate is refused until confirmed
//   8. who may attach                            → asset:edit, and share:create for links, checked in the routes

import { db, allAssets, assetContext, folderSubtreeIds } from '../db.js';
import { FINAL_STAGES } from '../catalogue.js';
import { chaptersOf } from './chapters.js';
import { folderPaths } from './folder-paths.js';
import { currentContents, manifestOf, shareLabel } from './share-manifest.js';
import { isLiveShare } from '../util/shares.js';
import { normName, mergeRanges, KIND_LABEL } from './timeline-parse.js';

/** Drive gives durations to the whole second; a timeline to the frame. */
export const DURATION_SLACK_SEC = 1;
/** Files that reached Drive within this long of a timeline, in its folder, are its delivery. */
export const DELIVERY_WINDOW_MS = 2 * 60 * 60 * 1000;
/** Below this share of its files found, a link is probably the wrong one. */
export const LOW_MATCH = 0.5;
/** A chapter counts as used when an edit shares at least this much of it. */
const CHAPTER_OVERLAP_SEC = 1;

const round3 = (n) => Math.round(n * 1000) / 1000;
const isTimed = (asset) => asset?.family === 'Video' || asset?.family === 'Audio'
  || /^(video|audio)\//.test(String(asset?.mimeType ?? ''));
/** A picture: used or not used, with no stretch of it to count. */
export const isStill = (asset) => asset?.family === 'Image' || /^image\//.test(String(asset?.mimeType ?? ''));

// ── Names ───────────────────────────────────────────────────────────────────

/** "1h02m03.5s" → 3723.5 */
export function spanSeconds(text) {
  const m = /^(?:(\d+)h)?(\d+)m(\d+(?:\.\d+)?)s$/.exec(String(text ?? ''));
  if (!m) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/**
 * The names a timeline's file could have had here. Besides the name itself:
 * the copy-number a download picks up ("Song (1).mp4", "Song copy.mp4"), and a
 * chapter cut from this library ("Song - Chorus (1m05s-1m32s).mp4", made by
 * services/clips.js), which names its source and says where in it the cut
 * starts — so a timeline built from chapter downloads maps back onto the
 * original file at the right moment.
 */
export function nameVariants(names) {
  const out = [];
  const seen = new Set();
  const push = (base, offsetSec = 0, endSec = null, viaClip = false) => {
    const key = `${base}|${offsetSec}`;
    if (!base || seen.has(key)) return;
    seen.add(key);
    out.push({ base, offsetSec, endSec, viaClip });
  };
  for (const raw of names ?? []) {
    const name = String(raw ?? '').trim();
    if (!name) continue;
    const norm = normName(name);
    push(norm);
    push(norm.replace(/\s*\(\d+\)$/, '').replace(/\s+copy(?:\s+\d+)?$/, '').trim());
    const stem = name.replace(/\.[a-z0-9]{1,5}$/i, '');
    const clip = /^(.*) \(((?:\d+h)?\d+m\d+(?:\.\d+)?s)-((?:\d+h)?\d+m\d+(?:\.\d+)?s)\)(?: \(\d+\))?$/.exec(stem);
    if (clip) {
      const start = spanSeconds(clip[2]);
      const end = spanSeconds(clip[3]);
      // "Base - Chapter title": either side may hold " - ", so try every split.
      const rest = clip[1];
      let at = rest.indexOf(' - ');
      while (at > 0) {
        push(normName(rest.slice(0, at)), start, end, true);
        at = rest.indexOf(' - ', at + 3);
      }
    }
  }
  return out;
}

const namesOf = (asset, extra = []) => {
  const set = new Set();
  for (const n of [asset?.displayName, asset?.originalName, asset?.drive?.name, ...extra]) {
    const v = normName(n);
    if (v) set.add(v);
  }
  return set;
};

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|tiff?|bmp|heic|heif|psd|psb|ai|eps|svg|dng|cr2|cr3|nef|arw|raw|exr|tga)$/i;
const TIMED_EXT = /\.(mp4|mov|m4v|mxf|avi|mkv|webm|mts|m2ts|mpe?g|wmv|r3d|braw|mp3|wav|aiff?|m4a|aac|flac|ogg|opus|wma)$/i;
/** What a timeline's file name says it is: 'still', 'timed', or null when it does not say. */
const kindOfName = (ref) => {
  const named = [ref.name, ...(ref.names ?? [])];
  if (named.some((n) => IMAGE_EXT.test(String(n ?? '')))) return 'still';
  return named.some((n) => TIMED_EXT.test(String(n ?? ''))) ? 'timed' : null;
};
const extensionOf = (name) => /\.([a-z0-9]{1,5})$/i.exec(String(name ?? '').trim())?.[1]?.toLowerCase() ?? null;

/** "Reel cut v3 FINAL (1)" → "reel cut": what stays the same across revisions. */
export function stemOf(name) {
  return normName(name)
    .replace(/\b(?:v|ver|version|rev|r)\s?\d+\b/g, ' ')
    .replace(/\b(?:final|draft|fin|approved|copy|new|latest|revised|edit)\b/g, ' ')
    .replace(/\(\d+\)/g, ' ')
    .replace(/\b\d{4}\s?\d{2}\s?\d{2}\b|\b\d{6,8}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "Reel_v3.xml" → 3, or null when the name carries no version number. */
export const versionOf = (name) => {
  const m = /(?:^|[^a-z])(?:v|ver|version|rev|r)\s?(\d+)\b/.exec(normName(name));
  return m ? Number(m[1]) : null;
};

// ── Timelines in the library ────────────────────────────────────────────────

export const isTimelineAsset = (asset) => Boolean(asset?.timeline) && asset.timeline.status !== 'NOT_TIMELINE';
export const isParsed = (asset) => asset?.timeline?.status === 'PARSED';
/** Whether somebody, or the library, has said where its files came from: folders, links, or both. */
export const hasSources = (asset) => (asset?.timeline?.shareIds ?? []).length > 0
  || (asset?.timeline?.folderIds ?? []).length > 0;

const gone = (asset) => Boolean(asset?.deletedAt) || asset?.permanentlyLost
  || ['TRASHED', 'MISSING'].includes(asset?.availability?.status);

/** Every timeline the library holds, live ones only. */
export const timelineRows = (rows = allAssets()) => rows.filter(({ asset }) => isTimelineAsset(asset) && !gone(asset));

/** When the timeline reached Drive. */
export const arrivedAt = (asset) => Date.parse(asset?.drive?.createdAt ?? asset?.createdAt ?? 0) || 0;

/** Files that came back with the edit: same folder, same couple of hours. */
export function deliveryBatch(timeline, rows) {
  const at = arrivedAt(timeline);
  if (!at || !timeline.folderId) return new Set();
  const out = new Set();
  for (const { asset } of rows) {
    if (asset.assetId === timeline.assetId || asset.folderId !== timeline.folderId) continue;
    const t = arrivedAt(asset);
    if (t && Math.abs(t - at) <= DELIVERY_WINDOW_MS) out.add(asset.assetId);
  }
  return out;
}

/** Ids no timeline may take for a source: timelines, and every edit's own output. */
function notSources(rows) {
  const out = new Set();
  for (const { asset } of rows) {
    if (isTimelineAsset(asset)) out.add(asset.assetId);
    if (asset.timeline?.outputAssetId) out.add(asset.timeline.outputAssetId);
  }
  return out;
}

// ── Folders a timeline was cut from ─────────────────────────────────────────

/** Whether a file could be one a timeline names: by a name it could have had, or by its length. */
function relevance(refs) {
  const bases = new Set();
  const lengths = [];
  for (const ref of refs ?? []) {
    for (const v of nameVariants(ref.names?.length ? ref.names : [ref.name])) bases.add(v.base);
    if (Number.isFinite(ref.mediaDurationSec)) lengths.push(ref.mediaDurationSec);
  }
  return {
    byName: (asset) => [...namesOf(asset)].some((n) => bases.has(n)),
    byLength: (asset) => isTimed(asset) && lengths.some((d) => durationClose(asset.durationSec, d)),
  };
}

/**
 * The files in a folder, and in the folders under it, that this timeline could
 * be naming, with the names they have now. Kept on the timeline when the folder
 * is attached, so a file renamed or moved out of the folder afterwards is still
 * the one the edit used. `before` is what was kept last time: nothing in it is
 * forgotten, and a file's new name joins its old ones.
 */
export function folderEntries(timeline, folderId, { rows = allAssets(), before = [] } = {}) {
  const wanted = relevance(timeline.timeline?.refs);
  const out = new Map(before.map((e) => [e.assetId, { ...e, names: [...(e.names ?? [])] }]));
  for (const { asset } of currentContents({ target: 'FOLDER', targetId: folderId }, { rows })) {
    if (gone(asset) || asset.assetId === timeline.assetId || isTimelineAsset(asset)) continue;
    if (!wanted.byName(asset) && !wanted.byLength(asset)) continue;
    const names = [...namesOf(asset)];
    const known = out.get(asset.assetId);
    if (known) {
      for (const n of names) if (!known.names.includes(n)) known.names.push(n);
      known.durationSec ??= asset.durationSec ?? null;
    } else out.set(asset.assetId, { assetId: asset.assetId, names, durationSec: asset.durationSec ?? null });
  }
  return [...out.values()];
}

/** Sets a timeline's folders, and keeps what each holds of it now. */
export function attachFolders(timeline, folderIds, { rows = allAssets() } = {}) {
  const t = timeline.timeline;
  const before = t.folderFiles ?? {};
  t.folderIds = [...folderIds];
  t.folderFiles = Object.fromEntries(folderIds.map((id) => [id, folderEntries(timeline, id, { rows, before: before[id] ?? [] })]));
}

/**
 * The files a timeline may have been cut from: everything the given links
 * carried before the timeline arrived, and everything in the given folders. A
 * file added to a link after the link went out *and* after the timeline arrived
 * cannot have been in the edit; the timeline, its delivery, and other edits'
 * outputs are never sources. A folder is somebody's own word for where the
 * footage is, so a file in it counts whenever it got there — footage, edit and
 * timeline are often put in Drive together.
 */
export function candidateSources(timeline, shareIds, { rows = allAssets(), excluded = null, folderIds = [], live = false } = {}) {
  const byId = new Map(rows.map((r) => [r.asset.assetId, r.asset]));
  const skip = excluded ?? notSources(rows);
  const batch = deliveryBatch(timeline, rows);
  const at = arrivedAt(timeline);
  const out = new Map();
  for (const shareId of shareIds ?? []) {
    const share = db.shares.find((s) => s._id === shareId);
    if (!share) continue;
    const createdAt = Date.parse(share.createdAt ?? 0) || 0;
    for (const entry of manifestOf(share)) {
      const asset = byId.get(entry.assetId);
      if (!asset || gone(asset)) continue;
      if (asset.assetId === timeline.assetId || skip.has(asset.assetId) || batch.has(asset.assetId)) continue;
      const added = Date.parse(entry.addedAt ?? 0) || 0;
      if (at && added > at && added > createdAt + 60_000) continue;
      const known = out.get(asset.assetId);
      if (known) {
        if (!known.shareIds.includes(shareId)) known.shareIds.push(shareId);
        for (const n of entry.names ?? []) known.names.add(normName(n));
        continue;
      }
      out.set(asset.assetId, {
        asset,
        names: namesOf(asset, entry.names ?? []),
        durationSec: Number.isFinite(asset.durationSec) ? asset.durationSec : entry.durationSec ?? null,
        shareIds: [shareId],
        folderIds: [],
      });
    }
  }
  for (const folderId of folderIds ?? []) {
    const kept = timeline.timeline?.folderFiles?.[folderId];
    const entries = kept && !live ? kept : folderEntries(timeline, folderId, { rows, before: kept ?? [] });
    for (const entry of entries) {
      const asset = byId.get(entry.assetId);
      if (!asset || gone(asset) || asset.assetId === timeline.assetId || skip.has(asset.assetId)) continue;
      const known = out.get(asset.assetId);
      if (known) {
        if (!known.folderIds.includes(folderId)) known.folderIds.push(folderId);
        for (const n of entry.names ?? []) known.names.add(n);
        continue;
      }
      out.set(asset.assetId, {
        asset,
        names: namesOf(asset, entry.names ?? []),
        durationSec: Number.isFinite(asset.durationSec) ? asset.durationSec : entry.durationSec ?? null,
        shareIds: [],
        folderIds: [folderId],
      });
    }
  }
  return out;
}

const folderName = (id) => (id ? db.folders.find((f) => f._id === id)?.name ?? null : null);

/** A candidate as a person chooses between them: two "Crowd.mp4" differ by where they live. */
const brief = (c) => ({
  assetId: c.asset.assetId,
  name: c.asset.displayName,
  durationSec: c.durationSec ?? null,
  family: c.asset.family ?? null,
  folderId: c.asset.folderId ?? null,
  folderName: folderName(c.asset.folderId),
  linkNames: (c.shareIds ?? []).map((id) => shareLabel(db.shares.find((s) => s._id === id))),
});

const durationClose = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= DURATION_SLACK_SEC;

/**
 * Finds one timeline file among the candidates. Returns
 * { status: 'matched', method, source, offsetSec, endSec, viaClip, note }
 * or { status: 'ambiguous', candidates } or { status: 'unmatched' }.
 */
export function matchRef(ref, candidates) {
  const list = [...candidates.values()];
  const variants = nameVariants(ref.names?.length ? ref.names : [ref.name]);
  const direct = new Set(variants.filter((v) => !v.viaClip).map((v) => v.base));
  const dur = ref.mediaDurationSec;

  let byName = list.filter((c) => [...c.names].some((n) => direct.has(n)));
  // "Cover.jpg" beside "Cover.mp4": names are compared without their endings,
  // so the ending says which of the two a timeline means.
  const kind = kindOfName(ref);
  if (kind && byName.length > 1) {
    const same = byName.filter((c) => (kind === 'still' ? isStill(c.asset) : isTimed(c.asset)));
    if (same.length) byName = same;
  }
  /** Of several that fit equally well, the only one with the timeline's own ending. */
  const byEnding = (found) => {
    const want = extensionOf(ref.name);
    const same = want ? found.filter((c) => [c.asset.displayName, c.asset.originalName].some((n) => extensionOf(n) === want)) : [];
    return same.length === 1 ? same[0] : null;
  };
  if (byName.length) {
    if (Number.isFinite(dur)) {
      const both = byName.filter((c) => durationClose(c.durationSec, dur));
      if (both.length === 1) return { status: 'matched', method: 'name_duration', source: both[0], offsetSec: 0 };
      if (both.length > 1) {
        const one = byEnding(both);
        if (one) return { status: 'matched', method: 'name_duration', source: one, offsetSec: 0 };
        return { status: 'ambiguous', by: 'name', candidates: both };
      }
      // Unknown length here is no evidence against the name.
      const unknown = byName.filter((c) => !Number.isFinite(c.durationSec));
      if (byName.length === 1) {
        return {
          status: 'matched', method: 'name', source: byName[0], offsetSec: 0,
          otherLength: unknown.length === 0,
          note: unknown.length ? null : 'Same name, different length: the editor may have used a trimmed copy.',
        };
      }
    }
    const one = byName.length === 1 ? byName[0] : byEnding(byName);
    if (one) return { status: 'matched', method: 'name', source: one, offsetSec: 0 };
    return { status: 'ambiguous', by: 'name', candidates: byName };
  }

  // A chapter cut from this library: the source is the file it was cut from.
  const clipHits = new Map();
  for (const v of variants.filter((x) => x.viaClip)) {
    for (const c of list) if (c.names.has(v.base)) clipHits.set(c.asset.assetId, { c, v });
  }
  if (clipHits.size === 1) {
    const [{ c, v }] = clipHits.values();
    return { status: 'matched', method: 'chapter_clip', source: c, offsetSec: v.offsetSec, endSec: v.endSec, viaClip: true };
  }
  if (clipHits.size > 1) return { status: 'ambiguous', by: 'chapter_clip', candidates: [...clipHits.values()].map((h) => h.c) };

  // Renamed on the editor's machine: inside one link, the length is nearly as good as the name.
  if (Number.isFinite(dur)) {
    const byLength = list.filter((c) => isTimed(c.asset) && durationClose(c.durationSec, dur));
    if (byLength.length === 1) {
      return {
        status: 'matched', method: 'duration', source: byLength[0], offsetSec: 0,
        note: 'Matched by length alone: the file was renamed after it was downloaded.',
      };
    }
    if (byLength.length > 1) return { status: 'ambiguous', by: 'duration', candidates: byLength };
  }
  return { status: 'unmatched' };
}

/** Library files that look like an unmatched timeline file, outside the attached links. */
function librarySuggestions(ref, rows, skip, limit = 5) {
  const variants = nameVariants(ref.names?.length ? ref.names : [ref.name]);
  const bases = new Set(variants.map((v) => v.base));
  const dur = ref.mediaDurationSec;
  const scored = [];
  for (const { asset } of rows) {
    if (skip.has(asset.assetId) || gone(asset) || isTimelineAsset(asset)) continue;
    const names = namesOf(asset);
    const nameHit = [...names].some((n) => bases.has(n));
    const lengthHit = Number.isFinite(dur) && isTimed(asset) && durationClose(asset.durationSec, dur);
    if (!nameHit && !lengthHit) continue;
    scored.push({ score: (nameHit ? 2 : 0) + (lengthHit ? 1 : 0), asset });
  }
  scored.sort((a, b) => b.score - a.score || a.asset.displayName.localeCompare(b.asset.displayName));
  return scored.slice(0, limit).map(({ asset, score }) => ({
    assetId: asset.assetId, name: asset.displayName, durationSec: asset.durationSec ?? null,
    family: asset.family ?? null, folderId: asset.folderId ?? null, folderName: folderName(asset.folderId),
    why: score >= 3 ? 'name and length' : score === 2 ? 'name' : 'length',
  }));
}

/**
 * Source ranges for a matched ref: the timeline's ranges moved by the chapter
 * offset, held inside the file. An EDL's timecode that runs past the end of the
 * file means the file carries timecode of its own, and the times are not
 * seconds into it — said, rather than guessed.
 */
function sourceRanges(ref, { offsetSec = 0, endSec = null, viaClip = false }, asset) {
  // A picture has no seconds of its own: it is used, or it is not.
  if (isStill(asset)) return { ranges: [], rangeKnown: false, rangeProblem: null, still: true };
  const durationSec = asset?.durationSec;
  if (!ref.rangeKnown) return { ranges: [], rangeKnown: false, rangeProblem: null };
  let ranges = ref.ranges.map(([a, b]) => [a + offsetSec, b + offsetSec]);
  if (viaClip && Number.isFinite(endSec)) ranges = ranges.map(([a, b]) => [a, Math.min(b, endSec)]);
  if (Number.isFinite(durationSec) && durationSec > 0) {
    const past = ranges.some(([, b]) => b > durationSec + DURATION_SLACK_SEC);
    if (past && ref.absoluteTc) {
      return {
        ranges: [], rangeKnown: false,
        rangeProblem: 'This file carries its own timecode, so the EDL’s times are not seconds into it. Export an XML or OTIO timeline for exact ranges; the file still counts as used.',
      };
    }
    ranges = ranges.map(([a, b]) => [Math.min(a, durationSec), Math.min(b, durationSec)]);
  }
  ranges = mergeRanges(ranges);
  return { ranges, rangeKnown: ranges.length > 0, rangeProblem: null };
}

/**
 * Every file a timeline names, matched against its links and folders — its
 * own, or the ones given. Decisions a person made (timeline.resolutions, by ref
 * key) win over the matcher. `live` reads the folders as they are now as well as
 * what was kept of them: what attaching them again would give. `suggest` looks
 * through the whole library for each file not found, so only for a person.
 */
export function matchTimeline(timelineAsset, { shareIds = null, folderIds = null, live = false, suggest = false, rows = allAssets() } = {}) {
  const t = timelineAsset.timeline ?? {};
  const own = shareIds == null && folderIds == null;
  const links = (own ? t.shareIds : shareIds) ?? [];
  const folders = (own ? t.folderIds : folderIds) ?? [];
  const excluded = notSources(rows);
  const candidates = candidateSources(timelineAsset, links, { rows, excluded, folderIds: folders, live });
  const byId = new Map(rows.map((r) => [r.asset.assetId, r.asset]));
  const resolutions = t.resolutions ?? {};
  const skipForSuggestions = new Set([...candidates.keys(), ...excluded, timelineAsset.assetId]);

  const refs = (t.refs ?? []).map((ref) => {
    const base = {
      key: ref.key, name: ref.name, names: ref.names ?? [ref.name], mediaDurationSec: ref.mediaDurationSec ?? null,
      timelineRanges: ref.ranges ?? [], tracks: ref.tracks ?? [],
    };
    const decided = resolutions[ref.key];
    if (decided?.action === 'ignore') return { ...base, status: 'ignored', decidedBy: decided.byName ?? null };
    if (decided?.action === 'external') return { ...base, status: 'external', decidedBy: decided.byName ?? null };
    if (decided?.action === 'asset') {
      const asset = byId.get(decided.assetId);
      if (asset && !gone(asset)) {
        const placed = sourceRanges(ref, { offsetSec: Number(decided.offsetSec ?? 0) }, asset);
        return {
          ...base, status: 'matched', method: 'manual', sourceAssetId: asset.assetId, sourceName: asset.displayName,
          inLinks: candidates.has(asset.assetId), decidedBy: decided.byName ?? null, ...placed,
        };
      }
    }
    const hit = matchRef(ref, candidates);
    if (hit.status === 'matched') {
      const placed = sourceRanges(ref, hit, { ...hit.source.asset, durationSec: hit.source.durationSec });
      return {
        ...base, status: 'matched', method: hit.method, sourceAssetId: hit.source.asset.assetId,
        sourceName: hit.source.asset.displayName, viaClip: Boolean(hit.viaClip), offsetSec: hit.offsetSec ?? 0,
        note: hit.note ?? null, inLinks: true, shareIds: hit.source.shareIds, folderIds: hit.source.folderIds, ...placed,
      };
    }
    if (hit.status === 'ambiguous') return { ...base, status: 'ambiguous', candidates: hit.candidates.map(brief) };
    return { ...base, status: 'unmatched', suggestions: suggest ? librarySuggestions(ref, rows, skipForSuggestions) : [] };
  });

  const count = (s) => refs.filter((r) => r.status === s).length;
  const stats = {
    total: refs.length,
    matched: count('matched'),
    ambiguous: count('ambiguous'),
    unmatched: count('unmatched'),
    external: count('external'),
    ignored: count('ignored'),
    candidates: candidates.size,
  };
  const considered = stats.total - stats.external - stats.ignored;
  stats.matchRate = considered > 0 ? round3(stats.matched / considered) : 1;
  // Found in the links at all, settled or not: a file two links both carried
  // is evidence for those links, not against them. This is what the wrong-link
  // check reads.
  stats.foundRate = considered > 0 ? round3((stats.matched + stats.ambiguous) / considered) : 1;
  return { refs, stats };
}

// ── Choosing links ──────────────────────────────────────────────────────────

/**
 * Whether one link can account for one timeline file: by name, by chapter name,
 * or by a length no other file in it has. Several files of the same length is
 * no evidence that this is the link.
 */
function linkCovers(ref, cands) {
  const hit = matchRef(ref, cands);
  return hit.status === 'matched' || (hit.status === 'ambiguous' && hit.by !== 'duration');
}

/**
 * The links a timeline was most likely cut from, best first, and the smallest
 * set of them that accounts for its files. Revoked and lapsed links are in the
 * running: the editor downloaded before they stopped working.
 */
export function suggestLinks(timelineAsset, { rows = allAssets(), limit = 8 } = {}) {
  const refs = timelineAsset.timeline?.refs ?? [];
  const excluded = notSources(rows);
  const scored = [];
  for (const share of db.shares) {
    const cands = candidateSources(timelineAsset, [share._id], { rows, excluded });
    if (!cands.size) continue;
    const covered = new Set(refs.filter((r) => linkCovers(r, cands)).map((r) => r.key));
    if (!covered.size) continue;
    scored.push({ share, covered });
  }
  scored.sort((a, b) => b.covered.size - a.covered.size
    || Number(isLiveShare(b.share)) - Number(isLiveShare(a.share))
    || Date.parse(b.share.createdAt ?? 0) - Date.parse(a.share.createdAt ?? 0));

  // Greedy cover: each pick must account for something the others do not.
  const recommended = [];
  const done = new Set();
  for (const { share, covered } of scored) {
    const adds = [...covered].filter((k) => !done.has(k));
    if (!adds.length) continue;
    recommended.push(share._id);
    adds.forEach((k) => done.add(k));
    if (done.size === refs.length || recommended.length >= 5) break;
  }
  const folder = timelineAsset.folderId;
  return {
    totalRefs: refs.length,
    coveredRefs: done.size,
    recommended,
    links: scored.slice(0, limit).map(({ share, covered }) => ({
      ...linkBrief(share),
      covers: covered.size,
      sameFolder: Boolean(folder) && sharesFolder(share, folder),
    })),
  };
}

/**
 * The folders a timeline's files are in, best first, and the fewest of them
 * that account for its files: six videos kept in two folders are those two.
 *
 * Only a name is evidence here. The whole library is being looked through, and
 * in thousands of files some will have any given length; inside a folder that
 * holds files the timeline names, a length places a renamed one too. A file of
 * the right name and the right length beats one that only shares the name.
 */
export function suggestFolders(timelineAsset, { rows = allAssets(), limit = 8 } = {}) {
  const refs = timelineAsset.timeline?.refs ?? [];
  const excluded = notSources(rows);
  const wanted = relevance(refs);
  const inFolder = new Map();
  const named = new Set();
  for (const { asset } of rows) {
    if (!asset.folderId || gone(asset) || excluded.has(asset.assetId) || asset.assetId === timelineAsset.assetId) continue;
    const byName = wanted.byName(asset);
    if (!byName && !wanted.byLength(asset)) continue;
    if (byName) named.add(asset.folderId);
    const cands = inFolder.get(asset.folderId) ?? new Map();
    cands.set(asset.assetId, {
      asset, names: namesOf(asset), durationSec: asset.durationSec ?? null, shareIds: [], folderIds: [asset.folderId],
    });
    inFolder.set(asset.folderId, cands);
  }

  const paths = folderPaths();
  const mine = new Set(paths.chainOf(timelineAsset.folderId).map((f) => f._id));
  /** 3 the name and the length agree, 2 the name alone, 1 the name on a file of another length, or a length alone. */
  const strength = (ref, cands) => {
    const hit = matchRef(ref, cands);
    if (hit.status === 'unmatched') return 0;
    if (hit.status === 'ambiguous') return hit.by === 'duration' ? 0 : 2;
    if (hit.method === 'name_duration' || hit.method === 'chapter_clip') return 3;
    if (hit.method === 'duration' || hit.otherLength) return 1;
    return 2;
  };
  const scored = [];
  const best = new Map();
  for (const folderId of named) {
    if (!paths.byId.has(folderId)) continue;
    const found = new Map();
    for (const ref of refs) {
      const s = strength(ref, inFolder.get(folderId));
      if (!s) continue;
      found.set(ref.key, s);
      best.set(ref.key, Math.max(best.get(ref.key) ?? 0, s));
    }
    if (found.size) scored.push({ folderId, found, near: paths.chainOf(folderId).filter((f) => mine.has(f._id)).length });
  }
  for (const s of scored) {
    s.covered = new Set([...s.found].filter(([key, n]) => n >= 2 && n === best.get(key)).map(([key]) => key));
    s.total = [...s.found.values()].reduce((a, b) => a + b, 0);
  }
  scored.sort((a, b) => b.covered.size - a.covered.size || b.total - a.total || b.near - a.near
    || a.folderId.localeCompare(b.folderId));

  const recommended = [];
  const done = new Set();
  // The fewest folders: each time the one that adds most to what is accounted for.
  while (recommended.length < 10) {
    let pick = null;
    let adds = 0;
    for (const s of scored) {
      const n = [...s.covered].filter((k) => !done.has(k)).length;
      if (n > adds) { pick = s; adds = n; }
    }
    if (!pick) break;
    recommended.push(pick.folderId);
    for (const k of pick.found.keys()) done.add(k);
  }
  const shown = [
    ...scored.filter((s) => recommended.includes(s.folderId)),
    ...scored.filter((s) => !recommended.includes(s.folderId)),
  ].slice(0, Math.max(limit, recommended.length));
  return {
    totalRefs: refs.length,
    coveredRefs: done.size,
    recommended,
    folders: shown.map((s) => ({ ...folderBrief(s.folderId, { rows, paths }), covers: s.found.size })),
  };
}

/** A folder as the timeline screens show it. */
export function folderBrief(folderId, { rows = null, paths = null } = {}) {
  const tree = paths ?? folderPaths();
  const folder = db.folders.find((f) => f._id === folderId);
  const listed = tree.byId.has(folderId);
  const within = rows && listed ? folderSubtreeIds(folderId) : null;
  return {
    folderId,
    name: folder?.name ?? 'A folder that is gone',
    path: tree.pathOf(folderId).join(' / ') || (folder?.name ?? ''),
    fileCount: within ? rows.filter(({ asset }) => within.has(asset.folderId) && !gone(asset)).length : null,
    missing: !listed,
  };
}

/** A link as the timeline screens show it. */
export function linkBrief(share) {
  return {
    shareId: share._id,
    name: shareLabel(share),
    target: share.target ?? 'ASSET',
    audience: share.audience ?? 'PUBLIC',
    recipients: (share.allowedEmails ?? []).slice(0, 5),
    createdAt: share.createdAt ?? null,
    createdByName: share.createdByName ?? null,
    live: isLiveShare(share),
    revoked: Boolean(share.revokedAt),
    fileCount: (share.manifest?.entries ?? []).filter((e) => !e.removedAt).length || share.fileCount || 0,
  };
}

/** Whether a link covers a folder: a folder link on it or above it, or a selection that took files from it. */
export function sharesFolder(share, folderId) {
  if (!folderId) return false;
  if (share.target === 'FOLDER') {
    let id = folderId;
    const seen = new Set();
    while (id && !seen.has(id)) {
      if (id === share.targetId) return true;
      seen.add(id);
      id = db.folders.find((f) => f._id === id)?.parentId ?? null;
    }
    return false;
  }
  if (share.target === 'BUNDLE') return (share.folders ?? []).some((f) => f.folderId === folderId);
  return false;
}

// ── Revisions ───────────────────────────────────────────────────────────────

/**
 * Whether two timelines were cut from the same place: a link or a folder in
 * common. One attached to folders and one to links have neither to compare, so
 * there it is a file they both use.
 */
function sameSources(a, b) {
  if (a === b) return true;
  const shared = (x, y) => (x ?? []).some((id) => (y ?? []).includes(id));
  if (shared(a.shareIds, b.shareIds) || shared(a.folderIds, b.folderIds)) return true;
  const comparable = (a.shareIds?.length && b.shareIds?.length) || (a.folderIds?.length && b.folderIds?.length);
  if (comparable) return false;
  const keys = new Set((a.refs ?? []).map((r) => r.key));
  return (b.refs ?? []).some((r) => keys.has(r.key));
}

/**
 * Timelines that are versions of one edit — the same name once "v2", "final"
 * and dates are taken off, cut from the same place — become one deliverable, so
 * v3 is shown as the newest of three. Each still counts as its own version. A
 * person's own say (deliverableManual) is never overridden.
 */
export function chainDeliverables(timelineAsset, { rows = allAssets() } = {}) {
  const t = timelineAsset.timeline;
  if (!t || t.status !== 'PARSED' || t.deliverableManual || !hasSources(timelineAsset)) return false;
  const stem = stemOf(timelineAsset.displayName);
  if (!stem) return false;
  const family = timelineRows(rows)
    .map((r) => r.asset)
    .filter((a) => isParsed(a) && hasSources(a) && !a.timeline.deliverableManual && stemOf(a.displayName) === stem
      && sameSources(t, a.timeline));
  if (family.length < 2) {
    let changed = false;
    if (!t.deliverableId) { t.deliverableId = timelineAsset.assetId; changed = true; }
    if (t.supersededBy) { t.supersededBy = null; changed = true; }
    return changed;
  }
  family.sort((a, b) => arrivedAt(a) - arrivedAt(b) || a.assetId.localeCompare(b.assetId));
  const first = family[0];
  const latest = family[family.length - 1];
  const deliverableId = first.timeline.deliverableId ?? first.assetId;
  let changed = false;
  for (const a of family) {
    const next = a === latest ? null : latest.assetId;
    if (a.timeline.deliverableId !== deliverableId || (a.timeline.supersededBy ?? null) !== next) changed = true;
    a.timeline.deliverableId = deliverableId;
    a.timeline.supersededBy = next;
  }
  return changed;
}

/**
 * The video that came back with a timeline, when one obviously did: the one of
 * the same name, else the one of the same edit, else the only video that
 * arrived with it. Never a file the timeline itself uses — footage put in Drive along
 * with its edit arrives with it too — nor a video whose name says it belongs to
 * another version, or to another timeline.
 */
export function guessOutput(timelineAsset, rows = allAssets()) {
  const batch = deliveryBatch(timelineAsset, rows);
  if (!batch.size) return null;
  const name = normName(timelineAsset.displayName);
  const stem = stemOf(timelineAsset.displayName);
  const version = versionOf(timelineAsset.displayName);
  const uses = relevance(timelineAsset.timeline?.refs);
  const others = new Set(timelineRows(rows).map((r) => r.asset)
    .filter((a) => a.assetId !== timelineAsset.assetId)
    .map((a) => normName(a.displayName)));
  const at = arrivedAt(timelineAsset);
  const rank = (video) => {
    const called = normName(video.displayName);
    if (called === name) return 3;
    if (others.has(called)) return 0;
    if (stemOf(video.displayName) !== stem) return uses.byName(video) ? 0 : 1;
    const v = versionOf(video.displayName);
    return v != null && version != null && v !== version ? 0 : 2;
  };
  const videos = rows.map((r) => r.asset)
    .filter((a) => batch.has(a.assetId) && a.family === 'Video' && !isTimelineAsset(a) && !gone(a))
    .map((asset) => ({ asset, rank: rank(asset) }))
    .filter((v) => v.rank > 0)
    .sort((a, b) => b.rank - a.rank || Math.abs(arrivedAt(a.asset) - at) - Math.abs(arrivedAt(b.asset) - at));
  // Named for something else, a video is only taken for the edit when it is the one there is.
  if (videos[0]?.rank === 1 && videos.length > 1) return null;
  return videos[0]?.asset.assetId ?? null;
}

/**
 * The finished video of a timeline: its name, its stage, and whether that makes
 * it final. A video deleted since, to save space, was still made and still says
 * what it was: it is read from its record, and from what was kept of it when
 * that was purged.
 */
export function outputOf(asset, byId = null) {
  const t = asset?.timeline;
  if (!t?.outputAssetId) return null;
  let video = byId?.get(t.outputAssetId) ?? assetContext(t.outputAssetId)?.asset ?? null;
  // Two rows for one Drive file are folded into one; the one kept has the stage.
  if (video?.mergedInto) video = byId?.get(video.mergedInto) ?? assetContext(video.mergedInto)?.asset ?? video;
  const said = video ?? t.outputRecord ?? null;
  if (!said) return null;
  return {
    assetId: video?.assetId ?? t.outputAssetId,
    name: said.displayName ?? null,
    stage: said.contentStage ?? null,
    final: isFinalStage(said.contentStage),
    deleted: !video || gone(video),
  };
}

/** Whether a content stage means final: approved, or published. */
export const isFinalStage = (stage) => FINAL_STAGES.includes(stage);

/**
 * Whether an edit is final: its finished video says so, or the timeline file
 * does. People set the stage on whichever of the two they have open, and an
 * edit whose video never came back here has only the timeline to say it on.
 */
const isFinalEdit = (asset, output) => isFinalStage(asset?.contentStage) || Boolean(output?.final);

/**
 * How each timeline stands, for a whole library at once: its finished video,
 * whether that video is this version's (a newer version may have claimed it),
 * and whether the edit is final. The one rule Usage and every badge go by.
 */
export function standings(rows = allAssets()) {
  const byId = new Map(rows.map((r) => [r.asset.assetId, r.asset]));
  const versions = versionsOf(timelineRows(rows).map((r) => r.asset).filter(counts));
  return {
    keyOf: versions.keyOf,
    of: (asset) => {
      const output = outputOf(asset, byId);
      const ownsOutput = Boolean(output && versions.videoOf(asset));
      return { output, ownsOutput, final: isFinalEdit(asset, ownsOutput ? output : null) };
    },
  };
}

/** Keeps what a finished video was before its record is purged. Returns how many timelines it was the video of. */
export function rememberOutput(video, rows = allAssets()) {
  let n = 0;
  for (const { asset } of rows) {
    if (asset.timeline?.outputAssetId !== video.assetId) continue;
    asset.timeline.outputRecord = { displayName: video.displayName ?? null, contentStage: video.contentStage ?? null };
    n += 1;
  }
  return n;
}

// ── State ───────────────────────────────────────────────────────────────────

/**
 * Whether there is a later version of this timeline right now. One that has
 * since been deleted, or binned in Drive, is not a later version any more.
 */
export function supersededNow(asset) {
  const by = asset?.timeline?.supersededBy;
  if (!by) return false;
  const ctx = assetContext(by);
  return Boolean(ctx && !gone(ctx.asset) && isParsed(ctx.asset));
}

/** Where a timeline stands, in one word. */
export function timelineState(asset, match = null) {
  const t = asset.timeline ?? {};
  if (t.status !== 'PARSED') return t.status ?? 'PENDING';
  if (!hasSources(asset)) return 'NEEDS_LINK';
  // An older version still counts as a version; nobody is asked about its loose ends.
  if (supersededNow(asset)) return 'SUPERSEDED';
  const m = match ?? matchTimeline(asset);
  return m.stats.ambiguous + m.stats.unmatched > 0 ? 'NEEDS_ATTENTION' : 'LINKED';
}

export const STATE_LABEL = {
  PENDING: 'Waiting to be read',
  NEEDS_LINK: 'Needs its source',
  NEEDS_ATTENTION: 'Some files need a decision',
  LINKED: 'Counted',
  SUPERSEDED: 'Counted · older version',
  UNSUPPORTED: 'Format cannot be read',
  UNREADABLE: 'Could not be read',
  TOO_LARGE: 'Too large to read',
  EMPTY: 'Names no source files',
};

/** A timeline as the list shows it. */
export function timelineSummary(asset, { match = null, rows = null, paths = null, standing = null } = {}) {
  const t = asset.timeline ?? {};
  const { output, ownsOutput, final } = standing ?? standings(rows ?? allAssets()).of(asset);
  const m = t.status === 'PARSED' && hasSources(asset)
    ? (match ?? matchTimeline(asset, { rows: rows ?? allAssets() }))
    : null;
  const state = timelineState(asset, m ?? { stats: { ambiguous: 0, unmatched: 0 } });
  return {
    assetId: asset.assetId,
    displayName: asset.displayName,
    folderId: asset.folderId ?? null,
    kind: t.kind ?? null,
    kindLabel: KIND_LABEL[t.kind] ?? null,
    sequenceName: t.name ?? null,
    state,
    stateLabel: STATE_LABEL[state] ?? state,
    problem: t.problem ?? null,
    refCount: (t.refs ?? []).length,
    clipCount: t.clipCount ?? 0,
    shareIds: t.shareIds ?? [],
    links: (t.shareIds ?? []).map((id) => db.shares.find((s) => s._id === id)).filter(Boolean).map(linkBrief),
    folderIds: t.folderIds ?? [],
    folders: (t.folderIds ?? []).map((id) => folderBrief(id, { paths })),
    hasSources: hasSources(asset),
    stats: m?.stats ?? null,
    deliverableId: t.deliverableId ?? asset.assetId,
    supersededBy: supersededNow(asset) ? t.supersededBy : null,
    outputAssetId: t.outputAssetId ?? null,
    // The finished video, the stage of the timeline file itself, and whether
    // either makes the edit final: what Usage counts.
    output,
    ownsOutput,
    stage: asset.contentStage ?? null,
    final,
    arrivedAt: asset.drive?.createdAt ?? asset.createdAt ?? null,
    scannedAt: t.scannedAt ?? null,
    revisedAt: t.revisedAt ?? null,
    linkedAt: t.linkedAt ?? null,
    linkedByName: t.linkedByName ?? null,
    // 'same_folder' when it was attached on its own, so a person can be asked whether that was right.
    attachedBy: t.attachedBy ?? null,
    folderName: folderName(asset.folderId),
  };
}

/** Whether a timeline counts right now. Every version does, older ones included. */
export const counts = (asset) => isParsed(asset) && !gone(asset) && hasSources(asset);

// ── Usage ───────────────────────────────────────────────────────────────────

/**
 * Which version of an edit a timeline is, as a key two timelines share when
 * they are the same version: the XML and the EDL of one finished video, or one
 * export put in Drive twice. Otherwise every timeline is a version of its own.
 * With it, the finished video: v1 and v2 that both guessed the one video that
 * came back are two versions, and the video is the newer one's.
 */
function versionsOf(timelines) {
  const sumOf = (a) => a.drive?.sha256 || a.drive?.md5 || null;
  const newest = new Map();
  const videoOfSum = new Map();
  for (const a of [...timelines].sort((x, y) => arrivedAt(x) - arrivedAt(y))) {
    const video = a.timeline.outputAssetId;
    if (!video) continue;
    newest.set(video, a);
    if (sumOf(a)) videoOfSum.set(sumOf(a), video);
  }
  const videoOf = (a) => {
    const video = a.timeline.outputAssetId;
    if (!video) return videoOfSum.get(sumOf(a)) ?? null;
    // Not counted yet, a timeline is in no list here: it has the video if it would be the newest.
    const holder = newest.get(video);
    if (!holder || arrivedAt(a) > arrivedAt(holder)) return video;
    const [mine, latest] = [versionOf(a.displayName), versionOf(holder.displayName)];
    return a.timeline.outputManual || mine == null || latest == null || mine === latest ? video : null;
  };
  return {
    videoOf,
    keyOf: (a) => (videoOf(a) ? `video:${videoOf(a)}` : sumOf(a) ? `file:${sumOf(a)}` : `timeline:${a.assetId}`),
  };
}

/**
 * Every source the counted timelines use: assetId → [{ timeline, version,
 * output, final, ranges, rangeKnown, method }]. Worked out afresh; nothing stored.
 */
export function usageIndex({ rows = allAssets() } = {}) {
  const index = new Map();
  const { keyOf, of } = standings(rows);
  for (const { asset } of timelineRows(rows)) {
    if (!counts(asset)) continue;
    const { refs } = matchTimeline(asset, { rows });
    const { output, ownsOutput, final } = of(asset);
    for (const r of refs) {
      if (r.status !== 'matched') continue;
      const list = index.get(r.sourceAssetId) ?? [];
      let use = list.find((u) => u.timelineAssetId === asset.assetId);
      if (!use) {
        use = {
          timelineAssetId: asset.assetId, timelineName: asset.displayName, kind: asset.timeline.kind,
          versionKey: keyOf(asset), deliverableId: asset.timeline.deliverableId ?? asset.assetId,
          output: ownsOutput ? output : null, final,
          arrivedAt: asset.drive?.createdAt ?? asset.createdAt ?? null,
          ranges: [], rangeKnown: false, still: false, methods: [], rangeProblem: null,
        };
        list.push(use);
      }
      use.ranges = mergeRanges([...use.ranges, ...r.ranges]);
      use.rangeKnown = use.rangeKnown || r.rangeKnown;
      use.still = use.still || Boolean(r.still);
      if (!use.methods.includes(r.method)) use.methods.push(r.method);
      use.rangeProblem ??= r.rangeProblem ?? null;
      index.set(r.sourceAssetId, list);
    }
  }
  return index;
}

/**
 * One entry per version, its ranges merged: an edit cutting to the same moment
 * twice used it once. Newest first.
 */
function perVersion(uses) {
  const map = new Map();
  const newestFirst = [...uses].sort((a, b) => Date.parse(b.arrivedAt ?? 0) - Date.parse(a.arrivedAt ?? 0));
  for (const u of newestFirst) {
    const v = map.get(u.versionKey);
    if (!v) { map.set(u.versionKey, { ...u }); continue; }
    v.ranges = mergeRanges([...v.ranges, ...u.ranges]);
    v.rangeKnown = v.rangeKnown || u.rangeKnown;
    v.final = v.final || u.final;
    v.output ??= u.output;
  }
  return [...map.values()];
}

/** Coverage: stretches of the file, with how many versions use each, and how many final videos. */
export function coverage(versions) {
  const events = [];
  for (const d of versions) {
    const f = d.final ? 1 : 0;
    for (const [a, b] of d.ranges) { events.push([a, 1, f]); events.push([b, -1, -f]); }
  }
  events.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out = [];
  let level = 0;
  let finals = 0;
  let from = null;
  for (const [at, step, final] of events) {
    if (from != null && at > from && level > 0) {
      const last = out[out.length - 1];
      if (last && last.count === level && last.finals === finals && Math.abs(last.endSec - from) < 1e-6) last.endSec = round3(at);
      else out.push({ startSec: round3(from), endSec: round3(at), count: level, finals });
    }
    level += step;
    finals += final;
    from = at;
  }
  return out;
}

const overlap = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
const seconds = (segments) => round3(segments.reduce((t, s) => t + (s.endSec - s.startSec), 0));

/** Where each timeline stands among the versions of its edit: { no, of }. */
function versionNumbers(rows) {
  const edits = new Map();
  for (const { asset } of timelineRows(rows)) {
    if (!counts(asset)) continue;
    const id = asset.timeline.deliverableId ?? asset.assetId;
    edits.set(id, [...(edits.get(id) ?? []), asset]);
  }
  const out = new Map();
  for (const list of edits.values()) {
    list.sort((a, b) => arrivedAt(a) - arrivedAt(b) || a.assetId.localeCompare(b.assetId));
    list.forEach((a, i) => out.set(a.assetId, { no: i + 1, of: list.length }));
  }
  return out;
}

/** Everything the usage panel of one file shows. */
export function assetUsage(asset, { rows = allAssets(), index = null, numbers = versionNumbers(rows) } = {}) {
  const uses = (index ?? usageIndex({ rows })).get(asset.assetId) ?? [];
  const versions = perVersion(uses);
  const finals = versions.filter((v) => v.final);
  const segments = coverage(versions);
  const chapters = chaptersOf(asset).map((ch) => {
    const need = Math.min(CHAPTER_OVERLAP_SEC, (ch.endSec - ch.startSec) / 2);
    const users = versions.filter((d) => d.ranges.some(([a, b]) => overlap(a, b, ch.startSec, ch.endSec) >= need - 1e-9));
    return {
      id: ch.id, title: ch.title, startSec: ch.startSec, endSec: ch.endSec,
      usage: users.filter((u) => u.final).length, edits: users.length, clipDownloads: Number(ch.downloads ?? 0),
    };
  });

  // Used stretches no chapter covers: moments worth naming.
  const hot = [];
  for (const s of segments) {
    if (chapters.some((c) => overlap(s.startSec, s.endSec, c.startSec, c.endSec) > 0)) continue;
    const last = hot[hot.length - 1];
    if (last && s.startSec - last.endSec <= 1) {
      last.endSec = s.endSec;
      last.count = Math.max(last.count, s.count);
      last.finals = Math.max(last.finals, s.finals);
    } else hot.push({ ...s });
  }
  const hotZones = hot.filter((h) => h.endSec - h.startSec >= 1)
    .sort((a, b) => b.finals - a.finals || b.count - a.count || (b.endSec - b.startSec) - (a.endSec - a.startSec))
    .slice(0, 5);

  let linkDownloads = 0;
  for (const share of db.shares) {
    const entry = (share.manifest?.entries ?? []).find((e) => e.assetId === asset.assetId);
    linkDownloads += Number(entry?.downloads ?? 0);
  }

  return {
    assetId: asset.assetId,
    family: asset.family ?? null,
    still: isStill(asset),
    durationSec: asset.durationSec ?? null,
    // The two counts: final videos it is in, and versions of edits that used it.
    usage: finals.length,
    edits: versions.length,
    timelines: uses.length,
    editsWithoutRanges: isStill(asset) ? 0 : versions.filter((d) => !d.rangeKnown).length,
    finalSec: seconds(coverage(finals)),
    usedSec: seconds(segments),
    segments,
    peak: segments.reduce((m, s) => Math.max(m, s.count), 0),
    peakFinals: segments.reduce((m, s) => Math.max(m, s.finals), 0),
    chapters,
    hotZones,
    linkDownloads,
    /** Every version that used it, the final ones first, each group newest first. */
    versions: [...finals, ...versions.filter((v) => !v.final)].map((v) => ({
      versionKey: v.versionKey, timelineAssetId: v.timelineAssetId, timelineName: v.timelineName,
      kind: v.kind, kindLabel: KIND_LABEL[v.kind] ?? null, deliverableId: v.deliverableId,
      output: v.output, final: v.final, arrivedAt: v.arrivedAt,
      versionNo: numbers.get(v.timelineAssetId)?.no ?? 1, versionCount: numbers.get(v.timelineAssetId)?.of ?? 1,
      ranges: v.ranges, rangeKnown: v.rangeKnown, rangeProblem: v.rangeProblem, methods: v.methods,
    })),
  };
}

/** Library-wide: the most used files and chapters, most final videos first. One kind of file, when asked. */
export function topUsage({ rows = allAssets(), limit = 20, family = null } = {}) {
  const index = usageIndex({ rows });
  const numbers = versionNumbers(rows);
  const byId = new Map(rows.map((r) => [r.asset.assetId, r.asset]));
  const files = [];
  const chapters = [];
  for (const [assetId, uses] of index) {
    const asset = byId.get(assetId);
    if (!asset || (family && asset.family !== family)) continue;
    const u = assetUsage(asset, { rows, index, numbers });
    files.push({
      assetId, name: asset.displayName, family: asset.family, still: u.still, usage: u.usage, edits: u.edits,
      finalSec: u.finalSec, usedSec: u.usedSec, durationSec: asset.durationSec ?? null, timelines: uses.length,
    });
    for (const c of u.chapters) if (c.edits > 0) chapters.push({ assetId, fileName: asset.displayName, ...c });
  }
  files.sort((a, b) => b.usage - a.usage || b.edits - a.edits || b.usedSec - a.usedSec || a.name.localeCompare(b.name));
  chapters.sort((a, b) => b.usage - a.usage || b.edits - a.edits);
  return { files: files.slice(0, limit), chapters: chapters.slice(0, limit) };
}
