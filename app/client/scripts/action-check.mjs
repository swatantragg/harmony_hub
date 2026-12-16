import { JSDOM } from 'jsdom';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost:8101/', pretendToBeVisual: true,
});
for (const k of [
  'window', 'document', 'HTMLElement', 'Element', 'Node', 'MouseEvent', 'KeyboardEvent', 'Event',
  'localStorage', 'sessionStorage', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame',
  'cancelAnimationFrame', 'CSS', 'navigator', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement',
]) {
  if (dom.window[k] !== undefined) {
    try { globalThis[k] = dom.window[k]; }
    catch { Object.defineProperty(globalThis, k, { value: dom.window[k], configurable: true }); }
  }
}
globalThis.window.matchMedia = () => ({ matches: false, media: '', addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
dom.window.Element.prototype.scrollIntoView = function scrollIntoView() {};
dom.window.scrollTo = () => {};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;


const folder = (id, name, parentId = null) => ({
  _id: id, name, description: '', tags: [], driveFolderId: `d_${id}`, driveWebViewLink: null,
  parentId, parentName: null, subfolderCount: 0, songId: null, artistId: null, songTitle: null,
  artistName: null, createdByName: 'Tester', createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  assetCount: 0, totalBytes: 0, totalAssetCount: 9, totalBytesDeep: 5e7,
  byFamily: { Audio: 9 }, byStatus: { AVAILABLE: 9 }, needsAttention: 0,
});

const asset = {
  assetId: 'a1', displayName: 'track_1.wav', originalName: 'track_1.wav', description: '',
  type: 'Master Audio', family: 'Audio', format: 'WAV',
  drive: {
    fileId: 'f1', name: 'track_1.wav', parentId: null, driveId: null, path: 'Masters/track_1.wav',
    revisionId: null, sizeBytes: 5e6, md5: null, sha256: null, sha1: null, mimeType: 'audio/wav',
    webViewLink: null, thumbnailLink: null, trashed: false, googleNative: false,
    createdAt: null, modifiedAt: null, uploadedAt: new Date().toISOString(), durationSec: 120, dimensions: null,
  },
  availability: { status: 'AVAILABLE', lastCheckedAt: null, lastVerifiedAt: null, checkMethod: null, detail: null },
  versionGroupId: 'vg1', version: 'V1', isCurrent: true, supersedes: null, mimeType: 'audio/wav',
  durationSec: 120, dimensions: null, tags: [], uploadedBy: 'u1', uploadedByName: 'Tester',
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), renamedAt: null, deletedAt: null,
  songId: null, songTitle: null, folderId: 'fo1', folderName: 'Masters', folderTags: [],
  artistId: null, artistName: null, language: 'Hindi', mood: '', releaseDate: null, releaseYear: 2026,
  verificationStale: false, verificationAgeHours: 1,
};

const folderDetail = {
  ...folder('fo1', 'Masters'),
  breadcrumb: [{ _id: 'fo1', name: 'Masters' }],
  subfolders: [folder('fo3', '2024', 'fo1')],
  assetCount: 1, assets: [], assetsByFamily: {},
};

const foldersOnly = {
  ...folder('fo9', 'Releases'),
  breadcrumb: [{ _id: 'fo9', name: 'Releases' }],
  subfolders: [folder('fo3', '2024', 'fo9'), folder('fo4', '2025', 'fo9')],
  assetCount: 0, assets: [], assetsByFamily: {},
};

const FIXTURES = {
  '/assets/a1': null,
  '/folders/fo1': folderDetail,
  '/folders/fo9': foldersOnly,
  '/folders/lookup/options': [
    { _id: 'fo1', name: 'Masters', path: 'Masters', depth: 0, assetCount: 9 },
    { _id: 'fo2', name: 'Artwork', path: 'Artwork', depth: 0, assetCount: 3 },
    { _id: 'fo3', name: '2024', path: 'Masters / 2024', depth: 1, assetCount: 4 },
  ],
  '/folders/fo3/details': {
    type: 'Instrumental', contentStage: 'In Editing', shootDate: null, language: null, songId: null, songTitle: null, tags: ['Romantic'],
  },
  '/folders/fo1/details/preview': { files: 1, changes: 1, changesReplacing: 1, own: 1, ownFields: ['contentStage'] },
  '/folders': { data: [folder('fo1', 'Masters'), { ...folder('fo2', 'Artwork'), origin: 'DRIVE', awaitingReview: true }] },
  '/tags': { languages: ['Hindi'], moods: [], data: [], sections: [
    { group: 'Mood / theme', names: ['Romantic', 'Sad'], searchable: false, fileable: true },
    { group: 'Song', names: ['Aaona', 'Ankahee Baatein', 'Awargi', 'Beghar', 'Bemazaa', 'Chamkila Chand', 'Dil Se', 'Kabira', 'Zara Zara'], searchable: false, fileable: true },
    { group: 'Event', names: ['Zed Launch Week', 'NMACC Launch event'], searchable: false, fileable: true },
    { group: 'Artist', names: ['Raju Singh', 'Sonu Nigam', 'Hariharan'], searchable: false, fileable: true },
    { group: 'Custom', names: ['Old label'], searchable: false, fileable: false },
  ], categories: ['Mood / theme', 'Artist', 'Event', 'Recording', 'Custom'] },
  '/tags/export/types': { folders: 3, files: 12, types: [{ type: 'mp3', count: 7 }, { type: 'mp4', count: 4 }, { type: 'wav', count: 1 }] },
  '/tags/similar': { exact: null, suggestions: [] },
  '/tags/manage': {
    sections: [
      { group: 'Mood / theme', tags: [
        { _id: null, key: 'romantic', name: 'Romantic', group: 'Mood / theme', controlled: true, variants: ['Romantic'], fileCount: 5, folderCount: 0 },
        { _id: null, key: 'sad', name: 'Sad', group: 'Mood / theme', controlled: true, variants: ['Sad'], fileCount: 0, folderCount: 0 },
        { _id: null, key: 'party', name: 'Party', group: 'Mood / theme', controlled: true, variants: ['Party'], fileCount: 0, folderCount: 0 },
      ] },
      { group: 'Artist', tags: [
        { _id: null, key: 'raju', name: 'Raju', group: 'Artist', controlled: true, variants: ['Raju'], fileCount: 3, folderCount: 0 },
        { _id: null, key: 'sonu', name: 'Sonu', group: 'Artist', controlled: true, variants: ['Sonu'], fileCount: 0, folderCount: 2 },
      ] },
    ],
    totals: { tags: 5, inUse: 3, unused: 2 },
  },
  '/search/inventory': {
    q: 'dil', total: 5, gone: 2,
    families: [
      { key: 'Audio', label: 'Audio', count: 3, bytes: 3e7 },
      { key: 'Video', label: 'Video', count: 2, bytes: 9e7 },
      { key: 'Image', label: 'Images', count: 0, bytes: 0 },
      { key: 'Document', label: 'Documents', count: 0, bytes: 0 },
    ],
    types: {
      available: 2, expected: 4,
      rows: [
        { type: 'Master Audio', family: 'Audio', custom: false, count: 3, status: 'available' },
        { type: 'Reel - BTS/MV', family: 'Video', custom: false, count: 2, status: 'available' },
        { type: 'Song Cover', family: 'Image', custom: false, count: 0, status: 'missing' },
        { type: 'Lyrics', family: 'Document', custom: false, count: 0, status: 'missing' },
      ],
    },
    folders: {
      total: 2,
      data: [
        { _id: 'fo1', name: 'Dil Goongoonaye', path: '', tags: [], matchedBy: 'name', matchedFiles: 3, fileCount: 12, subfolderCount: 2, driveWebViewLink: null },
        { _id: 'fo3', name: 'Reels', path: 'Dil Goongoonaye > Promo', tags: [], matchedBy: 'files', matchedFiles: 2, fileCount: 2, subfolderCount: 0, driveWebViewLink: null },
      ],
    },
  },
  '/search/grouped': {
    groups: [{ key: 'Audio', label: 'Songs & audio', total: 1, hasMore: false, filterable: true, data: [] }],
    facets: {
      tags: [
        ['Romantic', 9], ['Dil Se', 8], ['Beghar', 7], ['Bemazaa', 6], ['Zara Zara', 5], ['Zed Launch Week', 5],
        ['Awargi', 4], ['Aaona', 3], ['Ankahee Baatein', 2], ['NMACC Launch event', 2], ['Chamkila Chand', 1],
        ['Kabira', 1], ['Sad', 1], ['Unfiled thing', 1], ['Raju Singh', 6],
      ].map(([value, count]) => ({ value, count })),
      year: [['2026', 5], ['2024', 3], ['2025', 1]].map(([value, count]) => ({ value, count })),
      artistTag: [['Raju Singh', 6], ['Sonu Nigam', 4], ['Hariharan', 2]].map(([value, count]) => ({ value, count })),
      family: [], type: [], availability: [], folder: [], artist: [], language: [], mood: [], review: [],
      contentStage: [{ value: 'Final approved assets', count: 2 }, { value: 'Not set', count: 3 }],
    },
    sort: 'relevance', total: 1, perSection: 12, q: 'dil',
    parsed: { groups: [['raju singh', 'sonu nigam'], ['event']] },
  },
  '/dashboard': { counts: { assets: 1, artists: 0, songs: 0, activeShares: 0, needsReview: 0, openFindings: 0 }, health: { totalBytes: 0 }, recent: [], artists: [], activity: [], canSeeStorage: false, greetingName: 'Test' },
  '/review/count': { newFiles: 0, changedFiles: 0, newFolders: 0, changedFolders: 0, files: 0, folders: 0, total: 0, driveUrl: null },
  '/notifications': { data: [], unread: 0, counts: {}, tabs: [{ key: 'all', label: 'All' }] },
  '/admin/activity': {
    data: [{
      _id: 'e1', userId: 'u1', userName: 'Tester', userRole: 'Admin', action: 'ASSET_UPLOAD',
      entity: 'asset', entityId: 'a1', label: 'track_1.wav', before: null, after: null, meta: null,
      ip: '10.0.0.1', timestamp: new Date().toISOString(),
    }],
    total: 1, page: 1, limit: 50, sort: 'newest', actions: ['ASSET_UPLOAD'],
    earliest: new Date().toISOString(),
  },
  '/admin/users': {
    data: [
      { _id: 'u1', name: 'Test Admin', email: 'a@x.co', role: 'Admin', status: 'active', lastLoginAt: null,
        createdAt: new Date().toISOString(), permissions: [], mustChangePassword: false, google: null,
        uploadCount: 12, activeShareCount: 2 },
      { _id: 'u2', name: 'Priya Nair', email: 'p@x.co', role: 'User', status: 'active', lastLoginAt: null,
        createdAt: new Date().toISOString(), permissions: [], mustChangePassword: true, google: null,
        uploadCount: 4, activeShareCount: 0 },
      { _id: 'u3', name: 'Old Account', email: 'o@x.co', role: 'User', status: 'suspended', lastLoginAt: null,
        createdAt: new Date().toISOString(), permissions: [], mustChangePassword: false, google: null,
        uploadCount: 0, activeShareCount: 0 },
    ],
    roles: ['Admin', 'User'],
    permissionMatrix: { Admin: ['admin:users'], User: [] },
    minPasswordLength: 8,
  },
  '/asset-types': { data: [
    { type: 'Master Audio', family: 'Audio', tier: 'WARM', custom: false },
    { type: 'Instrumental', family: 'Audio', tier: 'WARM', custom: false },
    { type: 'Banner Image', family: 'Image', tier: 'HOT', custom: false },
  ], families: ['Audio', 'Image'], builtinCount: 3, customCount: 0 },
};

FIXTURES['/assets/a1'] = asset;
// V6.4.0: every file's window asks for its usage, and the shell for timelines that arrived.
FIXTURES['/usage'] = {
  assetId: 'a1', family: 'Audio', still: false, durationSec: 120, usage: 0, edits: 0, timelines: 0, editsWithoutRanges: 0,
  finalSec: 0, usedSec: 0, segments: [], peak: 0, peakFinals: 0, chapters: [], hotZones: [], linkDownloads: 0, versions: [],
};
FIXTURES['/timelines'] = { data: [], total: 0, counts: {} };
const fromDrive = {
  ...asset, assetId: 'a2', displayName: 'dropped-in-drive.mp3', tags: ['Imported'],
  origin: 'DRIVE', reviewedAt: null, awaitingReview: true,
};
FIXTURES['/assets/a2'] = fromDrive;
const changedInDrive = {
  ...asset, assetId: 'a3', displayName: 'raag-master.wav', tags: ['Master'],
  awaitingReview: true, reviewReason: 'CHANGED',
  driveChanges: [{ kind: 'MOVED', from: 'Reels', to: 'Masters', at: new Date().toISOString() }],
};
FIXTURES['/assets/a3'] = changedInDrive;
const reviewQueue = {
  counts: { newFiles: 1, changedFiles: 1, newFolders: 0, changedFolders: 1, files: 2, folders: 1, total: 3 },
  files: { total: 2, page: 1, limit: 25, data: [{ ...changedInDrive }, { ...fromDrive, reviewReason: 'NEW' }] },
  folders: {
    total: 1,
    data: [{
      _id: 'fo2', name: 'Artwork 2026', description: '', tags: ['Cover'], parentId: null, parentName: null,
      driveWebViewLink: 'https://drive.google.com/drive/folders/d_fo2', createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(), assetCount: 3, awaitingReview: true, reviewReason: 'CHANGED',
      driveChanges: [{ kind: 'RENAMED', from: 'Artwork', to: 'Artwork 2026', at: new Date().toISOString() }],
    }],
  },
  sync: { lastFinishedAt: new Date().toISOString(), running: false, driveReady: true },
  driveUrl: 'https://drive.google.com/drive/folders/root',
};
FIXTURES['/review'] = reviewQueue;
FIXTURES['/songs'] = { data: [{ _id: 's1', title: 'Raag', artistName: 'Asha' }], total: 1 };
// The Song field lists the Songs page: releases, and tags in the Song section.
const dirEntry = (name, extra) => ({
  key: name.toLowerCase().replace(/[^a-z0-9]+/g, ''), name, tagged: false, release: false, releaseId: null,
  fileCount: 0, folderCount: 0, totalBytes: 0, byFamily: {}, ...extra,
});
FIXTURES['/directory/songs'] = { kind: 'songs', section: 'Song', total: 2, data: [
  dirEntry('Raag', { release: true, releaseId: 's1', fileCount: 2 }),
  dirEntry('Dil Se', { tagged: true, fileCount: 5 }),
] };
FIXTURES['/admin/storage/sync/history'] = {
  data: [{
    _id: 'sync_1', runId: 'run-1', startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(),
    durationMs: 1800, trigger: 'manual', mode: 'incremental', userId: 'u1', userName: 'Test Admin', error: null,
    counts: { foldersAdopted: 1, filesAdopted: 2, renamed: 1, refiled: 0, foldersRenamed: 0, foldersRefiled: 0, trashed: 0, missing: 0, restored: 0, contentChanged: 0 },
    changed: 4, review: null, scanned: null, itemsTotal: 4,
    items: [
      { entity: 'folder', kind: 'ADDED', id: 'fo2', name: 'Press Kit' },
      { entity: 'file', kind: 'ADDED', id: 'a2', name: 'dropped-in-drive.mp3', to: 'Press Kit', sizeBytes: 5e6 },
      { entity: 'file', kind: 'RENAMED', id: 'a1', name: 'track_1.wav', from: 'track.wav', to: 'track_1.wav' },
      { entity: 'file', kind: 'MOVED', id: 'a3', name: 'raag-master.wav', from: 'Reels', to: 'Masters' },
    ],
  }],
};
// Where a match found from another folder leads.
const artworkDetail = {
  ...folder('fo2', 'Artwork'), breadcrumb: [{ _id: 'fo2', name: 'Artwork' }], subfolders: [], assetCount: 0, assets: [], assetsByFamily: {},
};
FIXTURES['/folders/fo1/search'] = {
  q: 'sunset', folderId: 'fo1', parsed: null,
  inside: {
    total: 1,
    data: [{ ...asset, assetId: 'a9', displayName: 'sunset-master.wav', location: ['2024'] }],
    folders: [],
  },
  elsewhere: {
    total: 3, folderCount: 2,
    folders: [
      { folderId: 'fo2', name: 'Artwork', path: ['Artwork'], count: 2, nameMatch: false,
        matches: [{ assetId: 'a7', displayName: 'sunset-cover.jpg', family: 'Image' }, { assetId: 'a8', displayName: 'sunset-alt.jpg', family: 'Image' }] },
      { folderId: null, name: 'Top of the library', path: [], count: 1, nameMatch: false,
        matches: [{ assetId: 'a6', displayName: 'sunset-loose.mp3', family: 'Audio' }] },
    ],
  },
};
folderDetail.assets = [asset];
folderDetail.assetsByFamily = { Audio: [asset] };

// The top of the library, as GET /folders/root answers it: three folders and
// two loose files, so arranging them changes the order.
const rootFile = (id, name, sizeBytes, modifiedAt, family = 'Document', type = 'Credits / Metadata Sheet') => ({
  ...asset, assetId: id, displayName: name, family, type, folderId: null, folderName: null,
  drive: { ...asset.drive, fileId: `f_${id}`, name, sizeBytes, modifiedAt },
});
FIXTURES['/folders/root'] = {
  _id: 'root', name: 'Library',
  subfolders: [
    { ...folder('fo1', 'Masters'), totalAssetCount: 40, totalBytesDeep: 9e8 },
    { ...folder('fo2', 'Artwork'), origin: 'DRIVE', awaitingReview: true, totalAssetCount: 3, totalBytesDeep: 2e9 },
    { ...folder('fo7', 'Contracts'), totalAssetCount: 120, totalBytesDeep: 1e6 },
  ],
  assets: [
    rootFile('r1', 'Meghalaya expenses.xlsx', 17e3, '2026-11-02T08:00:00.000Z'),
    rootFile('r2', 'Brand book.pdf', 15.8e6, '2026-10-19T09:00:00.000Z'),
  ],
  assetCount: 2, totalBytes: 15.817e6, subfolderCount: 3, driveWebViewLink: 'https://drive.google.com/drive/folders/root',
};

const calls = [];
let syncPolls = 0;
// What GET /folders?review=pending answers — changed by the "New" button checks.
let pendingFolders = [];
globalThis.fetch = async (url, init = {}) => {
  const path = String(url).replace(/^.*\/api/, '').split('?')[0];
  calls.push({ method: init.method || 'GET', path, raw: String(url), body: init.body ? JSON.parse(init.body) : null });
  if (path === '/shares' && init.method === 'POST') {
    return new Response(JSON.stringify({
      _id: 'sh1', url: 'http://x/#/s/tok', audience: 'PUBLIC', audienceLabel: 'Open to all',
      expiresAt: new Date(Date.now() + 6e5).toISOString(), maxDownloads: 10, canDownload: true,
      target: 'FOLDER', fileCount: 9, recipients: [],
    }), { status: 201, headers: { 'content-type': 'application/json' } });
  }
  if (/^\/shares\/[^/]+$/.test(path) && init.method === 'PATCH') {
    const body = init.body ? JSON.parse(init.body) : {};
    const audience = body.audience ?? 'PUBLIC';
    return new Response(JSON.stringify({
      _id: path.split('/').pop(), url: 'http://x/#/s/tok9', audience, target: 'BUNDLE',
      audienceLabel: { PUBLIC: 'Open to all', EDITOR: 'Editor', RESTRICTED: 'Specific allocation' }[audience],
      expiresAt: new Date(Date.now() + 864e5).toISOString(), maxDownloads: body.maxDownloads ?? null, canDownload: body.canDownload ?? true,
      fileCount: 2, recipients: (body.allowedEmails ?? []).map((email, i) => ({ _id: `r${i}`, email, url: `http://x/#/s/r${i}`, revokedAt: null })),
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (path === '/folders' && /review=pending/.test(String(url))) {
    return new Response(JSON.stringify({ data: pendingFolders, total: pendingFolders.length }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (path === '/admin/storage/sync' && init.method === 'POST') {
    syncPolls = 0;
    return new Response(JSON.stringify({
      runId: 'run-1',
      state: { running: true, currentRunId: 'run-1', progress: { runId: 'run-1', phase: 'starting', startedAt: new Date().toISOString() } },
    }), { status: 202, headers: { 'content-type': 'application/json' } });
  }
  if (path === '/admin/storage/sync' && (init.method ?? 'GET') === 'GET') {
    syncPolls += 1;
    const running = syncPolls < 2;
    const counts = {
      foldersAdopted: 1, filesAdopted: 2, renamed: 1, refiled: 0, foldersRenamed: 0, foldersRefiled: 0,
      trashed: 0, missing: 0, restored: 0, contentChanged: 0,
    };
    return new Response(JSON.stringify({
      running, currentRunId: running ? 'run-1' : null, lastFinishedRunId: running ? 'run-0' : 'run-1',
      lastError: null, lastSyncedAt: new Date().toISOString(), intervalSec: 120,
      progress: running ? { runId: 'run-1', phase: 'walking', files: 3400, folders: 1240, startedAt: new Date().toISOString() } : null,
      lastSummary: running ? null : {
        runId: 'run-1', mode: 'incremental', changed: 4, adopted: 3, durationMs: 1800, counts,
        review: { files: 3, folders: 1, changedFiles: 1, changedFolders: 0 },
      },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (path === '/review/done' && init.method === 'POST') {
    const body = JSON.parse(init.body);
    return new Response(JSON.stringify({
      ok: true,
      reviewed: { files: body.assetIds?.length ?? 0, folders: body.folderIds?.length ?? 0 },
      counts: reviewQueue.counts,
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (path === '/tags/sections' && init.method === 'POST') {
    const body = JSON.parse(init.body);
    // Like the server: a name near a section there is is asked about, the same one names it.
    if (body.name.toLowerCase() === 'format' && !body.force) {
      return new Response(JSON.stringify({
        type: 'https://gcloud.internal/problems/similar-section-exists', title: 'A similar section exists', status: 409,
        detail: '“Format” looks like “Media Format”.', suggestions: ['Media Format'],
      }), { status: 409, headers: { 'content-type': 'application/problem+json' } });
    }
    if (body.name.toLowerCase() === 'event') {
      return new Response(JSON.stringify({
        type: 'https://gcloud.internal/problems/section-exists', title: 'That section exists', status: 409,
        detail: 'There is already a section called “Event”.', section: 'Event',
      }), { status: 409, headers: { 'content-type': 'application/problem+json' } });
    }
    return new Response(JSON.stringify({ _id: 'section_1', name: body.name, group: body.name }), { status: 201, headers: { 'content-type': 'application/json' } });
  }
  if (/^\/tags\/manage\/[^/]+\/section$/.test(path) && init.method === 'PATCH') {
    const body = JSON.parse(init.body);
    return new Response(JSON.stringify({ name: 'Romantic', from: 'Mood / theme', to: body.group, moved: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (path === '/assets/durations' && init.method === 'POST') {
    const body = JSON.parse(init.body);
    return new Response(JSON.stringify({ durations: Object.fromEntries(body.assetIds.map((id) => [id, 95])) }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (path.endsWith('/assets') && init.method === 'POST') {
    return new Response(JSON.stringify({ ok: true, moved: 1, failed: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  const key = Object.keys(FIXTURES).sort((a, b) => b.length - a.length)
    .find((k) => path === k || path.startsWith(`${k}/`));
  return new Response(JSON.stringify(key ? FIXTURES[key] : { data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
};


const server = await createServer({
  root: new URL('..', import.meta.url).pathname,
  plugins: [react()],
  server: { middlewareMode: true },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true, include: [] },
});

const failures = [];
const errors = [];
const origError = console.error;
console.error = (...a) => { errors.push(a.map(String).join(' ')); };

const React = (await import('react')).default;
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { MemoryRouter, Routes, Route, useLocation } = await import('react-router');
/** Writes the router's location onto <body>, so a check can see where a click went. */
function Where() {
  const at = useLocation();
  document.body.dataset.where = `${at.pathname}${at.search}`;
  return null;
}
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { FolderList, FolderDetail } = await server.ssrLoadModule('/src/features/folders/Folders.tsx');
const { AssetDrawer } = await server.ssrLoadModule('/src/features/assets/AssetDrawer.tsx');
const { Users } = await server.ssrLoadModule('/src/features/admin/Users.tsx');
const { ActivityLog } = await server.ssrLoadModule('/src/features/admin/ActivityLog.tsx');
const { AssetList } = await server.ssrLoadModule('/src/features/assets/AssetCard.tsx');
const { Review } = await server.ssrLoadModule('/src/features/review/Review.tsx');
const { EditMetadataDialog } = await server.ssrLoadModule('/src/features/assets/EditMetadataDialog.tsx');
const { SyncDock } = await server.ssrLoadModule('/src/components/SyncDock.tsx');
const { SyncHistoryPanel } = await server.ssrLoadModule('/src/components/SyncHistory.tsx');
const { useDriveSync, useSyncStore } = await server.ssrLoadModule('/src/lib/sync.ts');
const { ToastHost } = await server.ssrLoadModule('/src/components/ui.tsx');
const { useSession } = await server.ssrLoadModule('/src/app/session.ts');
const { ManageTags } = await server.ssrLoadModule('/src/features/admin/ManageTags.tsx');
const { Dashboard } = await server.ssrLoadModule('/src/features/home/Dashboard.tsx');
const { Shell } = await server.ssrLoadModule('/src/components/Shell.tsx');
const { BUILD_TAG } = await server.ssrLoadModule('/src/lib/version.ts');
const { useTheme } = await server.ssrLoadModule('/src/app/theme.ts');
const { TagPicker } = await server.ssrLoadModule('/src/features/tagging/TagPicker.tsx');

useSession.setState({
  loading: false,
  user: {
    _id: 'u1', name: 'Test Admin', email: 't@x.co', role: 'Admin', status: 'active',
    lastLoginAt: null, mustChangePassword: false,
    permissions: ['asset:read', 'asset:upload', 'asset:edit', 'asset:rename', 'asset:delete', 'share:create'],
  },
});

const el = React.createElement;
const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });

let root = null;
const mount = async (element, path = '/') => {
  if (root) { await act(async () => { root.unmount(); }); }
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root'));
  await act(async () => {
    root.render(el(QueryClientProvider, { client: qc }, el(ToastHost, null,
      el(MemoryRouter, { initialEntries: [path] }, el(Where), el(Routes, null, el(Route, { path: '/folders/:id', element }), el(Route, { path: '/', element }))))));
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
};

const press = async (node, what) => {
  if (!node) { failures.push(`nothing to press: ${what}`); throw new Error(`missing element: ${what}`); }
  await act(async () => {
    node.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  });
  await act(async () => {
    node.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    node.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
};

const menuItem = (label) => [...document.querySelectorAll('.row-menu-item')].find((b) => b.textContent.trim() === label);
const footBtn = (re) => [...document.querySelectorAll('.modal-foot .btn')].find((b) => re.test(b.textContent));
/** Shuts whichever ⋮ menu is open, by pressing its trigger again. */
const escapeMenu = async () => {
  const open = document.querySelector('[aria-expanded="true"].row-menu-trigger, [aria-expanded="true"].drawer-menu-trigger');
  if (open) await press(open, 'close the menu');
};
const rowNamed = (name) => [...document.querySelectorAll('.row-item')].find((r) => r.querySelector('.row-title')?.textContent === name);
const modalTitle = () => document.querySelector('.modal .t-h2')?.textContent ?? '';

const check = (name, ok, detail = '') => {
  if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${ok || !detail ? '' : `  (${detail})`}`);
};


console.log('\nFolder list');
localStorage.removeItem('gcloud.arrange.folders');
localStorage.removeItem('gcloud.arrange.files');
await mount(el(FolderList));
const rowTitles = () => [...document.querySelectorAll('.row-item .row-title')].map((t) => t.textContent);
const fileNames = () => [...document.querySelectorAll('.tbl tbody tr')].map((r) => r.querySelector('.asset-name, .row-title, td')?.textContent ?? '');
check('the page is the top of the library: its folders', rowTitles().length === 3, rowTitles().join(' | '));
check('it asks the server for the top of the library', calls.some((c) => c.path === '/folders/root'));
check('folders start A to Z, numbers and case as Drive sorts them', rowTitles().join() === 'Artwork,Contracts,Masters', rowTitles().join());
check('and the files beside them are listed too', /Files at the top level/.test(document.querySelector('.page')?.textContent ?? '')
  && document.querySelectorAll('.tbl tbody tr').length === 2);
check('a folder row counts everything inside it, subfolders included',
  /40 files/.test(rowNamed('Masters')?.querySelector('.row-meta')?.textContent ?? ''), rowNamed('Masters')?.querySelector('.row-meta')?.textContent);
const arrangeTrigger = (kind) => document.querySelector(`[aria-label="Arrange ${kind}"].select-trigger`);
const pickOption = async (label) => {
  const option = [...document.querySelectorAll('.select-menu .select-option')]
    .find((o) => o.querySelector('.select-option-label')?.textContent === label);
  await press(option, label);
};
check('folders can be arranged', !!arrangeTrigger('folders'));
check('and so can files', !!arrangeTrigger('files'));
await press(arrangeTrigger('folders'), 'arrange folders');
const folderChoices = [...document.querySelectorAll('.select-menu .select-option-label')].map((o) => o.textContent);
check('the folder choices are the ones asked for',
  ['Name — A to Z', 'Name — Z to A', 'Biggest first', 'Smallest first', 'Most files first', 'Fewest files first'].every((l) => folderChoices.includes(l)),
  folderChoices.join(' | '));
await pickOption('Name — Z to A');
check('Z to A reverses them', rowTitles().join() === 'Masters,Contracts,Artwork', rowTitles().join());
await press(arrangeTrigger('folders'), 'arrange folders');
await pickOption('Biggest first');
check('biggest first goes by everything inside', rowTitles().join() === 'Artwork,Masters,Contracts', rowTitles().join());
await press(arrangeTrigger('folders'), 'arrange folders');
await pickOption('Most files first');
check('most files first counts files all the way down', rowTitles().join() === 'Contracts,Masters,Artwork', rowTitles().join());
check('the choice is remembered on this device', localStorage.getItem('gcloud.arrange.folders') === 'files');
const firstFile = () => document.querySelector('.tbl tbody tr')?.textContent ?? '';
check('files start A to Z', /Brand book\.pdf/.test(firstFile()), firstFile().slice(0, 60));
await press(arrangeTrigger('files'), 'arrange files');
const fileChoices = [...document.querySelectorAll('.select-menu .select-option-label')].map((o) => o.textContent);
check('the file choices include size and date',
  ['Name — A to Z', 'Name — Z to A', 'Biggest first', 'Smallest first', 'Newest first', 'Oldest first'].every((l) => fileChoices.includes(l)),
  fileChoices.join(' | '));
await pickOption('Smallest first');
check('smallest first puts the spreadsheet on top', /Meghalaya expenses\.xlsx/.test(firstFile()), firstFile().slice(0, 60));
await press(arrangeTrigger('files'), 'arrange files');
await pickOption('Newest first');
check('newest first goes by when it last changed in Drive', /Meghalaya expenses\.xlsx/.test(firstFile()), firstFile().slice(0, 60));
await press(arrangeTrigger('files'), 'arrange files');
await pickOption('Name — A to Z');
await mount(el(FolderList));
check('a remounted page keeps the arrangement', rowTitles().join() === 'Contracts,Masters,Artwork', rowTitles().join());
localStorage.removeItem('gcloud.arrange.folders');
await mount(el(FolderList));

await press(rowNamed('Masters').querySelector('.row-menu-trigger'), 'folder menu trigger');
const entries = [...document.querySelectorAll('.row-menu-item')].map((b) => b.textContent.trim());
check('the menu opens with all five verbs', entries.length === 5, entries.join(', '));
check('one of them downloads the folder’s tags', entries.includes('Download tags (Excel)'), entries.join(', '));
check('Share is not in the menu any more', !entries.includes('Share folder'), entries.join(', '));
await escapeMenu();

// SK-V6.3.0: Share is a button beside the ⋮.
const shareEntry = rowNamed('Masters').querySelector('.row-share-trigger');
check('Share sits beside the ⋮, before it',
  !!shareEntry && shareEntry.nextElementSibling?.classList.contains('row-menu-trigger'), shareEntry?.outerHTML.slice(0, 80));
check('Share is offered on a folder whose files are all in subfolders', shareEntry && shareEntry.getAttribute('aria-disabled') !== 'true');

await press(shareEntry, 'Share folder');
check('pressing Share opens the share dialog', /Share this folder/.test(modalTitle()), modalTitle());

await press(footBtn(/Create link/), 'Create link');
const posted = calls.find((c) => c.path === '/shares' && c.method === 'POST');
check('a link is requested for this folder',
  posted?.body?.target === 'FOLDER' && posted?.body?.targetId === 'fo1', JSON.stringify(posted?.body));
check('the created link is shown back', !!document.querySelector('.modal .input.mono'));
await press(footBtn(/Done/), 'Done');
check('the dialog closes', !document.querySelector('.scrim'));
check('the page scrolls again once the last overlay closes', document.body.style.overflow === '');

console.log('\nMoving a folder');
await press(rowNamed('Masters').querySelector('.row-menu-trigger'), 'folder menu trigger');
await press(menuItem('Move folder'), 'Move folder');
check('pressing Move opens the move dialog', /Move “Masters”/.test(modalTitle()), modalTitle());

const destinations = [...document.querySelectorAll('.move-option .row-title')].map((s) => s.textContent);
check('the folder itself and its subtree are not offered as destinations',
  !destinations.includes('Masters') && !destinations.includes('2024'), destinations.join(', '));
check('a sibling is offered', destinations.includes('Artwork'), destinations.join(', '));
const moveSearch = document.querySelector('.modal input[aria-label="Search folders"]');
await act(async () => {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
  setter.call(moveSearch, 'art');
  moveSearch.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
});
const found = [...document.querySelectorAll('.move-option .row-title')].map((t) => t.textContent);
check('the destinations can be searched', found.join() === 'Library root,Artwork', found.join(', '));

await press([...document.querySelectorAll('.move-option')].find((b) => /Artwork/.test(b.textContent)), 'Artwork');
const moveBtn = footBtn(/Move here/);
check('Move here is enabled once a different destination is picked', moveBtn && !moveBtn.disabled);
await press(moveBtn, 'Move here');
const patched = calls.find((c) => c.method === 'PATCH' && c.path === '/folders/fo1');
check('the move is sent as a re-parent', patched?.body?.parentId === 'fo2', JSON.stringify(patched?.body));
check('the dialog closes on success', !document.querySelector('.scrim'));


console.log('\nFile list');
await mount(el(AssetList, { assets: [asset], onOpen: () => { failures.push('the row opened its drawer instead of running the menu entry'); } }));
await press(document.querySelector('.tbl .row-menu-trigger'), 'file menu trigger');
const fileEntries = [...document.querySelectorAll('.row-menu-item')].map((b) => b.textContent.trim());
check('the file menu opens with Drive first, then Edit file and the other verbs',
  fileEntries.join(' | ') === 'Open in Drive | Show in Drive folder | Edit file | Move to folder | Rename | Delete',
  fileEntries.join(', '));
check('and no separate Edit details entry', !fileEntries.some((t) => /Edit details/.test(t)));
check('no Download for somebody who may not download', !fileEntries.includes('Download'));

await press(menuItem('Edit file'), 'Edit file');
check('Edit file opens the details editor', modalTitle() === 'Edit file details', modalTitle());
const editText = document.querySelector('.modal')?.textContent ?? '';
for (const field of ['File name', 'Content type', 'Content stage', 'Shoot date', 'Remarks', 'Song', 'Description']) {
  check(`it has ${field}`, editText.includes(field));
}
await press([...document.querySelectorAll('.modal-foot .btn')].find((b) => /Cancel/.test(b.textContent)), 'Cancel');
await press(document.querySelector('.tbl .row-menu-trigger'), 'file menu trigger');

await press(menuItem('Move to folder'), 'Move to folder');
check('pressing Move opens the move dialog', /Move “track_1.wav”/.test(modalTitle()), modalTitle());
await press([...document.querySelectorAll('.move-option')].find((b) => /Library root/.test(b.textContent)), 'Library root');
await press(footBtn(/Move here/), 'Move here');
const assetMove = calls.find((c) => c.method === 'POST' && c.path === '/folders/none/assets');
check('the file is moved back to the root', assetMove?.body?.assetIds?.[0] === 'a1', JSON.stringify(assetMove?.body));

const fileShare = document.querySelector('.tbl .row-actions .row-share-trigger');
check('a file’s Share sits beside its ⋮', !!fileShare && fileShare.nextElementSibling?.classList.contains('row-menu-trigger'));
await press(fileShare, 'Share file');
check('pressing Share opens the share dialog, not the file', /Share outside/.test(modalTitle()), modalTitle());
await press(document.querySelector('.modal-head .btn-icon'), 'close');
check('the dialog closes', !document.querySelector('.scrim'));

console.log('\nFile drawer');
let drawerClosed = 0;
await mount(el(AssetDrawer, { assetId: 'a1', onClose: () => { drawerClosed += 1; } }));
check('the drawer opens', !!document.querySelector('.drawer'));
check('no row of buttons along the bottom any more', !document.querySelector('.drawer-foot'));
const drawerClose = document.querySelector('.drawer .drawer-close');
check('the close button is its own, red, button', !!drawerClose && drawerClose.getAttribute('aria-label') === 'Close');
const drawerMenu = document.querySelector('.drawer .drawer-menu-trigger');
check('one Actions menu at the top right', !!drawerMenu && /Actions/.test(drawerMenu.textContent));
await press(drawerMenu, 'drawer Actions');
const drawerEntries = [...document.querySelectorAll('.row-menu-item')].map((b) => b.textContent.trim());
check('the Actions menu has Drive first, and every verb once',
  drawerEntries[0] === 'Open in Drive'
  && ['Show in Drive folder', 'Go to its folder here', 'Edit file', 'Move to folder', 'Rename', 'Delete']
    .every((l) => drawerEntries.filter((e) => e === l).length === 1),
  drawerEntries.join(', '));
check('and no second way to say the same thing',
  !drawerEntries.some((t) => /^(Drive folder|Open folder|Open in Google Drive|Edit details)$/.test(t)), drawerEntries.join(', '));
check('Share is not in the Actions menu', !drawerEntries.includes('Share file'), drawerEntries.join(', '));
await escapeMenu();
const drawerShare = document.querySelector('.drawer .drawer-head-actions .share-trigger');
check('the drawer offers Share beside Actions', !!drawerShare && drawerShare.getAttribute('aria-disabled') !== 'true'
  && drawerShare.nextElementSibling?.classList.contains('drawer-menu-trigger'));
await press(drawerShare, 'drawer Share');
check('the share dialog opens over the drawer', /Share outside/.test(modalTitle()), modalTitle());
check('the drawer is still behind it', !!document.querySelector('.drawer'));
await press(document.querySelector('.modal-head .btn-icon'), 'close the dialog');
check('closing the dialog leaves the drawer open', !document.querySelector('.scrim') && !!document.querySelector('.drawer'));
check('the page stays locked while the drawer is up', document.body.style.overflow === 'hidden');
const escape = () => act(async () => { document.body.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
await press(document.querySelector('.drawer .share-trigger'), 'drawer Share');
await escape();
check('Escape closes only the dialog on top, not the file window under it', !document.querySelector('.scrim') && drawerClosed === 0, String(drawerClosed));
await escape();
check('a second Escape closes the file window', drawerClosed === 1, String(drawerClosed));
await press(document.querySelector('.drawer .drawer-menu-trigger'), 'drawer Actions');
const drawerMove = menuItem('Move to folder');
check('the drawer offers Move, as the folder screens promise it does', !!drawerMove);
await press(drawerMove, 'drawer Move');
check('the move dialog opens over the drawer', /Move “track_1.wav”/.test(modalTitle()), modalTitle());
await press(footBtn(/Cancel/), 'Cancel');

console.log('\nFolder detail');
await mount(el(FolderDetail), '/folders/fo1');
check('the folder page renders', /Masters/.test(document.querySelector('.t-h1')?.textContent ?? ''));
const headerShare = document.querySelector('.share-trigger');
check('the folder page has Share beside its ⋮', !!headerShare && headerShare.nextElementSibling?.classList.contains('row-menu-trigger'));
await press(headerShare, 'Share folder');
check('Share works from the folder page too', /Share this folder/.test(modalTitle()), modalTitle());
await press(document.querySelector('.modal-head .btn-icon'), 'close');
const tabLabels = () => [...document.querySelectorAll('.tab')].map((t) => t.textContent.trim());
const tabNamed = (name) => [...document.querySelectorAll('.tab')].find((t) => t.textContent.startsWith(name));
check('the tabs read All, Folders, then the file kinds',
  tabLabels().join('|') === 'All2|Folders1|Audio1', tabLabels().join(' | '));
check('All shows the folder as Drive does: its folders', !!rowNamed('2024'));
check('then its files', !!document.querySelector('.tbl tbody tr'));
check('folders come before files',
  !!rowNamed('2024') && !!document.querySelector('.tbl')
  && (rowNamed('2024').compareDocumentPosition(document.querySelector('.tbl')) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING) > 0);
check('each list has its own arrange control', !!arrangeTrigger('folders') && !!arrangeTrigger('files'));
await press(tabNamed('Folders'), 'Folders tab');
check('the Folders tab lists the folders inside this one', !!rowNamed('2024'));
check('exactly the one subfolder is listed', document.querySelectorAll('.rows .row-item').length === 1);
check('the file table gives way to the folder list', !document.querySelector('.tbl tbody tr'));
const subRow = rowNamed('2024');
check('the subfolder row carries its own menu', !!subRow?.querySelector('.row-menu-trigger'));
await press(subRow.querySelector('.row-menu-trigger'), 'subfolder menu trigger');
await press(menuItem('Move folder'), 'Move folder');
check('a subfolder can be moved from inside its parent', /Move “2024”/.test(modalTitle()), modalTitle());
await press(footBtn(/Cancel/), 'Cancel');
console.log('\nA folder holding only folders');
await mount(el(FolderDetail), '/folders/fo9');
check('it is not called empty', !document.querySelector('.empty'));
check('the only tab offered is Folders',
  [...document.querySelectorAll('.tab')].map((t) => t.textContent.trim()).join('|') === 'Folders2',
  [...document.querySelectorAll('.tab')].map((t) => t.textContent.trim()).join(' | '));
check('it lands on that tab rather than on a selection it does not offer',
  !!rowNamed('2024') && !!rowNamed('2025'));
await press(arrangeTrigger('folders'), 'arrange subfolders');
await pickOption('Name — Z to A');
check('the folders inside a folder can be arranged too', rowTitles().join() === '2025,2024', rowTitles().join());
await press(arrangeTrigger('folders'), 'arrange subfolders');
await pickOption('Name — A to Z');

console.log('\nNew from Drive');
await mount(el(AssetList, { assets: [asset, fromDrive], onOpen: () => {} }));
const badgeRows = [...document.querySelectorAll('.tbl tbody tr')].map((r) => Boolean(r.querySelector('.new-badge')));
check('only the file added straight to Drive carries the New badge', badgeRows.join() === 'false,true', badgeRows.join());
await mount(el(AssetDrawer, { assetId: 'a2', onClose: () => {} }));
check('its drawer says it was added in Drive', /added in Google Drive/.test(document.querySelector('.drawer')?.textContent ?? ''));
await press([...document.querySelectorAll('.drawer .btn')].find((b) => /mark reviewed/i.test(b.textContent)), 'mark reviewed');
const reviewed = calls.find((c) => c.method === 'POST' && c.path === '/assets/review');
check('Looks right sends it to be marked reviewed', reviewed?.body?.assetIds?.join() === 'a2', JSON.stringify(reviewed?.body));
await mount(el(FolderList));
check('a folder added straight to Drive is badged in the list',
  !!rowNamed('Artwork')?.querySelector('.new-badge') && !rowNamed('Masters')?.querySelector('.new-badge'));
const pill = () => document.querySelector('.new-pill');
const pillTip = () => document.querySelector('.tip-bubble')?.textContent ?? '';
check('with nothing new from Drive, New is grey', !!pill() && !pill().classList.contains('on') && pill().getAttribute('aria-disabled') === 'true');
check('and says what it would mean', /Nothing to review from Google Drive/.test(pillTip()), pillTip());
await press(pill(), 'grey New');
check('a tap on the grey New shows that explanation', !!document.querySelector('.tip.open'));
check('and goes nowhere', document.body.dataset.where === '/', document.body.dataset.where);

pendingFolders = [{ ...folder('fo2', 'Artwork'), origin: 'DRIVE', awaitingReview: true }];
qc.removeQueries({ queryKey: ['folders'] });
await mount(el(FolderList));
check('one folder new from Drive lights New up, with its count',
  pill()?.classList.contains('on') && pill()?.querySelector('.new-pill-count')?.textContent === '1');
check('the lit New says it opens that folder', /Click to open it/.test(pillTip()), pillTip());
await press(pill(), 'lit New');
check('pressing it opens the new folder', document.body.dataset.where === '/folders/fo2', document.body.dataset.where);

pendingFolders = [
  { ...folder('fo2', 'Artwork'), origin: 'DRIVE', awaitingReview: true },
  { ...folder('fo5', 'Stems'), origin: 'DRIVE', awaitingReview: true },
];
qc.removeQueries({ queryKey: ['folders'] });
await mount(el(FolderList));
await press(pill(), 'lit New');
check('with several, it lists them instead', document.body.dataset.where === '/?review=pending', document.body.dataset.where);
check('the list is the pending folders only', calls.some((c) => c.path === '/folders' && /review=pending/.test(c.raw)));
check('and the page says so', /Only folders waiting for review/.test(document.querySelector('.page')?.textContent ?? ''));
await press(pill(), 'New again');
check('pressing New again shows every folder', document.body.dataset.where === '/', document.body.dataset.where);
pendingFolders = [];
qc.removeQueries({ queryKey: ['folders'] });

console.log('\nTagging a folder, and where the tags go');
await mount(el(FolderDetail), '/folders/fo1');
await press(document.querySelector('.page-head, .spread')?.querySelector('.row-menu-trigger')
  ?? document.querySelector('.row-menu-trigger'), 'folder page menu trigger');
await press(menuItem('Edit folder'), 'Edit folder');
// The tag picker's A–Z / Z–A is a pair of radios too; these are the scope's.
const scopeChoices = () => [...document.querySelectorAll('.modal [role="radio"]')].filter((c) => !c.closest('.tag-order'));
check('the edit dialog asks where the tags go',
  scopeChoices().map((c) => c.querySelector('.label')?.textContent).join(' | ') === 'Only this folder | This folder and the 1 file in it',
  scopeChoices().map((c) => c.querySelector('.label')?.textContent).join(' | '));
check('its files too, unless told otherwise', scopeChoices()[1]?.getAttribute('aria-checked') === 'true');
check('with nothing changed yet, nothing goes to them', /Nothing changes on the files until/.test(document.querySelector('.modal .bulk-verdict')?.textContent ?? ''));
const inFolderDialog = (label) => document.querySelector(`.modal [aria-label="${label}"].select-trigger`);
check('Edit folder has the details a file has',
  ['Content type', 'Content stage', 'Song'].every((l) => !!inFolderDialog(l)) && !!document.querySelector('.modal #folder-shoot-date') && !!document.querySelector('.modal input[aria-label="Language"]'));
check('none of them required', !document.querySelector('.modal .req-mark'));
check('and not set on this folder', /Not set/.test(inFolderDialog('Content stage')?.textContent ?? '') && /Not set/.test(inFolderDialog('Content type')?.textContent ?? ''));
const pickIn = async (label, option) => {
  await press(inFolderDialog(label), label);
  await press([...document.querySelectorAll('.select-menu .select-option')].find((o) => o.querySelector('.select-option-label')?.textContent === option), option);
};
await pickIn('Content stage', 'Edited');
await act(async () => { await new Promise((r) => setTimeout(r, 320)); });
check('what saving would do is asked first', calls.some((c) => c.method === 'POST' && c.path === '/folders/fo1/details/preview' && c.body?.contentStage === 'Edited' && c.body?.tagScope === 'files'));
check('and said', /Edited\s*changes 1 of the 1 file/.test(document.querySelector('.modal .bulk-verdict')?.textContent ?? ''), document.querySelector('.modal .bulk-verdict')?.textContent);
const replaceBox = () => document.querySelector('.modal label input[type="checkbox"]');
check('a file with a stage of its own is pointed out, and left alone unless ticked',
  /Replace 1 file’s own content stage too/.test(replaceBox()?.closest('label')?.textContent ?? '') && replaceBox()?.checked === false,
  replaceBox()?.closest('label')?.textContent);
await press(footBtn(/Save changes/), 'Save changes');
const stageOnly = [...calls].reverse().find((c) => c.method === 'PATCH' && c.path === '/folders/fo1');
check('saving sends the one detail changed, to the files, and no tags',
  stageOnly?.body?.contentStage === 'Edited' && stageOnly.body.tagScope === 'files' && stageOnly.body.replaceDetails === false && !('tags' in stageOnly.body) && !('type' in stageOnly.body),
  JSON.stringify(stageOnly?.body));

await mount(el(FolderDetail), '/folders/fo1');
await press(document.querySelector('.page-head, .spread')?.querySelector('.row-menu-trigger')
  ?? document.querySelector('.row-menu-trigger'), 'folder page menu trigger');
await press(menuItem('Edit folder'), 'Edit folder');
await act(async () => {
  const input = document.querySelector('.modal input.input');
  Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, 'Masters 2');
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
});
await press(footBtn(/Save changes/), 'Save changes');
const nameOnly = [...calls].reverse().find((c) => c.method === 'PATCH' && c.path === '/folders/fo1');
check('a change of name alone sends nothing to the files',
  nameOnly?.body?.name === 'Masters 2' && !['tagScope', 'tags', 'contentStage', 'type'].some((k) => k in nameOnly.body), JSON.stringify(nameOnly?.body));

await mount(el(FolderDetail), '/folders/fo1');
await press(document.querySelector('.page-head, .spread')?.querySelector('.row-menu-trigger')
  ?? document.querySelector('.row-menu-trigger'), 'folder page menu trigger');
await press(menuItem('Edit folder'), 'Edit folder');
await press(scopeChoices()[1], 'folder and its file');
await press([...document.querySelectorAll('.modal button.chip')].find((b) => b.textContent.trim() === 'Romantic'), 'Romantic');
check('choosing the files says what each one gets',
  /Each of the 1 file gets\s*Romantic/.test(document.querySelector('.modal .bulk-verdict')?.textContent ?? ''),
  document.querySelector('.modal .bulk-verdict')?.textContent);
const folderRemarks = document.querySelector('.modal #folder-remarks');
check('Edit folder has Remarks too', !!folderRemarks && /Remarks/.test(document.querySelector('.modal')?.textContent ?? ''));
await act(async () => {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set;
  setter.call(folderRemarks, 'Sent to the label on 3 Dec');
  folderRemarks.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
});
await press(footBtn(/Save changes/), 'Save changes');
const folderPatch = [...calls].reverse().find((c) => c.method === 'PATCH' && c.path === '/folders/fo1');
check('the save carries the choice', folderPatch?.body?.tagScope === 'files', JSON.stringify(folderPatch?.body));
check('and the remarks', folderPatch?.body?.remarks === 'Sent to the label on 3 Dec', JSON.stringify(folderPatch?.body));

folderDetail.remarks = 'Sent to the label on 3 Dec';
await mount(el(FolderDetail), '/folders/fo1');
check('a folder that sets nothing does not say so', !document.querySelector('.folder-gives'));
check('the folder page shows its remarks', /Sent to the label on 3 Dec/.test(document.querySelector('.folder-remarks')?.textContent ?? ''));
delete folderDetail.remarks;
Object.assign(folderDetail, { type: 'Instrumental', contentStage: 'Edited', shootDate: '2026-03-14' });
qc.removeQueries({ queryKey: ['folder'] });
await mount(el(FolderDetail), '/folders/fo1');
check('and what its files start as', /Files here start as.*Instrumental.*Edited.*14/.test(document.querySelector('.folder-gives')?.textContent ?? ''), document.querySelector('.folder-gives')?.textContent);
for (const k of ['type', 'contentStage', 'shootDate']) delete folderDetail[k];
qc.removeQueries({ queryKey: ['folder'] });

console.log('\nChanged in Drive');
await mount(el(AssetList, { assets: [asset, changedInDrive], onOpen: () => {} }));
const badges = [...document.querySelectorAll('.tbl tbody tr')].map((r) => r.querySelector('.new-badge')?.textContent ?? '');
check('a file moved in Drive is badged Moved, not New', /^Moved/.test(badges[1]) && badges[0] === '', badges.join(' | '));
check('the badge says what changed', /moved from “Reels” to “Masters”/i.test(document.querySelector('.new-badge.changed')?.getAttribute('title') ?? ''),
  document.querySelector('.new-badge.changed')?.getAttribute('title'));
await mount(el(AssetDrawer, { assetId: 'a3', onClose: () => {} }));
const drawerText = document.querySelector('.drawer')?.textContent ?? '';
check('its drawer lists the change', /Moved from “Reels” to “Masters”/.test(drawerText), drawerText.slice(0, 200));
check('and asks for the tags to be checked', [...document.querySelectorAll('.drawer .btn')].some((b) => /Check tags/.test(b.textContent)));

console.log('\nThe review list');
await mount(el(Review));

console.log('\nExplanations behind the "i"');
const pageText = () => document.querySelector('.page')?.textContent ?? '';
check('the review page carries no paragraph of explanation', !/the library follows by itself/.test(pageText()), pageText().slice(0, 160));
const info = () => document.querySelector('.title-row .info-tip');
const bubble = () => document.querySelector('.info-pop');
check('its title has an "i" instead', !!info() && /About Review/.test(info()?.getAttribute('aria-label') ?? ''));
check('nothing is open until asked', !bubble());
await act(async () => { info().dispatchEvent(new dom.window.MouseEvent('mouseover', { bubbles: true })); });
await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
check('hovering the "i" opens the explanation', /the library follows by itself/.test(bubble()?.textContent ?? ''), bubble()?.textContent?.slice(0, 80));
check('the bubble is a tooltip the "i" points at', bubble()?.getAttribute('role') === 'tooltip'
  && info()?.getAttribute('aria-describedby') === bubble()?.id);
check('it is portalled out of the page, so nothing clips it', bubble()?.parentElement === document.body);
await act(async () => { info().dispatchEvent(new dom.window.MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })); });
await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
check('moving away closes it', !bubble());
await press(info(), 'tap the i');
check('a tap opens it too, for phones', !!bubble());
await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
check('and a tap keeps it open', !!bubble());
await act(async () => {
  document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
});
check('Escape closes it', !bubble());
await press(info(), 'tap the i again');
await act(async () => {
  document.body.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
});
check('a tap elsewhere closes it', !bubble());

const reviewRows = () => [...document.querySelectorAll('.review-row')];
check('folders and files waiting for review are listed', reviewRows().length === 3, String(reviewRows().length));
check('each says why', reviewRows().map((r) => r.dataset.reason).join() === 'CHANGED,CHANGED,NEW', reviewRows().map((r) => r.dataset.reason).join());
check('a renamed folder says what it was called', /Renamed from “Artwork” to “Artwork 2026”/.test(reviewRows()[0]?.textContent ?? ''), reviewRows()[0]?.textContent);
check('a moved file says where from and to', /Moved from “Reels” to “Masters”/.test(reviewRows()[1]?.textContent ?? ''));
check('a new file says its type was guessed', /Type guessed as Master Audio/.test(reviewRows()[2]?.textContent ?? ''));
check('the counts are on the filters', /Everything3/.test(document.querySelector('[role="tablist"]')?.textContent?.replace(/\s/g, '') ?? ''),
  document.querySelector('[role="tablist"]')?.textContent);
check('Google Drive is one click away', [...document.querySelectorAll('a.btn')].some((a) => /Open Google Drive/.test(a.textContent) && a.getAttribute('target') === '_blank'));
const bulkReview = () => [...document.querySelectorAll('.btn')].find((b) => /Mark .*reviewed/.test(b.textContent) && /selected|files? reviewed/.test(b.textContent));
check('nothing is marked until something is picked', bulkReview()?.disabled === true);
await press([...document.querySelectorAll('label')].find((l) => /Select this page/.test(l.textContent))?.querySelector('input'), 'select page');
check('selecting the page counts the files', /Mark 2 files reviewed/.test(bulkReview()?.textContent ?? ''), bulkReview()?.textContent);
await press(bulkReview(), 'mark 2 reviewed');
const bulkDone = [...calls].reverse().find((c) => c.method === 'POST' && c.path === '/review/done');
check('they are sent to be marked reviewed together', bulkDone?.body?.assetIds?.sort().join() === 'a2,a3', JSON.stringify(bulkDone?.body));
await press(reviewRows()[0].querySelector('.review-actions .btn-secondary'), 'folder looks right');
const folderDone = [...calls].reverse().find((c) => c.method === 'POST' && c.path === '/review/done');
check('Looks right on a folder sends the folder', folderDone?.body?.folderIds?.join() === 'fo2', JSON.stringify(folderDone?.body));
await press([...reviewRows()[1].querySelectorAll('.btn')].find((b) => /Check tags/.test(b.textContent)), 'Check tags');
check('Check tags opens the details editor for that file', /Edit file details/.test(modalTitle()), modalTitle());
await press(footBtn(/Cancel/), 'Cancel');

console.log('\nOne file’s folder and song');
await mount(el(EditMetadataDialog, { asset: { ...fromDrive, folderId: null, folderName: null }, onClose: () => {} }));
const folderTrigger = () => document.querySelector('[aria-label="Folder"].select-trigger');
await press(folderTrigger(), 'folder dropdown');
const searchInput = () => document.querySelector('.select-search-input');
const optionTexts = () => [...document.querySelectorAll('.select-menu .select-option-label')].map((o) => o.textContent);
check('the folder dropdown opens with a search box', !!searchInput());
check('the search box has the focus', document.activeElement === searchInput());
check('New folder is the first thing in it', optionTexts()[0] === '＋ New folder…', optionTexts().join(' | '));
const typeInto = async (input, text) => {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, text);
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
};
const keyIn = async (node, k) => {
  await act(async () => { node.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
};
await typeInto(searchInput(), '2024');
check('typing narrows the folders, New folder staying on top',
  optionTexts().join(' | ') === '＋ New folder “2024”… | 2024', optionTexts().join(' | '));
await keyIn(searchInput(), 'Enter');
check('Enter picks the folder that matched, not New folder', /2024/.test(folderTrigger()?.textContent ?? ''), folderTrigger()?.textContent);
const trig = (label) => document.querySelector(`.modal [aria-label="${label}"].select-trigger`)?.textContent ?? '';
check('picking a folder fills in what that folder sets', /Instrumental/.test(trig('Content type')) && /In Editing/.test(trig('Content stage')), `${trig('Content type')} / ${trig('Content stage')}`);
check('its tags too', [...document.querySelectorAll('.modal button.chip.on')].some((b) => b.textContent.trim() === 'Romantic'));
check('and says what it filled in', /Filled in from the folder: content type, content stage, the tag “Romantic”/.test(document.querySelector('.modal')?.textContent ?? ''));
await press(folderTrigger(), 'folder dropdown');
await press([...document.querySelectorAll('.select-menu .select-option')].find((o) => o.querySelector('.select-option-label')?.textContent === 'No folder'), 'No folder');
check('choosing again takes the fill-in back', /Master Audio/.test(trig('Content type')) && !/In Editing/.test(trig('Content stage'))
  && ![...document.querySelectorAll('.modal button.chip.on')].some((b) => b.textContent.trim() === 'Romantic'), `${trig('Content type')} / ${trig('Content stage')}`);
await press(folderTrigger(), 'folder dropdown');
await typeInto(searchInput(), '2024');
await keyIn(searchInput(), 'Enter');
await pickIn('Content stage', 'Edited');
await press(footBtn(/Save changes/), 'Save changes');
const intoFolder = [...calls].reverse().find((c) => c.method === 'POST' && c.path === '/folders/fo3/assets');
const withFolder = [...calls].reverse().find((c) => c.method === 'PATCH' && c.path === '/assets/a2');
check('what was changed after the fill-in is what is saved', withFolder?.body?.contentStage === 'Edited' && withFolder.body.type === 'Instrumental', JSON.stringify(withFolder?.body));
check('and the move leaves it so', intoFolder?.body?.keepDetails === true, JSON.stringify(intoFolder?.body));
await mount(el(EditMetadataDialog, { asset: { ...fromDrive, folderId: null, folderName: null }, onClose: () => {} }));
await press(folderTrigger(), 'folder dropdown');
await typeInto(searchInput(), '2024');
await keyIn(searchInput(), 'Enter');
check('and picking a folder says the file moves in Drive too', /moves in Google Drive too/.test(document.querySelector('.modal')?.textContent ?? ''));
await press(folderTrigger(), 'folder dropdown');
await typeInto(searchInput(), 'Zeta Masters');
check('a name nothing matches offers to make it', optionTexts().join(' | ') === '＋ New folder “Zeta Masters”…', optionTexts().join(' | '));
await keyIn(searchInput(), 'Enter');
// It opens over the details editor, so it is the topmost dialog that counts.
const topModal = () => [...document.querySelectorAll('.modal')].at(-1);
check('and Enter opens New folder with that name',
  topModal()?.querySelector('.t-h2')?.textContent === 'New folder' && topModal()?.querySelector('input.input')?.value === 'Zeta Masters',
  `${topModal()?.querySelector('.t-h2')?.textContent} / ${topModal()?.querySelector('input.input')?.value}`);
await press([...(topModal()?.querySelectorAll('.modal-foot .btn') ?? [])].find((b) => /Cancel/.test(b.textContent)), 'Cancel');
check('cancelling leaves the details editor open', modalTitle() === 'Edit file details', modalTitle());
await mount(el(EditMetadataDialog, { asset: fromDrive, onClose: () => {} }));
const songTrigger = () => document.querySelector('[aria-label="Song"].select-trigger');
check('a file can be put on a song', !!songTrigger());
check('Song is marked required', /Song\s*\*/.test(songTrigger()?.closest('.field')?.querySelector('.label')?.textContent ?? ''));
await press(songTrigger(), 'song dropdown');
check('the song dropdown has a search box', !!searchInput());
check('every song on the Songs page is offered — releases and Song tags', optionTexts().includes('Raag') && optionTexts().includes('Dil Se'), optionTexts().join(' | '));
check('No song is first', optionTexts()[0] === 'No song', optionTexts().join(' | '));
await typeInto(searchInput(), 'dil');
check('searching narrows the songs', optionTexts().join(' | ') === 'No song | Dil Se', optionTexts().join(' | '));
await typeInto(searchInput(), '');
await press([...document.querySelectorAll('.select-menu .select-option')].find((o) => /^Raag/.test(o.textContent)), 'Raag');
const patchesBefore = calls.filter((c) => c.method === 'PATCH' && c.path === '/assets/a2').length;
await press(footBtn(/Save changes/), 'Save changes');
check('a file with no content stage is not saved', calls.filter((c) => c.method === 'PATCH' && c.path === '/assets/a2').length === patchesBefore);
check('and the footer says what is still needed', /Still needed: Content stage/.test(document.querySelector('.modal-foot')?.textContent ?? ''), document.querySelector('.modal-foot')?.textContent);
const stageTrigger = () => document.querySelector('[aria-label="Content stage"].select-trigger');
check('and the stage is pointed at', stageTrigger()?.getAttribute('aria-invalid') === 'true');
check('with no Not set to fall back on', (await (async () => { await press(stageTrigger(), 'stage dropdown'); return !optionTexts().includes('Not set'); })()), optionTexts().join(' | '));
await press([...document.querySelectorAll('.select-menu .select-option')].find((o) => /Final approved assets/.test(o.textContent)), 'Final approved');
await press(footBtn(/Save changes/), 'Save changes');
const songPatch = [...calls].reverse().find((c) => c.method === 'PATCH' && c.path === '/assets/a2');
check('saving sends the song', songPatch?.body?.songId === 's1', JSON.stringify(songPatch?.body));
check('and the stage', songPatch?.body?.contentStage === 'Final approved assets', JSON.stringify(songPatch?.body));

await mount(el(EditMetadataDialog, { asset: { ...fromDrive, contentStage: 'Final approved assets' }, onClose: () => {} }));
await press(songTrigger(), 'song dropdown');
await press([...document.querySelectorAll('.select-menu .select-option')].find((o) => /^Dil Se/.test(o.textContent)), 'Dil Se');
check('a song that is a Song tag tags the file with it', !!document.querySelector('.modal button.chip.on') && [...document.querySelectorAll('.modal button.chip.on')].some((b) => b.textContent === 'Dil Se'));
await press(songTrigger(), 'song dropdown');
await press([...document.querySelectorAll('.select-menu .select-option')].find((o) => /^No song/.test(o.textContent)), 'No song');
check('and No song takes the tag off again', ![...document.querySelectorAll('.modal button.chip.on')].some((b) => b.textContent === 'Dil Se'));
await press(songTrigger(), 'song dropdown');
await press([...document.querySelectorAll('.select-menu .select-option')].find((o) => /^Dil Se/.test(o.textContent)), 'Dil Se');
await press(footBtn(/Save changes/), 'Save changes');
const tagSongPatch = [...calls].reverse().find((c) => c.method === 'PATCH' && c.path === '/assets/a2');
check('saving a tag song sends the tag, not a release', tagSongPatch?.body?.tags?.includes('Dil Se') && !('songId' in (tagSongPatch?.body ?? {})), JSON.stringify(tagSongPatch?.body));

console.log('\nRequired tag sections');
// V6.3.1: only Media Format is required. Format / use is gone, and Production
// Stage is the Content stage field — not insisted on even if a server still lists it.
const tagsPlain = FIXTURES['/tags'];
FIXTURES['/tags'] = { ...tagsPlain, sections: [
  { group: 'Mood / theme', names: ['Romantic'], searchable: false, fileable: true },
  { group: 'Media Format', names: ['Audio', 'Video'], searchable: false, fileable: true },
  { group: 'Production Stage', names: ['Final Mix', 'Rough'], searchable: false, fileable: true },
  ...tagsPlain.sections.filter((x) => x.group !== 'Mood / theme'),
] };
qc.removeQueries({ queryKey: ['tag-sections'] });
await mount(el(EditMetadataDialog, { asset: { ...fromDrive, contentStage: 'Final approved assets', tags: [] }, onClose: () => {} }));
await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const sectionOrder = [...document.querySelectorAll('.modal [data-tag-section]')].map((n) => n.dataset.tagSection);
check('Media Format, the one required section, is listed first', sectionOrder[0] === 'Media Format', sectionOrder.join());
check('only it is marked Required', document.querySelectorAll('.modal .req-chip:not(.done)').length === 1);
check('Format / use is not asked for', !/Format \/ use/.test(document.querySelector('.modal')?.textContent ?? ''));
check('the hint names only Media Format among the tags', /and a Media Format tag\./.test(document.querySelector('.modal .hint')?.textContent ?? ''), document.querySelector('.modal .hint')?.textContent);
const before3 = calls.filter((c) => c.method === 'PATCH' && c.path === '/assets/a2').length;
await press(footBtn(/Save changes/), 'Save changes');
check('Save is refused without a Media Format tag', calls.filter((c) => c.method === 'PATCH' && c.path === '/assets/a2').length === before3);
const footText = document.querySelector('.modal-foot')?.textContent ?? '';
check('and says so, naming nothing else', /Media Format tag/.test(footText) && !/Format \/ use|Production Stage/.test(footText), footText);
check('pointing at the one empty section', document.querySelectorAll('.modal .tag-section-missing').length === 1);
await press([...document.querySelectorAll('.modal .btn')].find((b) => /Tag it Audio/.test(b.textContent)), 'Tag it Audio');
check('it is Done once it has one', document.querySelectorAll('.modal .req-chip.done').length === 1 && !document.querySelector('.modal .tag-section-missing'));
await press(footBtn(/Save changes/), 'Save changes');
const reqPatch = [...calls].reverse().find((c) => c.method === 'PATCH' && c.path === '/assets/a2');
check('then it saves, with the Media Format tag', reqPatch?.body?.tags?.includes('Audio'), JSON.stringify(reqPatch?.body?.tags));
FIXTURES['/tags'] = tagsPlain;
qc.removeQueries({ queryKey: ['tag-sections'] });

console.log('\nContent stage: In Editing and Edited added');
await mount(el(EditMetadataDialog, { asset: { ...fromDrive, contentStage: null, tags: ['Audio'] }, onClose: () => {} }));
await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
await press(document.querySelector('.modal [aria-label="Content stage"]'), 'Content stage');
const stageChoices = [...document.querySelectorAll('.select-menu .select-option-label')].map((o) => o.textContent);
check('the dropdown keeps its four stages, first',
  stageChoices.slice(0, 4).join('|') === 'Raw uploaded material|Cleaned / sorted material|Final approved assets|Published / used assets', stageChoices.join(' | '));
check('then In Editing and Edited, and nothing else',
  stageChoices.slice(4).join('|') === 'In Editing|Edited', stageChoices.join(' | '));
check('Raw, Cleaned / Sorted, Approved, Final and Published / Used are not offered',
  !['Raw', 'Cleaned / Sorted', 'Approved', 'Final', 'Published / Used'].some((n) => stageChoices.includes(n)), stageChoices.join(' | '));
await press([...document.querySelectorAll('.select-menu .select-option')].find((o) => o.textContent.trim() === 'In Editing'), 'In Editing');
await press(footBtn(/Save changes/), 'Save changes');
const stagePatch = [...calls].reverse().find((c) => c.method === 'PATCH' && c.path === '/assets/a2');
check('choosing one saves it as the Content stage', stagePatch?.body?.contentStage === 'In Editing', JSON.stringify(stagePatch?.body));

console.log('\nSyncing with Google Drive');
function SyncButton() {
  const sync = useDriveSync();
  return el('button', { className: 'test-sync', onClick: () => sync.mutate(false) }, sync.isPending ? `Syncing ${sync.elapsed}` : 'Sync');
}
await mount(el('div', null, el(SyncButton), el(SyncDock)));
const dock = () => document.querySelector('.sync-dock');
check('no popup before anything is pressed', !dock());
await press(document.querySelector('.test-sync'), 'sync');
check('pressing sync shows the popup at once', !!dock() && dock().classList.contains('running'), dock()?.className);
check('it says it is syncing, with the time', /Syncing with Google Drive\s*0s/.test(dock()?.textContent ?? ''), dock()?.textContent);
check('the button shows the run too', /Syncing/.test(document.querySelector('.test-sync')?.textContent ?? ''));
check('it cannot be closed while the sync runs', !dock()?.querySelector('[aria-label="Close"]'));
const postedSync = [...calls].reverse().find((c) => c.method === 'POST' && c.path === '/admin/storage/sync');
check('the run is started without waiting for it', postedSync?.body?.wait === false, JSON.stringify(postedSync?.body));
await act(async () => { await new Promise((r) => setTimeout(r, 1100)); });
check('it says what the server is doing', /1,240 folders and 3,400 files/.test(dock()?.textContent ?? ''), dock()?.textContent);
await act(async () => { await new Promise((r) => setTimeout(r, 1100)); });
check('when the run ends it says what came of it',
  dock()?.classList.contains('done') && /2 new files added/.test(dock()?.textContent ?? ''), dock()?.textContent);
check('it offers to review what arrived', [...(dock()?.querySelectorAll('.btn') ?? [])].some((b) => /Review 4/.test(b.textContent)));
check('and can be closed now', !!dock()?.querySelector('[aria-label="Close"]'));
await press([...dock().querySelectorAll('.btn')].find((b) => /What changed/.test(b.textContent)), 'What changed');
check('What changed opens the sync history', useSyncStore.getState().historyOpen === true);
check('the popup goes once it is answered', !dock());

await mount(el(SyncHistoryPanel, { status: { lastSyncedAt: new Date().toISOString(), intervalSec: 120, lastMode: 'incremental', lastError: null } }));
const runRow = () => document.querySelector('.sync-run');
check('the history lists the runs', !!runRow() && /Asked for by Test Admin/.test(runRow().textContent), runRow()?.textContent);
check('and says when it last synced', /Last synced/.test(document.querySelector('.sync-history-status')?.textContent ?? ''));
await press(runRow().querySelector('.sync-run-head'), 'open run');
const itemTexts = [...document.querySelectorAll('.sync-item')].map((i) => i.textContent.replace(/\s+/g, ' ').trim());
check('a run opens to the files it touched', itemTexts.length === 4, itemTexts.join(' | '));
check('each says what happened to it',
  /Added.*Press Kit/.test(itemTexts[0]) && /Renamed.*track_1\.wav.*from “track\.wav”/.test(itemTexts[2]) && /Moved.*“Reels” → “Masters”/.test(itemTexts[3]),
  itemTexts.join(' | '));
const fileLink = [...document.querySelectorAll('.sync-item a')].find((a) => /raag-master/.test(a.textContent));
check('a file links to itself', /asset=a3/.test(fileLink?.getAttribute('href') ?? ''), fileLink?.getAttribute('href'));
await act(async () => { useSyncStore.setState({ historyOpen: false, status: 'idle', visible: false }); });

console.log('\nPeople');
await mount(el(Users));
const personRow = (name) => [...document.querySelectorAll('.person-row')]
  .find((r) => r.querySelector('.row-title')?.textContent.startsWith(name));
check('every account renders', document.querySelectorAll('.person-row').length === 3);
check('a suspended account says so', /suspended/.test(personRow('Old Account')?.textContent ?? ''));
check('the signed-in account is marked', /you/.test(personRow('Test Admin')?.querySelector('.row-title')?.textContent ?? ''));
await press(personRow('Priya Nair').querySelector('.row-menu-trigger'), 'Priya menu');
let items = [...document.querySelectorAll('.row-menu-item')].map((b) => b.textContent.trim());
check('an active account offers Suspend and Delete, not Restore',
  items.join('|') === 'Suspend access|Delete account', items.join(' | '));
await press(menuItem('Suspend access'), 'Suspend access');
check('the suspend confirmation names the person', /Suspend Priya Nair/.test(modalTitle()), modalTitle());
check('it says what is not affected', /4 files/.test(document.querySelector('.modal-body')?.textContent ?? ''));
await press(footBtn(/Suspend access/), 'confirm suspend');
const suspended = calls.find((c) => c.method === 'PATCH' && c.path === '/admin/users/u2');
check('suspending sends the status', suspended?.body?.status === 'suspended', JSON.stringify(suspended?.body));
await press(personRow('Old Account').querySelector('.row-menu-trigger'), 'Old Account menu');
items = [...document.querySelectorAll('.row-menu-item')].map((b) => b.textContent.trim());
check('a suspended account offers Restore instead of Suspend',
  items.join('|') === 'Restore access|Delete account', items.join(' | '));
await press(menuItem('Restore access'), 'Restore access');
await press(footBtn(/Restore access/), 'confirm restore');
const restored = calls.find((c) => c.method === 'PATCH' && c.path === '/admin/users/u3');
check('restoring sends the status', restored?.body?.status === 'active', JSON.stringify(restored?.body));
await press(personRow('Priya Nair').querySelector('.row-menu-trigger'), 'Priya menu');
await press(menuItem('Delete account'), 'Delete account');
check('the delete dialog is the irreversible one', /Delete this account permanently/.test(modalTitle()), modalTitle());
const deleteBody = document.querySelector('.modal-body')?.textContent ?? '';
check('it says the uploads survive but lose the name', /4 files/.test(deleteBody) && /Unknown/.test(deleteBody));
check('it says they have no live links', /no live share links/.test(deleteBody), deleteBody.slice(0, 200));
const deleteBtn = footBtn(/Delete the account/);
check('it will not fire until the name is typed', !!deleteBtn && deleteBtn.disabled);
const typed = document.querySelector('.modal-body .input.mono');
check('it asks for the name to be typed', !!typed);
await act(async () => {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
  setter.call(typed, 'Priya Nair');
  typed.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
});
const pw = [...document.querySelectorAll('.modal-body input')].find((i) => i.type === 'password');
check('it asks for the administrator’s own password', !!pw);
await act(async () => {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
  setter.call(pw, 'hunter2hunter2');
  pw.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
});
check('it fires once both are given', !footBtn(/Delete the account/).disabled);
await press(footBtn(/Delete the account/), 'confirm delete');
const deleted = calls.find((c) => c.method === 'DELETE' && c.path === '/admin/users/u2');
check('deleting hits DELETE on the account', !!deleted);
await press(personRow('Test Admin').querySelector('.row-menu-trigger'), 'own menu');
const own = [...document.querySelectorAll('.row-menu-item')];
check('your own account cannot be suspended or deleted from here',
  own.length === 2 && own.every((b) => b.disabled), own.map((b) => `${b.textContent.trim()}:${b.disabled}`).join(' | '));
await act(async () => {
  document.body.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
});

console.log('\nDropdowns');
await mount(el(FolderList));
const trigger = () => document.querySelector('.select-trigger');
const listbox = () => document.querySelector('.select-menu');
const optionLabels = () => [...document.querySelectorAll('.select-option-label')].map((o) => o.textContent);
check('the sort control renders as a trigger, not a native select',
  !!trigger() && !document.querySelector('select'));
check('it shows the current value', trigger()?.textContent.trim() === 'Name — A to Z', trigger()?.textContent);
check('the list is closed to begin with', !listbox());
await press(trigger(), 'sort trigger');
check('pressing it opens the list', !!listbox());
check('every option is offered', optionLabels().length === 8, optionLabels().join(' | '));
check('the current one is ticked',
  document.querySelector('.select-option.on .select-option-label')?.textContent === 'Name — A to Z');
check('the list is portalled out of the page', listbox()?.parentElement === document.body);
await press([...document.querySelectorAll('.select-option')].find((o) => /Name — Z to A/.test(o.textContent)), 'Z to A');
check('choosing closes the list', !listbox());
check('the trigger shows the new value', trigger()?.textContent.trim() === 'Name — Z to A', trigger()?.textContent);
check('the choice actually applied',
  [...document.querySelectorAll('.row-item .row-title')].map((s) => s.textContent).join() === 'Masters,Contracts,Artwork',
  [...document.querySelectorAll('.row-item .row-title')].map((s) => s.textContent).join());
const key = async (k) => {
  await act(async () => {
    trigger().dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true }));
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
};
await key('ArrowDown');
check('ArrowDown opens the list from the trigger', !!listbox());
const cursor = () => document.querySelector('.select-option.active .select-option-label')?.textContent;
check('the cursor starts on what is selected', cursor() === 'Name — Z to A', cursor());
await key('ArrowDown');
check('ArrowDown moves the cursor without choosing anything',
  cursor() === 'Biggest first' && trigger().textContent.trim() === 'Name — Z to A', cursor());
await key('Home');
check('Home jumps to the first', cursor() === 'Name — A to Z', cursor());
await key('l');
check('typing jumps to a match', cursor() === 'Least recently updated', cursor());
await key('Enter');
check('Enter takes the cursor', !listbox() && trigger().textContent.trim() === 'Least recently updated', trigger()?.textContent);
await key('ArrowDown');
await key('Escape');
check('Escape closes without changing anything',
  !listbox() && trigger().textContent.trim() === 'Least recently updated', trigger()?.textContent);
await press(trigger(), 'sort trigger');
await act(async () => {
  document.body.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
});
check('a press outside closes the list', !listbox());
console.log('\nCalendar');
await mount(el(ActivityLog));
const dateTriggers = () => [...document.querySelectorAll('.date-trigger')];
const calendar = () => document.querySelector('.calendar');
const dayNamed = (n) => [...document.querySelectorAll('.calendar-day:not(.outside)')]
  .find((b) => b.textContent.trim() === String(n));
check('both range ends render as date triggers, not native date inputs',
  dateTriggers().length === 2 && !document.querySelector('input[type="date"]'));
check('an unset date reads as a placeholder', dateTriggers()[0].textContent.includes('Any date'),
  dateTriggers()[0].textContent);
check('the calendar is closed to begin with', !calendar());
await press(dateTriggers()[0], 'From');
check('pressing it opens the calendar', !!calendar());
check('the calendar is portalled out of the page', calendar()?.parentElement === document.body);
check('it shows six weeks, so the panel never changes height',
  document.querySelectorAll('.calendar-day').length === 42,
  String(document.querySelectorAll('.calendar-day').length));
check('the weekday header is a full week', document.querySelectorAll('.calendar-weekday').length === 7);

const now = new Date();
const monthName = now.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
check('it opens on the current month',
  document.querySelector('.calendar-title')?.textContent === monthName,
  document.querySelector('.calendar-title')?.textContent);
check('today is marked', !!document.querySelector('.calendar-day.today'));

await press(dayNamed(15), 'the 15th');
const expected = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-15`;
const fromCall = [...calls].reverse().find((c) => c.path === '/admin/activity');
check('choosing a day closes the calendar', !calendar());
check('the chosen day survives the round trip to YYYY-MM-DD, with no timezone drift',
  (fromCall?.path ?? '') && decodeURIComponent(String(fromCall?.raw ?? '')).includes(expected),
  `expected ${expected} in ${fromCall?.raw}`);
check('the trigger now reads the date, not the placeholder',
  !dateTriggers()[0].textContent.includes('Any date'), dateTriggers()[0].textContent);
await press(dateTriggers()[1], 'To');
const blocked = [...document.querySelectorAll('.calendar-day:not(.outside)')]
  .filter((b) => b.disabled).map((b) => b.textContent.trim());
check('the To end refuses every day before the From end',
  blocked.length === 14 && blocked[0] === '1' && blocked.at(-1) === '14', blocked.join(','));

await act(async () => {
  document.body.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
});
const dkey = async (k, shift = false) => {
  await act(async () => {
    dateTriggers()[0].dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, shiftKey: shift, bubbles: true }));
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
};
await dkey('ArrowDown');
check('ArrowDown opens the calendar', !!calendar());
const at = () => document.querySelector('.calendar-day.cursor')?.textContent.trim();
check('the cursor lands on the chosen day', at() === '15', at());
await dkey('ArrowRight');
check('ArrowRight moves a day', at() === '16', at());
await dkey('ArrowDown');
check('ArrowDown moves a week', at() === '23', at());
await dkey('PageDown');
check('PageDown moves a month',
  document.querySelector('.calendar-title')?.textContent
    === new Date(now.getFullYear(), now.getMonth() + 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
  document.querySelector('.calendar-title')?.textContent);
await dkey('PageUp', true);
check('Shift+PageUp moves a year back',
  document.querySelector('.calendar-title')?.textContent
    === new Date(now.getFullYear() - 1, now.getMonth() + 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
  document.querySelector('.calendar-title')?.textContent);
await dkey('Escape');
check('Escape closes it', !calendar());
const clearBtn = dateTriggers()[0].querySelector('.date-clear');
check('a set date offers an inline clear', !!clearBtn);
await press(clearBtn, 'clear');
check('clearing empties the field', dateTriggers()[0].textContent.includes('Any date'),
  dateTriggers()[0].textContent);

// ── Downloads: the blob URL and the click on it are browser-only, so both are
// recorded instead of performed.
const downloads = [];
URL.createObjectURL = () => 'blob:mock';
URL.revokeObjectURL = () => {};
dom.window.HTMLAnchorElement.prototype.click = function click() { downloads.push(this.download); };
const exportCalls = () => calls.filter((c) => c.path === '/tags/export.xlsx');

console.log('\nTags spreadsheet, from a folder menu');
await mount(el(FolderList));
await press(rowNamed('Masters').querySelector('.row-menu-trigger'), 'folder menu trigger');
await press(menuItem('Download tags (Excel)'), 'Download tags (Excel)');
check('it opens the download dialog', /Download tags as Excel/.test(modalTitle()), modalTitle());
check('with the folder already chosen', /Masters/.test(document.querySelector('.modal')?.textContent ?? ''));
const columnChips = [...document.querySelectorAll('.modal [aria-label="Columns in the spreadsheet"] .tag')].map((t) => t.textContent.trim());
check('it lists the columns, one per tag category', ['Asset name', 'File type', 'Drive link', 'Location', 'Artist tags', 'Recording tags', 'Custom tags']
  .every((c) => columnChips.includes(c)), columnChips.join(' | '));
await press(document.querySelector('#tag-export-order'), 'order');
await pickOption('Folder — Z to A');
await press(footBtn(/Download/), 'Download .xlsx');
await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const folderExport = exportCalls().at(-1);
check('it asks for that folder’s spreadsheet, Z to A, everything in it',
  /folderId=fo1/.test(folderExport?.raw ?? '') && /order=locationDesc/.test(folderExport?.raw ?? '') && !/types=/.test(folderExport?.raw ?? ''),
  folderExport?.raw);
check('and the browser is handed a file', downloads.length === 1, downloads.join(', '));
check('the dialog closes once it is done', !document.querySelector('.scrim'));

console.log('\nTags spreadsheet, from Manage tags');
await mount(el(ManageTags));
const downloadBtn = [...document.querySelectorAll('.btn')].find((b) => /Download Excel/.test(b.textContent));
check('Manage tags has a Download Excel button', !!downloadBtn);
await press(downloadBtn, 'Download Excel');
check('it opens on the whole library', /The whole library/.test(document.querySelector('.modal')?.textContent ?? ''));
const typeChip = (label) => [...document.querySelectorAll('.modal .type-chips .chip')].find((c) => c.textContent.trim().startsWith(label));
check('it offers the file types there are, with counts',
  /mp3\s*7/.test(typeChip('mp3')?.textContent ?? '') && /mp4\s*4/.test(typeChip('mp4')?.textContent ?? '') && !!typeChip('Folders') && !!typeChip('All files'),
  [...document.querySelectorAll('.modal .type-chips .chip')].map((c) => c.textContent).join(' | '));
check('everything is chosen to start with', typeChip('Everything')?.getAttribute('aria-pressed') === 'true'
  && /Download 15 rows/.test(footBtn(/Download/)?.textContent ?? ''), footBtn(/Download/)?.textContent);
await press(typeChip('mp3'), 'mp3');
await press(typeChip('mp4'), 'mp4');
check('picking mp3 and mp4 says so, and counts their rows', /Only mp3 and mp4 files\./.test(document.querySelector('.modal')?.textContent ?? '')
  && /Download 11 rows/.test(footBtn(/Download/)?.textContent ?? ''), footBtn(/Download/)?.textContent);
check('and Everything is no longer chosen', typeChip('Everything')?.getAttribute('aria-pressed') === 'false');
const onlyTagged = document.querySelector('.modal input[type="checkbox"]');
await press(onlyTagged, 'only rows with tags');
await press(footBtn(/Download/), 'Download');
await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const libraryExport = exportCalls().at(-1);
check('it asks for the whole library, mp3 and mp4 only, tagged only',
  !/folderId=/.test(libraryExport?.raw ?? '') && /types=mp3%2Cmp4/.test(libraryExport?.raw ?? '') && /tagged=1/.test(libraryExport?.raw ?? ''),
  libraryExport?.raw);
await press(downloadBtn, 'Download Excel');
await press(typeChip('mp3'), 'mp3');
await press(typeChip('All files'), 'All files');
check('All files replaces the single types', typeChip('mp3')?.getAttribute('aria-pressed') === 'false'
  && typeChip('All files')?.getAttribute('aria-pressed') === 'true' && /Download 12 rows/.test(footBtn(/Download/)?.textContent ?? ''));
await press(typeChip('Folders'), 'Folders');
await press(footBtn(/Download/), 'Download');
await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
check('every file and the folders', /types=%2A%2Cfolder|types=\*%2Cfolder/.test(exportCalls().at(-1)?.raw ?? ''), exportCalls().at(-1)?.raw);

console.log('\nManage tags: how many are in use');
await mount(el(ManageTags));
const totalsLine = document.querySelector('.tag-totals')?.textContent ?? '';
check('the header counts every tag, the ones in use and the rest', /5 tags · 3 in use · 2 not in use/.test(totalsLine), totalsLine);
const statusBtn = (label) => [...document.querySelectorAll('[aria-label="Which tags to show"] [role="radio"]')].find((b) => b.textContent.startsWith(label));
check('each choice says how many', /In use\s*3/.test(statusBtn('In use')?.textContent ?? '') && /Not in use\s*2/.test(statusBtn('Not in use')?.textContent ?? '')
  && /All\s*5/.test(statusBtn('All')?.textContent ?? ''));
const shownTags = () => [...document.querySelectorAll('.page .panel button[aria-expanded] span:nth-child(2)')].map((n) => n.textContent);
check('in use is shown to start with — a folder counts', shownTags().join() === 'Romantic,Raju,Sonu', shownTags().join());
await press(statusBtn('Not in use'), 'Not in use');
check('not in use shows only the tags on nothing, A to Z', shownTags().join() === 'Party,Sad', shownTags().join());
await press(statusBtn('All'), 'All');
check('a section says how many of its tags are in use', [...document.querySelectorAll('.page section .t-small')].some((n) => /1 of 3 tags in use/.test(n.textContent)),
  [...document.querySelectorAll('.page section .t-small')].map((n) => n.textContent).join(' | '));

console.log('\nTag list download, from Manage tags');
const listCalls = () => calls.filter((c) => c.path === '/tags/list.xlsx');
await press([...document.querySelectorAll('.btn')].find((b) => /Download Excel/.test(b.textContent)), 'Download Excel');
const kindBtn = (label) => [...document.querySelectorAll('.modal [aria-labelledby="tag-export-kind"] [role="radio"]')].find((b) => b.textContent === label);
check('the dialog offers the files sheet or the tag list, files first', kindBtn('Files with tags')?.getAttribute('aria-checked') === 'true' && !!kindBtn('Tag list'));
await press(kindBtn('Tag list'), 'Tag list');
check('the tag list counts tags, not rows', /Download 5 tags/.test(footBtn(/Download/)?.textContent ?? ''), footBtn(/Download/)?.textContent);
const listStatus = (label) => [...document.querySelectorAll('.modal [aria-labelledby="tag-list-status"] [role="radio"]')].find((b) => b.textContent.startsWith(label));
await press(listStatus('In use'), 'In use');
check('in use only comes to 3', /Download 3 tags/.test(footBtn(/Download/)?.textContent ?? ''), footBtn(/Download/)?.textContent);
const groupChip = (label) => [...document.querySelectorAll('.modal [aria-labelledby="tag-list-groups"] .chip')].find((c) => c.textContent.startsWith(label));
check('each category says how many of its tags are in use', /1\/3/.test(groupChip('Mood / theme')?.textContent ?? '') && /2\/2/.test(groupChip('Artist')?.textContent ?? ''),
  groupChip('Mood / theme')?.textContent);
await press(groupChip('Mood / theme'), 'Mood / theme');
check('a category narrows it', /Download 1 tag$/.test(footBtn(/Download/)?.textContent?.trim() ?? ''), footBtn(/Download/)?.textContent);
await press(document.querySelector('#tag-list-order'), 'order');
await pickOption('Tag name — A to Z');
await press(footBtn(/Download/), 'Download');
await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const listCall = listCalls().at(-1)?.raw ?? '';
check('it asks for the tags in use, in that category, by name',
  /status=used/.test(listCall) && /order=name/.test(listCall) && /groups=Mood\+%2F\+theme/.test(listCall), listCall);
check('and the dialog closes', !document.querySelector('.scrim'));

console.log('\nSearch: the inventory first, then the files');
await mount(el(Dashboard), '/?q=dil');
await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
const inventory = () => document.querySelector('.inventory');
check('a search opens with the content inventory', !!inventory() && /Content inventory/.test(inventory()?.textContent ?? ''));
check('above the files', !!inventory() && !!document.querySelector('.search-section')
  && (inventory().compareDocumentPosition(document.querySelector('.search-section')) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING) > 0);
check('it says how many kinds of file are there', /2\/4/.test(document.querySelector('.inventory-score')?.textContent ?? ''),
  document.querySelector('.inventory-score')?.textContent);
const tile = (label) => [...document.querySelectorAll('.inv-tile')].find((t) => t.querySelector('.inv-tile-label')?.textContent === label);
check('folders, audio, video, images and documents each have a tile',
  ['Folders', 'Audio', 'Video', 'Images', 'Documents'].every((l) => !!tile(l)));
check('an empty kind is marked Missing', /Missing/.test(tile('Documents')?.textContent ?? ''), tile('Documents')?.textContent);
check('and cannot be picked', tile('Documents')?.disabled === true);
check('the matching folders are listed, with where they sit',
  /Dil Goongoonaye/.test(document.querySelector('.inventory-folders')?.textContent ?? '')
  && /Dil Goongoonaye > Promo/.test(document.querySelector('.inventory-folders')?.textContent ?? ''));
const typeRow = (name) => [...document.querySelectorAll('.inv-type')].find((b) => b.querySelector('.inv-type-name')?.textContent === name);
check('each kind of file says Available or Missing',
  /3 available/.test(typeRow('Master Audio')?.textContent ?? '') && /Missing/.test(typeRow('Lyrics')?.textContent ?? ''));
check('the files gone from Drive are counted', /2 matching files are in the Drive bin/.test(inventory()?.textContent ?? ''));
await press([...document.querySelectorAll('.inventory-seg button')].find((b) => /Missing only/.test(b.textContent)), 'Missing only');
check('Missing only hides what is there', !typeRow('Master Audio') && !!typeRow('Lyrics'));
await press([...document.querySelectorAll('.inventory-seg button')].find((b) => b.textContent.trim() === 'All'), 'All');
await press(tile('Video'), 'Video tile');
check('a kind’s tile narrows the search to it', /family=Video/.test(document.body.dataset.where ?? ''), document.body.dataset.where);
await mount(el(Dashboard), '/?q=dil');
await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
await press(typeRow('Master Audio'), 'Master Audio');
check('a kind of file narrows the search to it', /type=Master\+Audio/.test(document.body.dataset.where ?? ''), document.body.dataset.where);
const row = document.querySelector('.search-row');
const rowActions = [...(row?.querySelector('.search-row-actions')?.children ?? [])];
check('sort, verify, Share and Filters sit on the search box’s line, Filters last',
  !!row && row.firstElementChild?.classList.contains('suggest-wrap') && !!row.firstElementChild.querySelector('.searchbar input')
  && rowActions.some((b) => /Verify \d+ in Drive/.test(b.textContent))
  && rowActions.some((b) => b.textContent.trim() === 'Share')
  && rowActions.some((b) => b.classList.contains('select-trigger'))
  && rowActions.at(-1)?.classList.contains('filters-btn'),
  rowActions.map((b) => b.textContent.trim()).join(' | '));
check('nothing of the sort is repeated under it',
  !document.querySelector('.search-toolbar') && ![...document.querySelectorAll('.home-search > :not(.search-row) .btn')].some((b) => /Filters|Verify/.test(b.textContent)));
await mount(el(Dashboard), '/');
await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
check('the shortcut chips under the box are gone — they are all in Filters',
  !document.querySelector('.quick-filters') && ![...document.querySelectorAll('.home-search .chip')].length);
check('Home does not repeat the Drive reminder the top of every screen shows',
  !/Google Drive: .* added/.test(document.querySelector('.page')?.textContent ?? ''));

console.log('\nFilters: every field arranged, tags by category');
localStorage.removeItem('gcloud.facet-order');
await mount(el(Dashboard), '/?q=dil');
await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
await press(document.querySelector('.filters-btn'), 'Filters');
await press([...document.querySelectorAll('.modal .tab')].find((t) => /^Tags/.test(t.textContent)), 'Tags tab');
const fields = () => [...document.querySelectorAll('.modal .facet-grid > div')].map((d) => ({
  label: d.querySelector('.eyebrow')?.textContent ?? '',
  names: [...d.querySelectorAll('.facet-chip-name')].map((n) => n.textContent),
  search: d.querySelector('.facet-search input'),
}));
const field = (label) => fields().find((f) => f.label === label);
check('tags come as one field per category', ['Mood / theme tags', 'Song tags', 'Event tags', 'Custom tags'].every((l) => !!field(l)),
  fields().map((f) => f.label).join(' | '));
check('a tag sits in its own category', field('Song tags')?.names.includes('Dil Se') && field('Custom tags')?.names.includes('Unfiled thing')
  && !field('Song tags')?.names.includes('Romantic'));
check('most files first, to start with', field('Song tags')?.names.slice(0, 3).join() === 'Dil Se,Beghar,Bemazaa', field('Song tags')?.names.join());
const arrange = (label) => [...document.querySelectorAll('.modal .facet-arrange [role="radio"]')].find((b) => b.textContent === label);
check('A–Z and Z–A are offered', !!arrange('A–Z') && !!arrange('Z–A') && arrange('Most files')?.getAttribute('aria-checked') === 'true');
await press(arrange('A–Z'), 'A–Z');
check('A–Z arranges a field alphabetically', field('Song tags')?.names.slice(0, 4).join() === 'Aaona,Ankahee Baatein,Awargi,Beghar', field('Song tags')?.names.join());
await press(arrange('Z–A'), 'Z–A');
check('Z–A the other way', field('Song tags')?.names[0] === 'Zara Zara' && field('Event tags')?.names.join() === 'Zed Launch Week,NMACC Launch event',
  `${field('Song tags')?.names.join()} / ${field('Event tags')?.names.join()}`);
check('the choice is remembered on this device', localStorage.getItem('gcloud.facet-order') === 'za');
const songSearch = field('Song tags')?.search;
check('a long field can be searched', !!songSearch && /Search song tags/.test(songSearch.placeholder), songSearch?.placeholder);
await act(async () => {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
  setter.call(songSearch, 'kab');
  songSearch.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
});
check('searching finds a tag with only one file', field('Song tags')?.names.join() === 'Kabira', field('Song tags')?.names.join());
await press([...document.querySelectorAll('.modal .tab')].find((t) => /^Release/.test(t.textContent)), 'Release tab');
await press(arrange('A–Z'), 'A–Z');
check('every field is arranged, years in number order', field('Release year')?.names.join() === '2024,2025,2026', field('Release year')?.names.join());
await press([...document.querySelectorAll('.modal .tab')].find((t) => /^Tags/.test(t.textContent)), 'Tags tab');
check('artist tags are not repeated among the tags', !field('Artist tags') && !fields().some((f) => f.names.includes('Raju Singh')),
  fields().map((f) => f.label).join(' | '));
await press([...document.querySelectorAll('.modal .tab')].find((t) => /^Artists/.test(t.textContent)), 'Artists tab');
check('the Artist field is the artist tags', ['Hariharan', 'Raju Singh', 'Sonu Nigam'].every((n) => field('Artist')?.names.includes(n)),
  field('Artist')?.names.join());
const several = (label) => [...document.querySelectorAll('.modal .facet-arrange [role="radio"]')].find((b) => b.textContent === label);
check('several picked: any of them, to start with', several('Any of them')?.getAttribute('aria-checked') === 'true' && !!several('All of them'));
const artistChip = (name) => [...document.querySelectorAll('.modal .facet-chip')].find((c) => c.querySelector('.facet-chip-name')?.textContent === name);
await press(artistChip('Raju Singh'), 'Raju Singh');
await press(artistChip('Sonu Nigam'), 'Sonu Nigam');
await press(several('All of them'), 'All of them');
check('two artists, all of them: the double filter', /artistTag=Raju\+Singh%2CSonu\+Nigam/.test(document.body.dataset.where ?? '') && /match=all/.test(document.body.dataset.where ?? ''),
  document.body.dataset.where);
await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const lastSearch = calls.filter((c) => c.path === '/search/grouped').at(-1)?.raw ?? '';
check('and the search asks for it', /artistTag=Raju(\+|%20)Singh%2CSonu(\+|%20)Nigam/.test(lastSearch) && /match=all/.test(lastSearch), lastSearch);
await press([...document.querySelectorAll('.modal-foot .btn')].find((b) => /Clear all/.test(b.textContent)), 'Clear all');
check('Clear all takes the artists off and keeps “all of them”', !/artistTag=/.test(document.body.dataset.where ?? '') && /match=all/.test(document.body.dataset.where ?? ''),
  document.body.dataset.where);
await press([...document.querySelectorAll('.modal-foot .btn')].find((b) => /Show/.test(b.textContent)), 'close filters');
localStorage.removeItem('gcloud.facet-order');

console.log('\nFilters: content stage and shoot date');
await mount(el(Dashboard), '/?q=dil');
await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
await press(document.querySelector('.filters-btn'), 'Filters');
const filterTabs = [...document.querySelectorAll('.modal .tab')].map((t) => t.textContent);
check('Filters has a Shoot date tab', filterTabs.some((t) => /^Shoot date/.test(t)), filterTabs.join(' | '));
await press([...document.querySelectorAll('.modal .tab')].find((t) => /^Shoot date/.test(t.textContent)), 'Shoot date tab');
check('with a calendar for each end of the range', !!document.querySelector('[aria-label="Shot from"]') && !!document.querySelector('[aria-label="Shot until"]'));
const preset = (label) => [...document.querySelectorAll('.date-presets .facet-chip')].find((b) => b.textContent === label);
check('and quick ranges', ['Last 7 days', 'Last 30 days', 'This month', 'Last month', 'This year'].every((l) => !!preset(l)));
await press(preset('This year'), 'This year');
const year = new Date().getFullYear();
const pad = (n) => String(n).padStart(2, '0');
const today = `${year}-${pad(new Date().getMonth() + 1)}-${pad(new Date().getDate())}`;
check('a quick range goes into the address — this year so far', document.body.dataset.where?.includes(`shotFrom=${year}-01-01`) && document.body.dataset.where?.includes(`shotTo=${today}`), document.body.dataset.where);
await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const rangedSearch = calls.filter((c) => c.path === '/search/grouped').at(-1)?.raw ?? '';
check('and the search asks for files shot in it', rangedSearch.includes(`shotFrom=${year}-01-01`) && rangedSearch.includes(`shotTo=${today}`), rangedSearch);
await press([...document.querySelectorAll('.modal .tab')].find((t) => /^Assets/.test(t.textContent)), 'Assets tab');
const assetFields = [...document.querySelectorAll('.modal .facet-grid > div .eyebrow')].map((e) => e.textContent);
check('Content stage is a filter, and Version is not', assetFields.includes('Content stage') && !assetFields.includes('Version'), assetFields.join(' | '));
await press([...document.querySelectorAll('.modal .facet-chip')].find((c) => c.querySelector('.facet-chip-name')?.textContent === 'Final approved assets'), 'Final approved assets');
check('picking a stage filters by it', /contentStage=Final\+approved\+assets/.test(document.body.dataset.where ?? ''), document.body.dataset.where);
await press([...document.querySelectorAll('.modal-foot .btn')].find((b) => /Clear all/.test(b.textContent)), 'Clear all');
check('Clear all clears the range', !/shotFrom=/.test(document.body.dataset.where ?? ''), document.body.dataset.where);
await press([...document.querySelectorAll('.modal-foot .btn')].find((b) => /Show/.test(b.textContent)), 'close filters');

console.log('\nSearching for several things at once');
await mount(el(Dashboard), '/?q=raju+singh+%2B+sonu+nigam+%7C+event');
await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
const readBack = document.querySelector('.query-read');
check('the line under the box says how the search was read', !!readBack
  && [...readBack.querySelectorAll('.query-part')].map((p) => p.textContent).join() === 'raju singh,sonu nigam,event'
  && /and/i.test(readBack.textContent) && /or/i.test(readBack.textContent), readBack?.textContent);
await press(document.querySelector('.info-tip[aria-label="About search"]'), 'About search');
const pop = document.querySelector('.info-pop')?.textContent ?? '';
check('the “i” explains and, +, comma, or, | and quotes', ['and', '+', 'or', '|', 'quotes', 'Raju Singh and Sonu Nigam'].every((w) => pop.includes(w)), pop.slice(0, 120));
check('and the box hints at it', /Raju Singh \+ Sonu Nigam/.test(document.querySelector('.searchbar.lg input')?.getAttribute('placeholder') ?? ''));

console.log('\nA file’s tags');
await mount(el(AssetList, { assets: [{ ...asset, tags: ['Romantic', 'Promo', 'Hindi', 'Launch Week'] }], onOpen: () => {} }));
const rowTags = [...document.querySelectorAll('.tbl .row-tags .tag')].map((t) => t.textContent);
check('a file’s row shows its tags', rowTags.slice(0, 3).join() === 'Romantic,Promo,Hindi', rowTags.join());
check('and how many more there are', rowTags[3] === '+1', rowTags.join());
await mount(el(AssetList, { assets: [asset], onOpen: () => {} }));
check('a file with none shows none', !document.querySelector('.tbl .row-tags'));

console.log('\nAdding a tag');
let picked = [];
const before = calls.length;
await mount(el(TagPicker, { value: [], onChange: (v) => { picked = v; } }));
const customBox = document.querySelector('input[placeholder="e.g. Launch Week"]');
await act(async () => {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
  setter.call(customBox, 'Launch Week');
  customBox.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
});
await act(async () => {
  customBox.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
});
await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const after = calls.slice(before);
const similarAt = after.findIndex((c) => c.path === '/tags/similar');
const postAt = after.findIndex((c) => c.path === '/tags' && c.method === 'POST');
check('Enter straight after typing still checks for near spellings first', similarAt >= 0 && postAt > similarAt,
  after.map((c) => `${c.method} ${c.path}`).join(', '));
check('then registers the tag and puts it on the file', after[postAt]?.body?.name === 'Launch Week' && picked.includes('Launch Week'),
  JSON.stringify(after[postAt]?.body));
const fileInto = [...document.querySelectorAll('[aria-label="Which section this tag joins"]')][0];
await press(fileInto, 'section select');
const sectionChoices = [...document.querySelectorAll('.select-menu .select-option-label')].map((o) => o.textContent);
check('Custom is not offered as a section to file into', !sectionChoices.includes('Custom') && sectionChoices.includes('Event'), sectionChoices.join(' | '));
check('tags already added elsewhere are offered as chips', [...document.querySelectorAll('.chip')].some((c) => c.textContent === 'Old label')
  && [...document.querySelectorAll('.chip')].some((c) => c.textContent === 'Zed Launch Week'));
await act(async () => { document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });

console.log('\nFile list: content stage and duration');
const staged = { ...asset, assetId: 'a1', contentStage: 'Final approved assets' };
const untimed = { ...asset, assetId: 'a5', displayName: 'no-length-yet.mp3', durationSec: null, drive: { ...asset.drive, durationSec: null }, contentStage: null };
const durationAsk = calls.length;
await mount(el(AssetList, { assets: [staged, untimed], onOpen: () => {} }));
const heads = [...document.querySelectorAll('.tbl thead th')].map((th) => th.textContent.trim());
check('the list has Content stage and Duration, and no Version', heads.includes('Content stage') && heads.includes('Duration') && !heads.includes('Version'), heads.join(' | '));
check('a file’s stage is shown as a chip', [...document.querySelectorAll('.stage-chip')].some((c) => c.textContent === 'Final approved assets'));
check('a file with no stage says Not set', [...document.querySelectorAll('.stage-chip')].some((c) => c.textContent === 'Not set'));
const firstRowText = document.querySelector('.tbl tbody tr')?.textContent ?? '';
check('a file Drive timed shows its length', firstRowText.includes('2:00'), firstRowText);
await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
const durationCall = calls.slice(durationAsk).find((c) => c.path === '/assets/durations');
check('the ones with no length are asked for, together', durationCall?.body?.assetIds?.join() === 'a5', JSON.stringify(durationCall?.body));
const secondRowText = document.querySelectorAll('.tbl tbody tr')[1]?.textContent ?? '';
check('and shown once the server answers', secondRowText.includes('1:35'), secondRowText);

console.log('\nSearching inside a folder');
const folderSearchAt = calls.length;
await mount(el(FolderDetail), '/folders/fo1?q=sunset');
await act(async () => { await new Promise((r) => setTimeout(r, 350)); });
const searchBox = document.querySelector('.folder-search input');
check('the folder has its own search box', searchBox?.getAttribute('placeholder') === 'Search in Masters…', searchBox?.getAttribute('placeholder'));
check('a search in the address is put in it', searchBox?.value === 'sunset', searchBox?.value);
check('it asks this folder’s search', calls.slice(folderSearchAt).some((c) => c.path === '/folders/fo1/search' && /q=sunset/.test(c.raw)));
const folderSearchText = document.querySelector('.page')?.textContent ?? '';
check('what is in the folder comes first', /In Masters/.test(folderSearchText) && folderSearchText.includes('sunset-master.wav'));
check('then what matches in other folders', /In other folders/.test(folderSearchText));
const elsewhereRows = [...document.querySelectorAll('.elsewhere-row')];
check('one row per folder, with its matches', elsewhereRows.length === 2 && elsewhereRows[0].textContent.includes('sunset-cover.jpg'), String(elsewhereRows.length));
check('the tabs give way to the results', !document.querySelector('.tab'));
FIXTURES['/folders/fo2'] = artworkDetail;
FIXTURES['/assets/a7'] = {
  ...asset, assetId: 'a7', displayName: 'sunset-cover.jpg', family: 'Image', type: 'Song Cover', folderId: 'fo2', folderName: 'Artwork',
  drive: { ...asset.drive, fileId: 'file_sunset_cover', parentId: 'd_fo2' },
  driveWebViewLink: 'https://drive.google.com/file/d/file_sunset_cover/view',
  driveFolderLink: 'https://drive.google.com/drive/folders/d_fo2',
  contentStage: 'Published / used assets', shootDate: '2026-03-14', remarks: 'Used on the poster',
};
FIXTURES['/folders/fo2/search'] = {
  q: 'sunset', folderId: 'fo2', parsed: null,
  inside: { total: 0, data: [], folders: [] },
  elsewhere: { total: 0, folderCount: 0, folders: [] },
};
await press(elsewhereRows[0], 'Artwork row');
check('clicking a folder goes there with the same search', document.body.dataset.where === '/folders/fo2?q=sunset', document.body.dataset.where);
await mount(el(FolderDetail), '/folders/fo1?q=sunset');
await act(async () => { await new Promise((r) => setTimeout(r, 350)); });
await press(document.querySelector('.elsewhere-match'), 'sunset-cover.jpg');
check('clicking a file goes to its folder and opens it', document.body.dataset.where === '/folders/fo2?q=sunset&open=a7', document.body.dataset.where);
check('the file opens there', /sunset-cover\.jpg/.test(document.querySelector('.drawer')?.textContent ?? ''));
const drawerLink = (re) => [...document.querySelectorAll('.drawer a.btn')].find((a) => re.test(a.textContent));
const opened = [];
const realOpen = dom.window.open;
dom.window.open = (url) => { opened.push(url); return null; };
// SK-V6.2.3: one place for each — the Actions menu — not a link in the
// details as well as a button along the bottom.
check('its details do not repeat the Drive buttons', !drawerLink(/Open in Drive|Drive folder/));
await press(document.querySelector('.drawer .drawer-menu-trigger'), 'drawer Actions');
await press(menuItem('Open in Drive'), 'Actions → Open in Drive');
check('Actions → Open in Drive opens the file itself', opened.at(-1) === 'https://drive.google.com/file/d/file_sunset_cover/view', opened.join());
await press(document.querySelector('.drawer .drawer-menu-trigger'), 'drawer Actions');
await press(menuItem('Show in Drive folder'), 'Actions → Show in Drive folder');
check('and Show in Drive folder, the folder it is in', opened.at(-1) === 'https://drive.google.com/drive/folders/d_fo2', opened.join());
const matchDrawerText = document.querySelector('.drawer')?.textContent ?? '';
check('its content stage, shoot date and remarks are shown', matchDrawerText.includes('Published / used assets') && matchDrawerText.includes('Used on the poster') && /Shoot date/.test(matchDrawerText));
await mount(el(AssetList, { assets: [FIXTURES['/assets/a7']], onOpen: () => {} }));
await press(document.querySelector('.tbl .row-menu-trigger'), 'file menu trigger');
await press(menuItem('Open in Drive'), 'Open in Drive');
check('Open in Drive in the ⋮ menu opens the file itself', opened.at(-1) === 'https://drive.google.com/file/d/file_sunset_cover/view', opened.join());
await press(document.querySelector('.tbl .row-menu-trigger'), 'file menu trigger');
await press(menuItem('Show in Drive folder'), 'Show in Drive folder');
check('Show in Drive folder opens the folder it is in', opened.at(-1) === 'https://drive.google.com/drive/folders/d_fo2', opened.join());
dom.window.open = realOpen;
delete FIXTURES['/folders/fo2'];
delete FIXTURES['/folders/fo2/search'];

console.log('\nTag sections on Manage tags');
await mount(el(ManageTags));
await press(statusBtn('All'), 'All');
const moveSelect = document.querySelector('[aria-label="Section for Romantic"]');
check('each tag has a menu to move it to another section', !!moveSelect, '');
await press(moveSelect, 'Romantic section menu');
const moveChoices = [...document.querySelectorAll('.select-menu .select-option-label')].map((o) => o.textContent);
check('every section is offered, Custom included', ['Mood / theme', 'Event', 'Artist', 'Custom'].every((n) => moveChoices.includes(n)), moveChoices.join(' | '));
const moveAt = calls.length;
await press([...document.querySelectorAll('.select-menu .select-option')].find((o) => o.textContent.includes('Event')), 'Event');
const moveCall = calls.slice(moveAt).find((c) => c.method === 'PATCH' && /\/tags\/manage\/romantic\/section$/.test(c.path));
check('choosing one moves the tag there, for everybody', moveCall?.body?.group === 'Event', JSON.stringify(moveCall?.body));
await press([...document.querySelectorAll('.btn')].find((b) => /New section/.test(b.textContent)), 'New section');
const sectionInput = document.querySelector('#new-tag-section');
check('New section asks for a name', !!sectionInput);
await act(async () => {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
  setter.call(sectionInput, 'Shoot location');
  sectionInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
});
const createAt = calls.length;
await press([...document.querySelectorAll('.btn')].find((b) => /Create section/.test(b.textContent)), 'Create section');
const createCall = calls.slice(createAt).find((c) => c.method === 'POST' && c.path === '/tags/sections');
check('and creates it', createCall?.body?.name === 'Shoot location', JSON.stringify(createCall?.body));

console.log('\nA new section from the tag picker');
await mount(el(TagPicker, { value: [], onChange: () => {} }));
await press([...document.querySelectorAll('[aria-label="Which section this tag joins"]')][0], 'section select');
const pickerChoices = [...document.querySelectorAll('.select-menu .select-option-label')].map((o) => o.textContent);
check('adding a tag offers a new section', pickerChoices.some((t) => /New section/.test(t)), pickerChoices.join(' | '));
const nameSection = async (text) => {
  const box = document.querySelector('[aria-label="Name of the new section"]');
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
    setter.call(box, text);
    box.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  await press([...document.querySelectorAll('.btn')].find((b) => /Create section/.test(b.textContent)), 'Create section');
};
await press([...document.querySelectorAll('.select-menu .select-option')].find((o) => /New section/.test(o.textContent)), 'New section…');
await nameSection('Format');
const clashText = document.querySelector('.note[role="alert"]')?.textContent ?? '';
check('a name like a section there is asks which was meant', /Did you mean/.test(clashText) && clashText.includes('Media Format'), clashText);
const sectionAt = calls.length;
await press([...document.querySelectorAll('.btn')].find((b) => /add “Format” as a separate section/.test(b.textContent)), 'create anyway');
const forced = calls.slice(sectionAt).find((c) => c.method === 'POST' && c.path === '/tags/sections');
check('and “add it anyway” makes it once confirmed', forced?.body?.name === 'Format' && forced?.body?.force === true, JSON.stringify(forced?.body));
await press([...document.querySelectorAll('[aria-label="Which section this tag joins"]')][0], 'section select');
await press([...document.querySelectorAll('.select-menu .select-option')].find((o) => /New section/.test(o.textContent)), 'New section…');
await nameSection('event');
const sameText = document.querySelector('.note[role="alert"]')?.textContent ?? '';
check('the same name says it exists and offers it', /“Event” already exists/.test(sameText), sameText);
await press([...document.querySelectorAll('.btn')].find((b) => /Use “Event”/.test(b.textContent)), 'Use Event');
check('choosing it files the tag there, with no new section',
  !document.querySelector('[aria-label="Name of the new section"]') && document.querySelector('[aria-label="Which section this tag joins"]')?.textContent.includes('Event'),
  document.querySelector('[aria-label="Which section this tag joins"]')?.textContent);

console.log('\nSidebar, version and theme');
localStorage.setItem('gcloud.tour.done', '1');
localStorage.removeItem('gcloud.nav-pinned');
const shellAt = async () => {
  if (root) { await act(async () => { root.unmount(); }); }
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root'));
  await act(async () => {
    root.render(el(QueryClientProvider, { client: qc }, el(ToastHost, null,
      el(MemoryRouter, { initialEntries: ['/'] }, el(Where), el(Routes, null,
        el(Route, { element: el(Shell) },
          el(Route, { path: '/', element: el('div', { className: 'page' }, 'Home page') }),
          el(Route, { path: '/folders', element: el('div', { className: 'page' }, 'Folders page') })))))));
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
};
await shellAt();
const sidebar = () => document.querySelector('.sidebar');
const wait = (ms) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const foot = document.querySelector('.sidebar-foot');
check('the version is in the sidebar', foot?.querySelector('.build-tag')?.textContent === BUILD_TAG, foot?.textContent);
check('just above whoever is signed in',
  !!foot && foot.firstElementChild?.classList.contains('build-tag') && /Test Admin/.test(foot.lastElementChild?.textContent ?? ''));
check('and no longer at the foot of the page', !document.querySelector('.main > footer'));
check('the version is the next one, without SK', BUILD_TAG === 'V6.4.1', BUILD_TAG);
const versionBtn = foot?.querySelector('button.build-tag');
check('the version is a button', !!versionBtn && versionBtn.getAttribute('aria-haspopup') === 'dialog');
await press(versionBtn, 'version');
const versionDialog = document.querySelector('.modal[aria-label="What’s new"]');
check('clicking it opens What’s new', !!versionDialog);
check('naming this version and its day', /V6\.4\.1/.test(versionDialog?.querySelector('.modal-head')?.textContent ?? ''), versionDialog?.querySelector('.modal-head')?.textContent);
check('with what this version changed', /In this version/.test(versionDialog?.textContent ?? '') && versionDialog.querySelectorAll('section:first-of-type .version-notes li').length > 0);
const earlierVersions = [...(versionDialog?.querySelectorAll('details.version-earlier summary .version-tag') ?? [])].map((n) => n.textContent);
check('and every version before it, folded', earlierVersions[0] === 'V6.4.0' && earlierVersions.includes('V6.0.0') && !earlierVersions.includes('V6.4.1')
  && !earlierVersions.some((v) => v.startsWith('SK')), earlierVersions.slice(0, 4).join());
await act(async () => { document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
check('Escape closes it', !document.querySelector('.modal[aria-label="What’s new"]'));
await press(foot?.querySelector('button.build-tag'), 'version');
await press([...document.querySelectorAll('.modal-foot .btn')].find((b) => b.textContent.trim() === 'Close'), 'Close');
check('and so does Close', !document.querySelector('.modal[aria-label="What’s new"]'));
check('the sidebar starts closed', !sidebar().classList.contains('expanded'));
await act(async () => { sidebar().dispatchEvent(new dom.window.MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body })); });
await wait(150);
check('pointing at it opens it', sidebar().classList.contains('expanded'));
await act(async () => { sidebar().dispatchEvent(new dom.window.MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })); });
await wait(320);
check('and it closes by itself when the pointer leaves', !sidebar().classList.contains('expanded'));
await act(async () => { sidebar().dispatchEvent(new dom.window.MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body })); });
await wait(150);
await press([...document.querySelectorAll('.sidebar .nav-item')].find((a) => /Folders/.test(a.textContent)), 'Folders link');
await wait(20);
check('picking a page closes it', document.body.dataset.where === '/folders' && !sidebar().classList.contains('expanded'), document.body.dataset.where);
const pin = document.querySelector('.nav-pin');
check('a pin offers to lock it open', pin?.getAttribute('aria-pressed') === 'false');
await press(pin, 'pin');
check('locking keeps it open', sidebar().classList.contains('expanded') && document.querySelector('.shell').classList.contains('nav-pinned'));
check('and is remembered on this device', localStorage.getItem('gcloud.nav-pinned') === '1');
await act(async () => { sidebar().dispatchEvent(new dom.window.MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })); });
await wait(320);
check('locked, it stays open when the pointer leaves', sidebar().classList.contains('expanded'));
await shellAt();
check('a reload keeps it locked', document.querySelector('.shell').classList.contains('nav-pinned'));
await press(document.querySelector('.nav-pin'), 'unpin');
check('unlocking lets it close again', localStorage.getItem('gcloud.nav-pinned') === '0' && !document.querySelector('.shell').classList.contains('nav-pinned'));
check('the theme is no longer in the top bar', !document.querySelector('.topbar .theme-toggle'));
await press(document.querySelector('.user-button'), 'profile');
const themeRadios = [...document.querySelectorAll('.user-menu [role="radio"]')];
check('the profile menu offers light, dark and system',
  themeRadios.map((b) => b.textContent.trim()).join() === 'Light,Dark,System', themeRadios.map((b) => b.textContent.trim()).join());
check('the menu holds the sidebar open while it is up', sidebar().classList.contains('expanded'));
await press(themeRadios.find((b) => /Dark/.test(b.textContent)), 'Dark');
check('choosing Dark paints the page dark', document.documentElement.getAttribute('data-theme') === 'dark'
  && localStorage.getItem('gcloud.theme') === 'dark' && useTheme.getState().pref === 'dark');
const darkRadio = [...document.querySelectorAll('.user-menu [role="radio"]')].find((b) => /Dark/.test(b.textContent));
check('and it shows as chosen', darkRadio?.getAttribute('aria-checked') === 'true');
await press([...document.querySelectorAll('.user-menu [role="radio"]')].find((b) => /System/.test(b.textContent)), 'System');
check('System goes back to the device’s setting', localStorage.getItem('gcloud.theme') === 'system');

console.log('\nDismissal');
await mount(el(AssetList, { assets: [asset], onOpen: () => {} }));
await press(document.querySelector('.tbl .row-menu-trigger'), 'file menu trigger');
check('the menu is open', !!document.querySelector('.row-menu'));
await act(async () => {
  document.body.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
});
check('a press outside closes it', !document.querySelector('.row-menu'));
await press(document.querySelector('.tbl .row-menu-trigger'), 'file menu trigger');
await act(async () => {
  document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
});
check('Escape closes it', !document.querySelector('.row-menu'));
await press(document.querySelector('.tbl .row-menu-trigger'), 'file menu trigger');
await press(document.querySelector('.tbl .row-menu-trigger'), 'file menu trigger');
check('pressing the trigger again closes it', !document.querySelector('.row-menu'));

// ── SK-V6.2.3: links on a file, and time stamps ─────────────────────────────
// A block of its own, so its names do not collide with the checks above.
{
console.log('\nLinks on a file');
const typeInto = async (node, value, what) => {
  if (!node) { failures.push(`nothing to type into: ${what}`); throw new Error(`missing element: ${what}`); }
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
    setter.call(node, value);
    node.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
};
const linked = {
  ...asset, assetId: 'a8', displayName: 'hook.wav', durationSec: 120, contentStage: 'Final approved assets',
  drive: { ...asset.drive, fileId: 'f8', name: 'hook.wav' },
  links: [{ url: 'https://www.instagram.com/p/abc', label: 'Instagram reel', addedAt: new Date().toISOString(), addedBy: 'u1', addedByName: 'Test Admin' }],
  chapters: [],
};
FIXTURES['/assets/a8'] = linked;
const clicked = [];
const realAnchorClick = dom.window.HTMLAnchorElement.prototype.click;
dom.window.HTMLAnchorElement.prototype.click = function click() { clicked.push({ href: this.href, download: this.download }); };
let clipPolls = 0;
const baseFetch = globalThis.fetch;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, init = {}) => {
  const path = String(url).replace(/^.*\/api/, '').split('?')[0];
  const method = init.method || 'GET';
  const body = init.body ? JSON.parse(init.body) : null;
  if (path === '/assets/a8/preview' && method === 'POST') {
    calls.push({ method, path, raw: String(url), body });
    return json({ url: 'http://localhost:8101/api/files/tok8', thumbUrl: null, expiresIn: 3600 });
  }
  if (path === '/assets/a8/chapters' && method === 'POST') {
    calls.push({ method, path, raw: String(url), body });
    const chapter = { id: 'ch_1', ...body, createdAt: new Date().toISOString() };
    linked.chapters = [chapter];
    return json({ chapter, chapters: [chapter] }, 201);
  }
  if (path === '/assets/a8/chapters/bulk' && method === 'POST') {
    calls.push({ method, path, raw: String(url), body });
    const fresh = body.chapters.map((c, i) => ({ id: `ch_b${i}`, ...c, createdAt: new Date().toISOString() }));
    linked.chapters = [...linked.chapters, ...fresh].sort((a, b) => a.startSec - b.startSec);
    return json({ added: fresh.length, skipped: 0, chapters: linked.chapters }, 201);
  }
  if (path === '/assets/a8/chapters/ch_1/clip' && method === 'POST') {
    calls.push({ method, path, raw: String(url), body });
    clipPolls = 0;
    return json({ jobId: 'clip_1', assetId: 'a8', chapterId: 'ch_1', status: 'running', progress: 0.4, filename: 'hook - Hook (0m10s-0m20.5s).wav', sizeBytes: null, error: null, startSec: 10, endSec: 20.5 }, 202);
  }
  if (path === '/assets/a8/clips/clip_1') {
    calls.push({ method, path, raw: String(url), body });
    clipPolls += 1;
    return json({
      jobId: 'clip_1', assetId: 'a8', chapterId: 'ch_1', status: 'ready', progress: 1, filename: 'hook - Hook (0m10s-0m20.5s).wav',
      sizeBytes: 2_880_000, error: null, startSec: 10, endSec: 20.5, url: 'http://localhost:8101/api/files/cliptok',
    });
  }
  return baseFetch(url, init);
};
const before = useSession.getState().user;
useSession.setState({ user: { ...before, permissions: [...before.permissions, 'asset:download'] } });

await mount(el(AssetList, { assets: [linked], onOpen: () => {} }));
await press(document.querySelector('.tbl .row-menu-trigger'), 'file menu trigger');
const linkHeading = document.querySelector('.row-menu .row-menu-heading');
check('the ⋮ menu lists the file’s link under a heading', /Link/.test(linkHeading?.textContent ?? ''), linkHeading?.textContent);
check('with an ⓘ that says what the links are', !!linkHeading?.querySelector('button[aria-label="About link"]'));
const linkItem = document.querySelector('.row-menu a.row-menu-item');
check('the link opens the address, in a new tab, without handing over this page',
  linkItem?.getAttribute('href') === 'https://www.instagram.com/p/abc' && linkItem?.getAttribute('target') === '_blank' && /noopener/.test(linkItem?.getAttribute('rel') ?? ''),
  linkItem?.outerHTML.slice(0, 160));
check('named by its label, its site beside it', /Instagram reel/.test(linkItem?.textContent ?? '') && /instagram\.com/.test(linkItem?.textContent ?? ''));
const withDownload = [...document.querySelectorAll('.row-menu-item')].map((b) => b.textContent.trim());
check('Download is there for somebody who may download', withDownload.includes('Download'), withDownload.join(', '));
await act(async () => { document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });

await mount(el(AssetDrawer, { assetId: 'a8', onClose: () => {} }));
await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
check('the file’s window shows its links', !!document.querySelector('.drawer .link-chip[href="https://www.instagram.com/p/abc"]'));
await press(document.querySelector('.drawer .drawer-menu-trigger'), 'drawer Actions');
check('and its Actions menu lists them too', !!document.querySelector('.row-menu a.row-menu-item[href="https://www.instagram.com/p/abc"]'));
await press(menuItem('Edit file'), 'Edit file');
check('Edit file opens with the link already in it', document.querySelector('.modal input[aria-label="Link 1 address"]')?.value === 'https://www.instagram.com/p/abc');
const addAnother = [...document.querySelectorAll('.modal button')].find((b) => /Add another link/.test(b.textContent));
check('and offers Add another link', !!addAnother);
await press(addAnother, 'Add another link');
const second = document.querySelector('.modal input[aria-label="Link 2 address"]');
check('a second link row appears', !!second);
await typeInto(second, 'not a link', 'Link 2 address');
const saveBtn = () => [...document.querySelectorAll('.modal-foot .btn')].find((b) => /Save changes/.test(b.textContent));
check('a link that is not a web address is flagged where it was typed', /not a web address|cannot contain spaces/.test(document.querySelector('.modal .link-row-problem')?.textContent ?? ''), document.querySelector('.modal .link-row-problem')?.textContent);
check('and Save waits until it is put right', saveBtn()?.disabled === true);
await typeInto(second, 'youtu.be/xyz', 'Link 2 address');
await typeInto(document.querySelector('.modal input[aria-label="Link 2 label"]'), 'YouTube short', 'Link 2 label');
check('an address without https:// is fine', saveBtn()?.disabled === false && !document.querySelector('.modal .link-row-problem'));
await press(saveBtn(), 'Save changes');
await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
const linkPatch = calls.filter((c) => c.method === 'PATCH' && c.path === '/assets/a8').at(-1);
check('both links are saved, in order, each with its label',
  JSON.stringify(linkPatch?.body?.links) === JSON.stringify([{ url: 'https://www.instagram.com/p/abc', label: 'Instagram reel' }, { url: 'youtu.be/xyz', label: 'YouTube short' }]),
  JSON.stringify(linkPatch?.body?.links));

console.log('\nTime stamps');
await mount(el(AssetDrawer, { assetId: 'a8', onClose: () => {} }));
await act(async () => { await new Promise((r) => setTimeout(r, 120)); });
const panel = document.querySelector('.drawer .chapters');
check('an audio file has a Time stamps panel', !!panel);
const player = document.querySelector('.drawer audio');
check('under its player', !!player);
// jsdom plays nothing: stand in for the media element's clock and buttons.
let clock = 0;
const played = [];
let pauses = 0;
if (player) {
  Object.defineProperty(player, 'readyState', { configurable: true, get: () => 4 });
  Object.defineProperty(player, 'currentTime', { configurable: true, get: () => clock, set: (v) => { clock = v; } });
  Object.defineProperty(player, 'paused', { configurable: true, get: () => played.length === pauses });
  player.play = () => { played.push(clock); player.dispatchEvent(new dom.window.Event('play')); return Promise.resolve(); };
  player.pause = () => { pauses += 1; player.dispatchEvent(new dom.window.Event('pause')); };
}
await press([...panel.querySelectorAll('button')].find((b) => /Add time stamp/.test(b.textContent)), 'Add time stamp');
const chapterForm = document.querySelector('.drawer .chapter-form');
check('Add time stamp opens a form: name, start and end', !!chapterForm && !!chapterForm.querySelector('#chapter-start') && !!chapterForm.querySelector('#chapter-end'));
const fieldOrder = [...(chapterForm?.querySelectorAll('input') ?? [])].map((i) => i.id);
check('laid out as it is written: Start at : End at - Chapter name',
  JSON.stringify(fieldOrder) === JSON.stringify(['chapter-start', 'chapter-end', 'chapter-title'])
  && /Start at[\s\S]*:[\s\S]*End at[\s\S]*-[\s\S]*Chapter name/.test(chapterForm?.textContent ?? ''),
  `${fieldOrder.join(',')} | ${chapterForm?.textContent}`);
check('and says how long the file is', /This recording is 2:00 long/.test(chapterForm?.textContent ?? ''), chapterForm?.textContent);
check('the start is filled in from where the player is', chapterForm?.querySelector('#chapter-start')?.value === '0:00', chapterForm?.querySelector('#chapter-start')?.value);
const addChapter = () => [...document.querySelectorAll('.drawer .chapter-form button')].find((b) => /Add time stamp/.test(b.textContent));
const chapterAlert = () => document.querySelector('.drawer .chapter-form [role="alert"]')?.textContent ?? '';
await typeInto(chapterForm.querySelector('input[aria-label="Chapter name"]'), 'Hook', 'Chapter name');
await typeInto(chapterForm.querySelector('#chapter-start'), '0:10', 'start');
await typeInto(chapterForm.querySelector('#chapter-end'), '0:05', 'end');
await press(addChapter(), 'Add time stamp');
check('an end before the start is refused, saying why', /end has to come after the start/.test(chapterAlert()), chapterAlert());
await typeInto(chapterForm.querySelector('#chapter-end'), '1:15', 'end');
check('1:15 on a 2:00 recording fits: no warning', !/past the end/.test(chapterAlert()), chapterAlert());
await typeInto(chapterForm.querySelector('#chapter-end'), '2:30', 'end');
check('2:30 on a 2:00 recording: said at once, with the length',
  /The end is past the end of the recording, which is 2:00 long/.test(chapterAlert()), chapterAlert());
check('the box it is about is marked', chapterForm.querySelector('#chapter-end')?.getAttribute('aria-invalid') === 'true');
await typeInto(chapterForm.querySelector('#chapter-start'), '2:10', 'start');
check('a start past the end too', /The start is past the end of the recording/.test(chapterAlert()), chapterAlert());
await typeInto(chapterForm.querySelector('#chapter-start'), '0:10', 'start');
await press(addChapter(), 'Add time stamp');
check('nothing is sent while it is wrong', !calls.some((c) => c.path === '/assets/a8/chapters'));
await typeInto(chapterForm.querySelector('#chapter-end'), '0:20.5', 'end');
await press(addChapter(), 'Add time stamp');
await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
const sent = calls.find((c) => c.method === 'POST' && c.path === '/assets/a8/chapters');
check('the chapter is sent in seconds, to the millisecond', JSON.stringify(sent?.body) === JSON.stringify({ title: 'Hook', startSec: 10, endSec: 20.5 }), JSON.stringify(sent?.body));
const chapterRow = document.querySelector('.drawer .chapter-row');
check('and listed as Start : End - Name, with its length', /0:10 : 0:20\.5 - Hook/.test(chapterRow?.querySelector('.chapter-line')?.textContent ?? '') && /10\.5 s/.test(chapterRow?.textContent ?? ''), chapterRow?.textContent);

await press(document.querySelector('.drawer button[aria-label="Play Hook"]'), 'Play Hook');
check('clicking it plays from its start', played.at(-1) === 10 && clock === 10, `${played.join()} @ ${clock}`);
clock = 15;
await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
check('and keeps playing inside it', pauses === 0);
clock = 20.5;
await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
check('and stops at its end', pauses === 1, String(pauses));

await press(document.querySelector('.drawer button[aria-label="Download Hook"]'), 'Download Hook');
check('Download starts a cut of just that chapter', calls.some((c) => c.method === 'POST' && c.path === '/assets/a8/chapters/ch_1/clip'));
check('and says how far it has got', /Cutting 40%/.test(document.querySelector('.drawer button[aria-label="Download Hook"]')?.textContent ?? ''), document.querySelector('.drawer button[aria-label="Download Hook"]')?.textContent);
await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
check('it asks until the cut is ready', clipPolls >= 1, String(clipPolls));
check('then saves it under the chapter’s name', clicked.at(-1)?.href === 'http://localhost:8101/api/files/cliptok' && clicked.at(-1)?.download === 'hook - Hook (0m10s-0m20.5s).wav', JSON.stringify(clicked.at(-1)));

console.log('\nCopy all, and Paste list');
const copied = [];
const hadClipboard = Object.getOwnPropertyDescriptor(dom.window.navigator, 'clipboard');
Object.defineProperty(dom.window.navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { copied.push(t); } } });
const toolBtn = (re) => [...document.querySelectorAll('.drawer .chapters-tools button')].find((b) => re.test(b.textContent));
await press(toolBtn(/Copy all/), 'Copy all');
await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
check('Copy all puts every time stamp on the clipboard, as Start : End - Name', copied.at(-1) === '0:10 : 0:20.5 - Hook', JSON.stringify(copied.at(-1)));
check('and says how many it copied', /Copied 1 time stamp/.test(document.body.textContent));

const typeArea = async (node, value, what) => {
  if (!node) { failures.push(`nothing to type into: ${what}`); throw new Error(`missing element: ${what}`); }
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(node, value);
    node.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
};
await press(toolBtn(/Paste list/), 'Paste list');
const pasteBox = () => document.querySelector('.modal textarea[aria-label="Time stamps, one a line"]');
check('Paste list opens a box for a list', !!pasteBox());
const addAll = () => [...document.querySelectorAll('.modal-foot .btn')].find((b) => /Add .*time stamp/.test(b.textContent));
await typeArea(pasteBox(), '0:30 : 0:45 - Verse\n1:00 : 2:30 - Too long', 'paste box');
const previewText = () => document.querySelector('.modal .chapter-preview')?.textContent ?? '';
check('a line past the end is shown, by its number, before anything is sent',
  /Line 2:.*past the end of the recording/.test(previewText()), previewText());
check('and nothing can be added while a line is wrong', addAll()?.disabled === true);
await typeArea(pasteBox(), '0:30 : 0:45 - Verse\n1:00 – 1:30.25 Chorus', 'paste box');
check('lines in the same form, or close to it, are read', /0:30 : 0:45 - Verse/.test(previewText()) && /1:00 : 1:30\.25 - Chorus/.test(previewText()), previewText());
check('Add says how many', /Add 2 time stamps/.test(addAll()?.textContent ?? '') && addAll()?.disabled === false, addAll()?.textContent);
await typeArea(pasteBox(), '0:00 Intro\n0:30 Verse', 'paste box');
check('“0:00 Intro” lines end where the next starts, the last at the end of the file',
  /0:00 : 0:30 - Intro/.test(previewText()) && /0:30 : 2:00 - Verse/.test(previewText()), previewText());
await typeArea(pasteBox(), '0:30 : 0:45 - Verse\n1:00 : 1:30.25 - Chorus', 'paste box');
await press(addAll(), 'Add 2 time stamps');
await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
const bulkSent = calls.filter((c) => c.method === 'POST' && c.path === '/assets/a8/chapters/bulk').at(-1);
check('they go in one request, in seconds',
  JSON.stringify(bulkSent?.body?.chapters) === JSON.stringify([{ title: 'Verse', startSec: 30, endSec: 45 }, { title: 'Chorus', startSec: 60, endSec: 90.25 }]),
  JSON.stringify(bulkSent?.body));
const lines = [...document.querySelectorAll('.drawer .chapter-line')].map((n) => n.textContent.replace(/\s+/g, ' ').trim());
check('and the list shows all three, in play order', lines.join(' | ') === '0:10 : 0:20.5 - Hook | 0:30 : 0:45 - Verse | 1:00 : 1:30.25 - Chorus', lines.join(' | '));
await press(toolBtn(/Copy all/), 'Copy all');
await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
check('Copy all then copies all three, one a line', copied.at(-1) === '0:10 : 0:20.5 - Hook\n0:30 : 0:45 - Verse\n1:00 : 1:30.25 - Chorus', JSON.stringify(copied.at(-1)));
if (hadClipboard) Object.defineProperty(dom.window.navigator, 'clipboard', hadClipboard);
else delete dom.window.navigator.clipboard;

globalThis.fetch = baseFetch;
dom.window.HTMLAnchorElement.prototype.click = realAnchorClick;
useSession.setState({ user: before });
delete FIXTURES['/assets/a8'];
}
// ── SK-V6.2.4: Artists, Songs and Events; dropdowns A to Z; tag order and search ──
{
const { DirectoryList, DirectoryDetail } = await server.ssrLoadModule('/src/features/directory/Directory.tsx');
const { Select, sortOptions } = await server.ssrLoadModule('/src/components/Select.tsx');
const typeInto = async (node, value, what) => {
  if (!node) { failures.push(`nothing to type into: ${what}`); throw new Error(`missing element: ${what}`); }
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
    setter.call(node, value);
    node.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
};
const wait = (ms) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mountAt = async (element, pattern, url) => {
  if (root) { await act(async () => { root.unmount(); }); }
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root'));
  await act(async () => {
    root.render(el(QueryClientProvider, { client: qc }, el(ToastHost, null,
      el(MemoryRouter, { initialEntries: [url] }, el(Where), el(Routes, null, el(Route, { path: pattern, element }))))));
  });
  await wait(100);
};

const entry = (name, extra = {}) => ({
  key: name.toLowerCase().replace(/[^a-z0-9]/g, ''), name, tagged: true, release: false,
  fileCount: 0, folderCount: 0, totalBytes: 0, byFamily: {}, ...extra,
});
const zephyr = entry('Zephyr Quill', { fileCount: 4, folderCount: 2, totalBytes: 4000, byFamily: { Audio: 2, Video: 1, Document: 1 } });
FIXTURES['/directory/artists'] = {
  kind: 'artists', section: 'Artist', total: 4,
  data: [entry('Aasha'), entry('Mira Solace', { release: true, tagged: false, fileCount: 1, totalBytes: 10, byFamily: { Audio: 1 } }), zephyr, entry('Beta 10', { fileCount: 2, byFamily: { Image: 2 } })],
};
FIXTURES['/directory/artists/Zephyr%20Quill'] = { kind: 'artists', section: 'Artist', ...zephyr, releaseId: null };
const baseFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const path = String(url).replace(/^.*\/api/, '').split('?')[0];
  if (/^\/directory\/artists\/./.test(path) && !FIXTURES[path]) {
    calls.push({ method: init.method || 'GET', path, raw: String(url), body: null });
    return new Response(JSON.stringify({ title: 'Not Found', status: 404, detail: 'No artist called that.' }), { status: 404, headers: { 'content-type': 'application/problem+json' } });
  }
  return baseFetch(url, init);
};

console.log('\nArtists, Songs and Events');
localStorage.removeItem('gcloud.directory.layout');
localStorage.removeItem('gcloud.directory.withFiles');
await mount(el(DirectoryList, { kind: 'artists' }));
const dirNames = () => [...document.querySelectorAll('.directory-rows .row-title, .directory-cards .directory-name')].map((n) => n.textContent);
check('every artist tag is listed, A to Z, numbers in number order', dirNames().join() === 'Aasha,Beta 10,Mira Solace,Zephyr Quill', dirNames().join());
check('the count says how many', /4 artists/.test(document.querySelector('.page-head')?.textContent ?? ''));
const zRow = [...document.querySelectorAll('.directory-rows .row-item')].find((r) => /Zephyr Quill/.test(r.textContent));
check('a row says what kinds of file and how many', /2 audio · 1 video · 1 document/.test(zRow?.textContent ?? '') && /4 files · 2 folders/.test(zRow?.textContent ?? ''), zRow?.textContent);
check('and opens that artist’s page', zRow?.getAttribute('href') === '/artists/name/Zephyr%20Quill', zRow?.getAttribute('href'));
const layoutBtn = (label) => [...document.querySelectorAll('[aria-label="Layout"] button')].find((b) => b.textContent.trim() === label);
check('List or Blocks: the person chooses', !!layoutBtn('List') && !!layoutBtn('Blocks') && layoutBtn('List')?.getAttribute('aria-pressed') === 'true');
await press(layoutBtn('Blocks'), 'Blocks');
check('Blocks shows a block per artist', document.querySelectorAll('.directory-cards .directory-card').length === 4 && !document.querySelector('.directory-rows'));
check('and is remembered', localStorage.getItem('gcloud.directory.layout') === 'blocks');
await mount(el(DirectoryList, { kind: 'artists' }));
check('next time it opens as blocks', document.querySelectorAll('.directory-card').length === 4);
await press(layoutBtn('List'), 'List');
await press(document.querySelector('[aria-label="Sort artists"]'), 'sort artists');
const sortLabels = [...document.querySelectorAll('.select-menu .select-option-label')].map((o) => o.textContent);
check('a sort list keeps its own order', sortLabels.join(' | ') === 'Name — A to Z | Name — Z to A | Most files first | Fewest files first', sortLabels.join(' | '));
await press([...document.querySelectorAll('.select-option')].find((o) => /Z to A/.test(o.textContent)), 'Z to A');
check('Z to A turns the list round', dirNames().join() === 'Zephyr Quill,Mira Solace,Beta 10,Aasha', dirNames().join());
await press(document.querySelector('[aria-label="Sort artists"]'), 'sort artists');
await press([...document.querySelectorAll('.select-option')].find((o) => /Most files/.test(o.textContent)), 'Most files');
check('Most files first', dirNames()[0] === 'Zephyr Quill' && dirNames()[1] === 'Beta 10', dirNames().join());
await press(document.querySelector('.check-line input'), 'Only with files');
check('Only with files leaves out a name nothing is about', !dirNames().includes('Aasha') && dirNames().length === 3, dirNames().join());
await press(document.querySelector('.check-line input'), 'Only with files');
await typeInto(document.querySelector('input[aria-label="Filter artists"]'), 'quill', 'filter');
await wait(220);
check('the filter narrows by name', dirNames().join() === 'Zephyr Quill', dirNames().join());

await mountAt(el(DirectoryDetail, { kind: 'artists' }), '/artists/name/:name', '/artists/name/Zephyr%20Quill');
await wait(120);
check('an artist’s page is headed with the name', document.querySelector('.directory-head h1')?.textContent === 'Zephyr Quill', document.querySelector('.directory-head h1')?.textContent);
check('says it is an Artist tag, and how many files and folders', /Artist tag/.test(document.querySelector('.directory-head')?.textContent ?? '')
  && /Files\s*4/.test(document.querySelector('.directory-head')?.textContent ?? '') && /Folders\s*2/.test(document.querySelector('.directory-head')?.textContent ?? ''),
  document.querySelector('.directory-head')?.textContent);
const scoped = calls.filter((c) => c.path === '/search/grouped').at(-1)?.raw ?? '';
check('its files are found like a search, scoped to the name', /about=Zephyr(\+|%20)Quill/.test(scoped), scoped);
const inventoryCall = calls.filter((c) => c.path === '/search/inventory').at(-1)?.raw ?? '';
check('with its folders and kinds of file above them', /about=Zephyr(\+|%20)Quill/.test(inventoryCall) && !!document.querySelector('.inventory, .search-inventory, [aria-label*="nventory"]'), inventoryCall);
check('and a way back to every artist', document.querySelector('a[href="/artists"]')?.textContent.includes('All artists'));
await mountAt(el(DirectoryDetail, { kind: 'artists' }), '/artists/name/:name', '/artists/name/Nobody%20Here');
await wait(120);
check('a name that is not there says so', /No artist called “Nobody Here”/.test(document.body.textContent), document.querySelector('.page')?.textContent.slice(0, 120));
globalThis.fetch = baseFetch;

console.log('\nDropdowns read A to Z');
const opts = [
  { value: '', label: 'Not set' }, { value: 'c', label: 'Cherry' }, { value: 'a', label: 'apple' },
  { value: 'b10', label: 'Banana 10' }, { value: 'b9', label: 'Banana 9' }, { value: '__add', label: '+ Add a new one…' },
];
check('A to Z, whatever the case, numbers in number order; “Not set” first and “Add…” last',
  sortOptions(opts).map((o) => o.label).join(' | ') === 'Not set | apple | Banana 9 | Banana 10 | Cherry | + Add a new one…',
  sortOptions(opts).map((o) => o.label).join(' | '));
const grouped = [
  { value: 'v2', label: 'Reel', group: 'Video' }, { value: 'v1', label: 'Lyric video', group: 'Video' },
  { value: 'a2', label: 'Stems', group: 'Audio' }, { value: 'a1', label: 'Master', group: 'Audio' },
];
check('in groups, each group A to Z and the groups where they were',
  sortOptions(grouped).map((o) => `${o.group}:${o.label}`).join(' | ') === 'Video:Lyric video | Video:Reel | Audio:Master | Audio:Stems',
  sortOptions(grouped).map((o) => `${o.group}:${o.label}`).join(' | '));
await mount(el(Select, { value: '', onChange: () => {}, options: opts, ariaLabel: 'Fruit' }));
await press(document.querySelector('[aria-label="Fruit"]'), 'Fruit');
const shownOpts = [...document.querySelectorAll('.select-menu .select-option-label')].map((o) => o.textContent);
check('every dropdown shows them so', shownOpts.join(' | ') === 'Not set | apple | Banana 9 | Banana 10 | Cherry | + Add a new one…', shownOpts.join(' | '));
await mount(el(Select, { value: '', onChange: () => {}, options: opts, ariaLabel: 'Fruit', keepOrder: true }));
await press(document.querySelector('[aria-label="Fruit"]'), 'Fruit');
check('unless its order is the point', [...document.querySelectorAll('.select-menu .select-option-label')].map((o) => o.textContent)[1] === 'Cherry');
await act(async () => { document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });

console.log('\nTags: A to Z, Z to A, and one search over them all');
localStorage.removeItem('gcloud.tags.order');
// A Song list long enough to get a search box of its own.
const tagsBefore = FIXTURES['/tags'];
const longSongs = ['Aaona', 'Ankahee Baatein', 'Awargi', 'Beghar', 'Bemazaa', 'Chamkila Chand', 'Dil Se', 'Kabira', 'Zara Zara',
  'Tum Hi Ho', 'Kesariya', 'Raataan Lambiyan', 'Ilahi', 'Phir Le Aaya Dil', 'Agar Tum Saath Ho', 'Channa Mereya'];
FIXTURES['/tags'] = { ...tagsBefore, sections: tagsBefore.sections.map((x) => (x.group === 'Song' ? { ...x, names: longSongs, searchable: true } : x)) };
qc.removeQueries({ queryKey: ['tag-sections'] });
let tagged = [];
await mount(el(TagPicker, { value: ['Sonu Nigam'], onChange: (v) => { tagged = v; } }));
await wait(60);
const sectionChips = (group) => {
  const head = [...document.querySelectorAll('.eyebrow')].find((e) => e.textContent.startsWith(group));
  return [...(head?.parentElement?.parentElement?.querySelectorAll('.wrap-gap .chip:not(.chip-more)') ?? [])].map((c) => c.textContent);
};
const orderBtn = (label) => [...document.querySelectorAll('[aria-label="Tag order"] [role="radio"]')].find((b) => b.textContent === label);
check('the tags offer A–Z and Z–A', !!orderBtn('A–Z') && !!orderBtn('Z–A') && orderBtn('A–Z')?.getAttribute('aria-checked') === 'true');
check('A–Z to start with, what is on the file kept first', sectionChips('Artist').join() === 'Sonu Nigam,Hariharan,Raju Singh', sectionChips('Artist').join());
await press(orderBtn('Z–A'), 'Z–A');
check('Z–A turns every section round', sectionChips('Artist').join() === 'Sonu Nigam,Raju Singh,Hariharan' && sectionChips('Mood / theme').join() === 'Sad,Romantic',
  `${sectionChips('Artist').join()} / ${sectionChips('Mood / theme').join()}`);
check('and is remembered', localStorage.getItem('gcloud.tags.order') === 'za');
await press(orderBtn('A–Z'), 'A–Z');
const allBox = document.querySelector('input[aria-label="Search all tags"]');
check('one box searches every section at once', !!allBox);
await typeInto(allBox, 'launch', 'Search all tags');
const visibleSections = () => [...document.querySelectorAll('.eyebrow')].map((e) => e.textContent.split(' · ')[0]).filter((t) => t !== 'Custom tag');
check('sections with nothing matching step aside', !visibleSections().includes('Mood / theme'), visibleSections().join());
check('and the matches show in every section that has them',
  sectionChips('Event').join() === 'NMACC Launch event,Zed Launch Week' && sectionChips('Song').length === 0,
  `${sectionChips('Event').join()} | ${visibleSections().join()}`);
check('what is on the file stays in sight', sectionChips('Artist').includes('Sonu Nigam'), sectionChips('Artist').join());
await typeInto(allBox, 'nothing like this', 'Search all tags');
check('nothing anywhere: says so, and offers to make it a tag', /No tag matches “nothing like this”/.test(document.body.textContent)
  && !![...document.querySelectorAll('button')].find((b) => /Make it a tag/.test(b.textContent)));
await press([...document.querySelectorAll('button')].find((b) => /Make it a tag/.test(b.textContent)), 'Make it a tag');
check('which puts it in the custom tag box', document.querySelector('input[placeholder="e.g. Launch Week"]')?.value === 'nothing like this');
await typeInto(document.querySelector('input[aria-label="Search all tags"]'), '', 'Search all tags');
const songBox = document.querySelector('input[aria-label="Search Song tags"]');
check('a long section keeps its own search', !!songBox);
await typeInto(songBox, 'dil', 'Search Song tags');
check('which narrows that section alone', sectionChips('Song').join() === 'Dil Se,Phir Le Aaya Dil' && sectionChips('Artist').length === 3, `${sectionChips('Song').join()} / ${sectionChips('Artist').join()}`);
await typeInto(document.querySelector('input[aria-label="Search all tags"]'), 'phir', 'Search all tags');
check('and works with the search over every section', sectionChips('Song').join() === 'Phir Le Aaya Dil', sectionChips('Song').join());
FIXTURES['/tags'] = tagsBefore;
qc.removeQueries({ queryKey: ['tag-sections'] });

await mount(el(ManageTags));
await wait(60);
const manageOrder = (label) => [...document.querySelectorAll('[aria-label="Tag order"] [role="radio"]')].find((b) => b.textContent === label);
const manageShown = () => [...document.querySelectorAll('.page .panel button[aria-expanded] span:nth-child(2)')].map((n) => n.textContent);
check('Manage tags: A–Z, Z–A and Search all tags', !!manageOrder('A–Z') && !!manageOrder('Z–A') && !!document.querySelector('input[aria-label="Search all tags"]'));
await press(manageOrder('Z–A'), 'Z–A');
check('Z–A there too', manageShown().join() === 'Romantic,Sonu,Raju', manageShown().join());
await press(manageOrder('A–Z'), 'A–Z');
check('and back', manageShown().join() === 'Romantic,Raju,Sonu', manageShown().join());
localStorage.removeItem('gcloud.tags.order');
delete FIXTURES['/directory/artists'];
delete FIXTURES['/directory/artists/Zephyr%20Quill'];
}

// ── SK-V6.3.0: changing a link after it went out; Manage access ───────────
console.log('\nChanging a link');
{
  const { ShareDialog } = await server.ssrLoadModule('/src/features/shares/ShareDialog.tsx');
  const typeIn = (node, value) => act(async () => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
    setter.call(node, value);
    node.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  const sent = {
    _id: 'sh9', url: 'http://x/#/s/tok9', target: 'BUNDLE', targetName: 'Picks', assetName: 'Picks',
    audience: 'PUBLIC', audienceLabel: 'Open to all', allowedEmails: [], recipients: [], canDownload: true, maxDownloads: 10,
    note: 'for the label', expiresAt: new Date(Date.now() + 864e5).toISOString(), neverExpires: false, expired: false,
    remainingMs: 864e5, revokedAt: null, fileCount: 2, createdAt: new Date().toISOString(), createdByName: 'Test Admin',
  };
  const draft = { name: 'Picks', query: '', folders: [{ folderId: 'fo1', assetIds: ['a1'] }], assetIds: ['a2'], fileCount: 2, folderCount: 1, totalBytes: 2000 };
  let filesOpened = 0;
  await mount(el(ShareDialog, { bundle: draft, editing: sent, onEditFiles: () => { filesOpened += 1; }, onClose: () => {} }));
  check('Edit opens “Edit the link”', modalTitle() === 'Edit the link', modalTitle());
  const editLabels = [...document.querySelectorAll('.modal .label')].map((l) => l.textContent);
  check('“Manage access” replaces “Who is this link for?”',
    editLabels.includes('Manage access') && !editLabels.some((l) => /Who is this link for/.test(l)), editLabels.join(', '));
  check('the access the link has now is chosen', [...document.querySelectorAll('.modal .choice.on')].some((c) => /Open to all/.test(c.textContent)));
  check('how long it works starts at “As it is”', [...document.querySelectorAll('.modal .chip.on')].some((c) => /^As it is/.test(c.textContent)));
  check('its note is filled in', [...document.querySelectorAll('.modal input')].some((i) => i.value === 'for the label'));
  check('its files are summed up', /2 files/.test(document.querySelector('.edit-files')?.textContent ?? ''));
  await press([...document.querySelectorAll('.edit-files .btn')].find((b) => /Change the files/.test(b.textContent)), 'Change the files');
  check('Change the files hands over to the picker', filesOpened === 1);
  await press([...document.querySelectorAll('.modal .choice')].find((c) => /Specific allocation/.test(c.textContent)), 'Specific allocation');
  check('Save waits for an address', footBtn(/Save changes/)?.disabled === true);
  await typeIn(document.querySelector('.modal input[aria-label="Recipient email"]'), 'ana@label.test');
  await press([...document.querySelectorAll('.modal .btn')].find((b) => b.textContent.trim() === 'Add'), 'Add');
  await press(footBtn(/Save changes/), 'Save changes');
  const edited = [...calls].reverse().find((c) => c.method === 'PATCH' && c.path === '/shares/sh9');
  check('Save sends the change to the same link',
    edited?.body?.audience === 'RESTRICTED' && edited.body.allowedEmails?.join() === 'ana@label.test', JSON.stringify(edited?.body));
  check('an expiry left “as it is” is not sent', edited && !('expiresIn' in edited.body), JSON.stringify(edited?.body));
  check('unchanged files are not sent', edited && !('files' in edited.body), JSON.stringify(edited?.body));
  check('the rest is sent as it stands', edited?.body?.maxDownloads === 10 && edited.body.canDownload === true && edited.body.note === 'for the label' && edited.body.name === 'Picks', JSON.stringify(edited?.body));
  check('then “Link updated”, with each person’s own link', modalTitle() === 'Link updated' && document.querySelectorAll('.modal input.mono').length === 1, modalTitle());

  await mount(el(ShareDialog, { bundle: draft, editing: sent, filesChanged: true, onEditFiles: () => {}, onClose: () => {} }));
  check('changed files are flagged', /changed/.test(document.querySelector('.edit-files')?.textContent ?? ''));
  await press([...document.querySelectorAll('.modal .chip')].find((c) => /^30 days/.test(c.textContent)), '30 days');
  await press(footBtn(/Save changes/), 'Save changes');
  const edited2 = [...calls].reverse().find((c) => c.method === 'PATCH' && c.path === '/shares/sh9');
  check('changed files are sent, folder by folder', JSON.stringify(edited2?.body?.files) === JSON.stringify({ folders: draft.folders, assetIds: ['a2'] }), JSON.stringify(edited2?.body?.files));
  check('a new expiry is sent', edited2?.body?.expiresIn === '30d', JSON.stringify(edited2?.body));

  const folderShare = { ...sent, _id: 'sh10', target: 'FOLDER', targetName: 'Masters' };
  await mount(el(ShareDialog, { bundle: { ...draft, name: 'Masters' }, editing: folderShare, onEditFiles: () => {}, onClose: () => {} }));
  check('a folder link warns that new files fix it to the ones picked', /fixes it to the ones picked/.test(document.querySelector('.modal-body')?.textContent ?? ''));
  check('and has no name field until its files change', !document.querySelector('#bundle-name'));
}

// ── SK-V6.3.0: a link's Copy, Edit and Revoke in a ⋮ menu ────────────────
console.log('\nShare links ⋮ menu');
{
  const { ShareManager } = await server.ssrLoadModule('/src/features/shares/ShareManager.tsx');
  const base = {
    target: 'BUNDLE', audienceLabel: 'Open to all', allowedEmails: [], recipients: [], canDownload: true, maxDownloads: 10,
    downloadCount: 0, note: '', expiresAt: new Date(Date.now() + 864e5).toISOString(), neverExpires: false, expired: false,
    exhausted: false, remainingMs: 864e5, revokedAt: null, fileCount: 2, createdAt: new Date().toISOString(), createdByName: 'Test Admin',
  };
  FIXTURES['/shares'] = { total: 3, data: [
    { ...base, _id: 'live1', url: 'http://x/#/s/live1', targetName: 'Live picks', audience: 'PUBLIC' },
    { ...base, _id: 'pp1', url: 'http://x/#/s/pp1', targetName: 'Per person', audience: 'RESTRICTED', audienceLabel: 'Specific allocation',
      allowedEmails: ['ana@label.test'], recipients: [{ _id: 'r1', email: 'ana@label.test', url: 'http://x/#/s/r1', revokedAt: null, accessCount: 0, downloadCount: 0 }],
      createdAt: new Date(Date.now() - 1e4).toISOString() },
    { ...base, _id: 'gone1', url: 'http://x/#/s/gone1', targetName: 'Old revoked', audience: 'PUBLIC', revokedAt: new Date().toISOString(),
      createdAt: new Date(Date.now() - 2e4).toISOString() },
  ] };
  FIXTURES['/shares/live1/contents'] = {
    share: FIXTURES['/shares'].data[0], folders: [],
    files: [{ assetId: 'a1', displayName: 'track_1.wav', type: 'Master Audio', family: 'Audio', mimeType: 'audio/wav', sizeBytes: 1000,
      durationSec: null, songTitle: null, artistName: null, folderName: null, availability: 'AVAILABLE', folderId: null, removed: false }],
  };
  const who = useSession.getState().user;
  useSession.setState({ user: { ...who, permissions: [...who.permissions, 'share:revoke'] } });
  let copied = null;
  Object.defineProperty(globalThis.navigator, 'clipboard', { value: { writeText: async (v) => { copied = v; } }, configurable: true });
  qc.removeQueries({ queryKey: ['shares'] });
  await mount(el(ShareManager));
  await wait(80);
  const linkRow = (name) => [...document.querySelectorAll('.shares-tbl tbody tr')].find((r) => r.querySelector('td')?.textContent.includes(name));
  const menuOf = async (name) => {
    await press(linkRow(name)?.querySelector('.row-menu-trigger'), `⋮ of ${name}`);
    return [...document.querySelectorAll('.row-menu-item')].map((b) => b.textContent.trim());
  };
  const closeMenu = async (name) => { const t = linkRow(name)?.querySelector('.row-menu-trigger[aria-expanded="true"]'); if (t) await press(t, 'close ⋮'); };
  check('no Copy, Edit or Revoke buttons along the rows any more',
    ![...document.querySelectorAll('.shares-tbl tbody td.shares-actions .btn')].some((b) => /^(Copy|Edit|Revoke)$/.test(b.textContent.trim())));
  check('every link has a ⋮', document.querySelectorAll('.shares-tbl tbody tr .row-menu-trigger').length === 3);
  const live = await menuOf('Live picks');
  check('a live link’s ⋮: See what it shares, Copy link, Edit link, Revoke', live.join(' | ') === 'See what it shares | Copy link | Edit link | Revoke', live.join(', '));
  check('Revoke is marked dangerous', menuItem('Revoke')?.classList.contains('danger'));
  await press(menuItem('Copy link'), 'Copy link');
  check('Copy link copies the link', copied === 'http://x/#/s/live1', String(copied));
  check('and says so', /Link copied/.test(document.querySelector('.toast')?.textContent ?? ''), document.querySelector('.toast')?.textContent);
  check('pressing an entry does not open the row', !document.querySelector('.modal'));
  const pp = await menuOf('Per person');
  check('a per-person link offers Copy link, greyed, saying why', pp.includes('Copy link') && menuItem('Copy link')?.disabled === true
    && /link of their own/.test(menuItem('Copy link')?.title ?? ''), pp.join(', '));
  await closeMenu('Per person');
  const gone = await menuOf('Old revoked');
  check('a revoked link: only See what it shares', gone.join(' | ') === 'See what it shares', gone.join(', '));
  await press(menuItem('See what it shares'), 'See what it shares');
  check('See what it shares opens the link’s contents', /Old revoked/.test(modalTitle()), modalTitle());
  await press(document.querySelector('.modal-head button[aria-label="Close"]'), 'close');
  await menuOf('Live picks');
  await press(menuItem('Revoke'), 'Revoke');
  check('Revoke asks first', /Revoke this link/.test(modalTitle()), modalTitle());
  await press(footBtn(/Revoke now/), 'Revoke now');
  check('then revokes that link', calls.some((c) => c.method === 'DELETE' && c.path === '/shares/live1'));
  await menuOf('Live picks');
  await press(menuItem('Edit link'), 'Edit link');
  await wait(80);
  check('Edit link opens the link for changing', /Edit the link/.test(modalTitle()), modalTitle());
  check('with the files it has', /1 file/.test(document.querySelector('.edit-files')?.textContent ?? ''), document.querySelector('.edit-files')?.textContent);
  useSession.setState({ user: who });
  delete FIXTURES['/shares'];
  delete FIXTURES['/shares/live1/contents'];
}
// ── V6.4.0: an edit timeline, wherever it shows ─────────────────────────────
console.log('\nEdit timelines, from a file list');
{
  const { Usage } = await server.ssrLoadModule('/src/features/assets/Usage.tsx');
  const { TimelinePrompt } = await server.ssrLoadModule('/src/components/TimelinePrompt.tsx');
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const tlBadge = { status: 'PARSED', state: 'NEEDS_LINK', stateLabel: 'Needs its source', kind: 'fcp7_xml', kindLabel: 'Premiere / Final Cut 7 XML', linked: false, attachedBy: null, refCount: 3 };
  const tlAsset = { ...asset, assetId: 't1', displayName: 'Demo Promo v1.xml', family: 'Document', type: 'Document', durationSec: null, timeline: tlBadge };
  const summary = {
    assetId: 't1', displayName: 'Demo Promo v1.xml', folderId: 'fo1', folderName: 'Editor Returns', kind: 'fcp7_xml', kindLabel: 'Premiere / Final Cut 7 XML',
    sequenceName: 'Demo Promo v1', state: 'NEEDS_LINK', stateLabel: 'Needs its source', problem: null, refCount: 3, clipCount: 5, shareIds: [], links: [],
    folderIds: [], folders: [], hasSources: false, output: null,
    stats: null, deliverableId: 't1', supersededBy: null, outputAssetId: null, arrivedAt: new Date().toISOString(), scannedAt: new Date().toISOString(),
    revisedAt: null, linkedAt: null, linkedByName: null, attachedBy: null,
  };
  const demoLink = { shareId: 'sDemo', name: 'Demo', target: 'FOLDER', audience: 'PUBLIC', recipients: [], createdAt: null, createdByName: null, live: true, revoked: false, fileCount: 3, covers: 3, sameFolder: false };
  const detail = {
    timeline: summary, fps: 25, refs: null, stats: null,
    suggestions: {
      totalRefs: 3, coveredRefs: 3, coveredByFolders: 3, recommended: ['sDemo'], links: [demoLink],
      recommendedFolders: ['fo3'], folders: [{ folderId: 'fo3', name: '2024', path: 'Masters / 2024', fileCount: 4, covers: 3 }],
      pick: { folderIds: ['fo3'], shareIds: [] },
    },
    preview: null, mayLink: true, lowMatch: 0.5, output: null, deliveryFiles: [], versions: [], otherTimelines: [], deliverableManual: false,
  };
  const stats = { total: 3, matched: 3, ambiguous: 0, unmatched: 0, external: 0, ignored: 0, candidates: 3, matchRate: 1, foundRate: 1 };
  let finVideo = { assetId: 'o9', name: 'Teaser v1.mp4', stage: 'Edited', final: false, deleted: false };
  let ownFinal = false; // set on the timeline file itself, with no finished video here
  const ownDetail = () => ({ ...detail, suggestions: null, timeline: { ...summary, assetId: 'tOwn', displayName: 'Social Cut.edl', state: 'LINKED', hasSources: true, folderIds: ['fo3'], stage: ownFinal ? 'Final approved assets' : null, final: ownFinal } });
  const finDetail = { ...detail, timeline: { ...summary, assetId: 'tFin', displayName: 'Teaser v1.xml', state: 'LINKED', hasSources: true, folderIds: ['fo3'] }, suggestions: null };
  const before = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url).replace(/^.*\/api/, '').split('?')[0];
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    if (path === '/timelines/t1' && method === 'GET') return json(detail);
    if (/^\/timelines\/(t1|tFin|tOwn)\/preview$/.test(path)) return json({ ...body, refs: [], stats, lowMatch: 0.5 });
    if (path === '/timelines/t1/sources' && method === 'PUT') {
      calls.push({ method, path, raw: String(url), body });
      return json({ ...detail, timeline: { ...summary, state: 'LINKED', hasSources: true, shareIds: body.shareIds, folderIds: body.folderIds } });
    }
    if (path === '/timelines/tFin' && method === 'GET') return json({ ...finDetail, timeline: { ...finDetail.timeline, output: finVideo }, output: finVideo });
    if (path === '/timelines/tFin/final' && method === 'PUT') {
      calls.push({ method, path, raw: String(url), body });
      finVideo = { ...finVideo, final: body.final, stage: body.final ? 'Final approved assets' : 'Edited' };
      return json({ ...finDetail, timeline: { ...finDetail.timeline, output: finVideo }, output: finVideo });
    }
    if (path === '/timelines/tOwn' && method === 'GET') return json(ownDetail());
    if (path === '/timelines/tOwn/final' && method === 'PUT') {
      calls.push({ method, path, raw: String(url), body });
      ownFinal = body.final;
      return json(ownDetail());
    }
    if (path === '/timelines/tFin/output' && method === 'PUT') {
      calls.push({ method, path, raw: String(url), body });
      return json({ ...finDetail, output: finVideo });
    }
    if (path === '/timelines' && method === 'GET') return json({ data: [summary], total: 1, counts: { NEEDS_LINK: 1 } });
    if (path === '/shares' && method === 'GET') return json({ data: [{ _id: 'sDemo', targetName: 'Demo', fileCount: 3 }, { _id: 'sApp', targetName: 'App Demo', fileCount: 2 }] });
    if (path === '/usage/assets/a1') {
      return json({
        ...FIXTURES['/usage'], usage: 1, edits: 3, timelines: 3, finalSec: 6, usedSec: 10, peak: 2, peakFinals: 1,
        segments: [{ startSec: 0, endSec: 3, count: 1, finals: 0 }, { startSec: 3, endSec: 9, count: 2, finals: 1 }],
        versions: [
          { versionKey: 'v2', timelineAssetId: 't2', timelineName: 'Demo Promo v2.xml', kind: 'fcp7_xml', kindLabel: 'XML', deliverableId: 'd1', output: { assetId: 'o2', name: 'Demo Promo v2.webm', stage: 'Final approved assets', final: true, deleted: false }, final: true, arrivedAt: null, versionNo: 2, versionCount: 2, ranges: [[3, 9]], rangeKnown: true, rangeProblem: null, methods: ['name'] },
          { versionKey: 'v1', timelineAssetId: 't1', timelineName: 'Demo Promo v1.xml', kind: 'fcp7_xml', kindLabel: 'XML', deliverableId: 'd1', output: { assetId: 'o1', name: 'Demo Promo v1.webm', stage: 'Edited', final: false, deleted: false }, final: false, arrivedAt: null, versionNo: 1, versionCount: 2, ranges: [[3, 9]], rangeKnown: true, rangeProblem: null, methods: ['name'] },
          { versionKey: 'v3', timelineAssetId: 't3', timelineName: 'Social Cut.edl', kind: 'edl', kindLabel: 'EDL', deliverableId: 'd2', output: null, final: false, arrivedAt: null, versionNo: 1, versionCount: 1, ranges: [[0, 4]], rangeKnown: true, rangeProblem: null, methods: ['name'] },
        ],
      });
    }
    return before(url, init);
  };

  await mount(el(AssetList, { assets: [tlAsset, asset], onOpen: () => { failures.push('Choose source opened the file instead of the source picker'); } }));
  const tlRow = [...document.querySelectorAll('.tbl tbody tr')].find((r) => /Demo Promo v1\.xml/.test(r.textContent));
  check('a timeline’s row is coloured by where it stands', tlRow?.classList.contains('tl-row') && tlRow?.dataset.tlState === 'NEEDS_LINK', tlRow?.className);
  check('and says so in words', /Edit timeline · Needs its source/.test(tlRow?.querySelector('.tl-chip')?.textContent ?? ''), tlRow?.querySelector('.tl-chip')?.textContent);
  const plainRow = [...document.querySelectorAll('.tbl tbody tr')].find((r) => /track_1\.wav/.test(r.textContent));
  check('an ordinary file is not', !plainRow?.classList.contains('tl-row') && !plainRow?.querySelector('.tl-link-btn'));
  const chooseBtn = tlRow?.querySelector('.row-actions .tl-link-btn');
  check('Choose source sits on the row, before Share', /Choose source/.test(chooseBtn?.textContent ?? '') && chooseBtn?.nextElementSibling?.classList.contains('row-share-trigger'));
  await press(chooseBtn, 'Choose source');
  await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
  check('it opens the source picker right there', modalTitle() === 'Where did its files come from?', modalTitle());
  const picks = () => [...document.querySelectorAll('.modal .link-pick')];
  const pickOf = (name) => picks().find((l) => l.querySelector('b')?.textContent === name);
  const tabOf = (re) => [...document.querySelectorAll('.modal .seg button')].find((b) => re.test(b.textContent));
  check('on folders, with the one that holds its files ticked', tabOf(/Folders/)?.getAttribute('aria-selected') === 'true' && pickOf('2024')?.querySelector('input')?.checked === true);
  check('saying how many of its files are there', /3 of 3 files/.test(pickOf('2024')?.textContent ?? ''), pickOf('2024')?.textContent);
  check('and every other folder to choose', pickOf('Artwork')?.querySelector('input')?.checked === false && pickOf('Masters')?.querySelector('input')?.checked === false);
  await press(tabOf(/Share links/), 'Share links tab');
  check('share links are the other tab, the suggested one first', /Suggested/.test(pickOf('Demo')?.textContent ?? '') && pickOf('Demo')?.querySelector('input')?.checked === false);
  await act(async () => { pickOf('App Demo').querySelector('input').click(); });
  check('folders and links can be mixed', [...document.querySelectorAll('.modal [aria-label="Chosen"] .chip')].map((c) => c.textContent.trim()).join() === '2024,App Demo');
  const attachBtn = [...document.querySelectorAll('.modal-foot .btn')].find((b) => /Attach 1 folder and 1 link/.test(b.textContent));
  await press(attachBtn, 'Attach 1 folder and 1 link');
  const put = calls.filter((c) => c.method === 'PUT' && c.path === '/timelines/t1/sources').at(-1);
  check('Attach sends both', JSON.stringify([put?.body?.folderIds, put?.body?.shareIds]) === '[["fo3"],["sApp"]]', JSON.stringify(put?.body));
  check('and the picker closes', !document.querySelector('.modal'));

  console.log('\nThe prompt when a timeline arrives');
  localStorage.removeItem('gcloud.timelines.seen');
  await mount(el(TimelinePrompt, { hidden: false }));
  await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
  const prompt = document.querySelector('.tl-prompt');
  check('it says a timeline arrived and needs its source', /1 edit timeline arrived/.test(prompt?.textContent ?? ''), prompt?.textContent?.slice(0, 120));
  check('naming it and where it is', /Demo Promo v1\.xml/.test(prompt?.textContent ?? '') && /in Editor Returns/.test(prompt?.textContent ?? ''));
  const promptBtns = [...(prompt?.querySelectorAll('button') ?? [])].map((b) => b.textContent.trim());
  check('with Choose source and Not now', promptBtns.includes('Choose source') && promptBtns.includes('Not now'), promptBtns.join(', '));
  await press([...prompt.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Choose source'), 'prompt Choose source');
  await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
  check('Choose source opens the picker from the prompt', modalTitle() === 'Where did its files come from?', modalTitle());
  await press([...document.querySelectorAll('.modal-foot .btn')].find((b) => /Not now/.test(b.textContent)), 'picker Not now');
  await press([...document.querySelector('.tl-prompt').querySelectorAll('button')].find((b) => b.textContent.trim() === 'Not now'), 'prompt Not now');
  check('Not now puts it away', !document.querySelector('.tl-prompt'));
  check('and remembers it on this device', /t1/.test(localStorage.getItem('gcloud.timelines.seen') ?? ''));
  await mount(el(TimelinePrompt, { hidden: true }));
  check('it stays off Edit timelines itself', !document.querySelector('.tl-prompt'));

  console.log('\nThe finished video');
  const { ChooseSourceDialog } = await server.ssrLoadModule('/src/features/timelines/SourcePicker.tsx');
  await mount(el(ChooseSourceDialog, { assetId: 'tFin', onClose: () => {} }));
  const finished = () => document.querySelector('.finished-video');
  check('a timeline names the video it became', /Teaser v1\.mp4/.test(finished()?.textContent ?? '') && /Not final yet/.test(finished()?.textContent ?? ''), finished()?.textContent);
  await press([...finished().querySelectorAll('button')].find((b) => /Set as final/.test(b.textContent)), 'Set as final');
  await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
  const fin = calls.filter((c) => c.path === '/timelines/tFin/final').at(-1);
  check('Set as final says so to the server', fin?.body?.final === true, JSON.stringify(fin?.body));
  check('and it reads Final at once', /Final — counted in Usage/.test(finished()?.textContent ?? ''), finished()?.textContent);
  await press([...finished().querySelectorAll('button')].find((b) => /^Change$/.test(b.textContent)), 'Change');
  check('another video can be searched for', !!finished().querySelector('.file-picker input'));

  await mount(el(ChooseSourceDialog, { assetId: 'tOwn', onClose: () => {} }));
  const button = (re) => [...finished().querySelectorAll('button')].find((b) => re.test(b.textContent));
  check('with no finished video it can still be set to final', /Not chosen/.test(finished()?.textContent ?? '') && !!button(/Set as final/) && !!button(/Choose the video/), finished()?.textContent);
  await press(button(/Set as final/), 'Set as final');
  await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
  check('and then says where that was set', /Final by the timeline file.s Content stage — counted in Usage/.test(finished()?.textContent ?? ''), finished()?.textContent);
  await press(button(/^Not final$/), 'Not final');
  await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
  check('and it can be taken back', calls.filter((c) => c.path === '/timelines/tOwn/final').map((c) => c.body.final).join() === 'true,false' && /Not final yet/.test(finished()?.textContent ?? ''), finished()?.textContent);

  console.log('\nContent stage of a timeline, in Edit details');
  const stageHint = () => [...document.querySelectorAll('.modal .hint[role="status"]')].map((h) => h.textContent).find((t) => /Usage|source/.test(t)) ?? '';
  const pickStage = async (name) => {
    await press(document.querySelector('.modal [aria-label="Content stage"]'), 'Content stage');
    await press([...document.querySelectorAll('.select-menu .select-option')].find((o) => o.textContent.trim() === name), name);
  };
  for (const [linked, want] of [[true, /^Adds one Usage to every video, audio file and picture/], [false, /Counts once this timeline has its source/]]) {
    await mount(el(EditMetadataDialog, { asset: { ...tlAsset, contentStage: null, tags: ['Audio'], timeline: { ...tlBadge, linked } }, onClose: () => {} }));
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    check(`${linked ? 'attached' : 'not attached'}: nothing is said before a stage is chosen`, stageHint() === '', stageHint());
    for (const stage of ['Final approved assets', 'Published / used assets']) {
      await pickStage(stage);
      check(`${linked ? 'attached' : 'not attached'}, ${stage}: says what it does to Usage`, want.test(stageHint()), stageHint());
    }
    await pickStage('In Editing');
    check('another stage says nothing about Usage', stageHint() === '', stageHint());
  }
  await mount(el(EditMetadataDialog, { asset: { ...fromDrive, contentStage: 'Final approved assets', tags: ['Audio'] }, onClose: () => {} }));
  check('nor does a file that is not a timeline', stageHint() === '', stageHint());

  console.log('\nUsage, and Used in edits');
  await mount(el(Usage, { asset, media: null }));
  await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
  const counts = [...document.querySelectorAll('.usage-count')].map((c) => [c.querySelector('.usage-count-k')?.textContent, c.querySelector('.usage-count-n')?.textContent].join(' '));
  check('a source has two counts', counts.join(' | ') === 'Usage 1 | Used in edits 3', counts.join(' | '));
  const usageText = document.querySelector('.usage')?.textContent ?? '';
  check('every version is listed by its video', /The edits it is in · 3/.test(usageText) && /Demo Promo v2\.webm/.test(usageText) && /Demo Promo v1\.webm/.test(usageText) && /version 1 of 2/.test(usageText), usageText.slice(0, 200));
  const finalsShown = [...document.querySelectorAll('.usage-final')].filter((l) => l.querySelector('.badge[data-tone="ok"]')).map((l) => l.querySelector('.link-btn')?.textContent);
  check('only the final one is marked Final', finalsShown.join() === 'Demo Promo v2.webm', finalsShown.join());
  check('an edit with no finished video goes by its timeline', /Social Cut\.edl/.test(usageText) && /finished video not chosen yet/.test(usageText));
  check('the strip tells final from edits only', document.querySelectorAll('.usage-seg').length === 2 && document.querySelectorAll('.usage-seg.draft').length === 1);
  check('downloads are not part of it', !/download/i.test(usageText));
  await press(document.querySelector('.info-tip[aria-label="About Usage"]'), 'About Usage');
  check('the “i” on Usage explains final', /set to final/.test(document.querySelector('.info-pop')?.textContent ?? ''), document.querySelector('.info-pop')?.textContent);

  globalThis.fetch = before;
}

// ── V6.4.0: the same search box everywhere, and it answers questions ─────────
console.log('\nThe search box at the top, and questions');
{
  const { Help } = await server.ssrLoadModule('/src/features/help/Help.tsx');
  const { EditorGuide } = await server.ssrLoadModule('/src/features/help/EditorGuide.tsx');
  const { findAnswers } = await server.ssrLoadModule('/src/lib/faq.ts');
  const before = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url).replace(/^.*\/api/, '').split('?')[0];
    const json = (b) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
    if (path === '/search/suggest') return json({ suggestions: [{ kind: 'artist', name: 'Raju Singh', section: 'Artist', fileCount: 6, together: null }], with: [] });
    if (path === '/search/quick') return json({ assets: [{ assetId: 'a1', displayName: 'raju_take.wav', type: 'Master Audio', family: 'Audio', songTitle: 'Masters', status: 'AVAILABLE' }], tags: [], folders: [{ _id: 'fo1', name: 'Raju shoot', tags: [], assetCount: 4 }], songs: [], artists: [] });
    return before(url, init);
  };
  const app = async (path) => {
    if (root) { await act(async () => { root.unmount(); }); }
    document.body.innerHTML = '<div id="root"></div>';
    root = createRoot(document.getElementById('root'));
    await act(async () => {
      root.render(el(QueryClientProvider, { client: qc }, el(ToastHost, null,
        el(MemoryRouter, { initialEntries: [path] }, el(Where), el(Routes, null,
          el(Route, { element: el(Shell) },
            el(Route, { path: '/', element: el(Dashboard) }),
            el(Route, { path: '/help', element: el(Help) }),
            el(Route, { path: '/folders', element: el('div', { className: 'page' }, 'Folders page') })))))));
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 120)); });
  };
  const wait = (ms) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
  const topBox = () => document.querySelector('.topbar .topbar-search input');
  const homeBox = () => document.querySelector('.home-search input');
  const type = async (input, value, ms = 220) => {
    await act(async () => {
      input.focus();
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    // In steps: act holds back what a timer sets until it ends, and the next timer waits on that.
    for (let left = ms; left > 0; left -= 80) await wait(80);
  };
  const key = async (node, name, extra = {}) => {
    await act(async () => { node.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...extra })); });
    await wait(40);
  };
  const groups = (box) => [...box.closest('.suggest-wrap').querySelectorAll('.suggest-head')].map((h) => h.textContent);
  const lines = (box) => [...box.closest('.suggest-wrap').querySelectorAll('.suggest-item')].map((h) => h.querySelector('.suggest-name').textContent);

  await app('/folders');
  check('the top bar has a search box, on every page', !!topBox());
  await key(document.body, 'k', { ctrlKey: true });
  check('Ctrl-K puts the cursor in it', document.activeElement === topBox());
  await type(topBox(), 'raju', 300);
  check('it offers names, files and folders', groups(topBox()).join() === 'Suggestions,Files,Folders', groups(topBox()).join());
  check('the names are the ones Home offers', lines(topBox()).join() === 'Raju Singh,raju_take.wav,Raju shoot', lines(topBox()).join());
  await key(topBox(), 'Enter');
  await wait(120);
  check('Enter shows the results on Home', document.body.dataset.where === '/?q=raju', document.body.dataset.where);
  check('Home’s own box has the same words', homeBox()?.value === 'raju' && topBox().value === 'raju', `${homeBox()?.value} / ${topBox().value}`);
  check('both say the same thing when empty', homeBox().placeholder === topBox().placeholder, topBox().placeholder);
  await type(topBox(), 'raju singh', 420);
  check('typing at the top changes Home’s search', homeBox().value === 'raju singh' && /q=raju\+singh/.test(document.body.dataset.where), document.body.dataset.where);
  await type(homeBox(), 'sonu', 420);
  check('and typing on Home changes the top', topBox().value === 'sonu', topBox().value);

  await type(homeBox(), 'how do i edport the timelein from premiere', 420);
  check('a question is answered above the files, slips and all', /How do I export the timeline from Premiere Pro/.test(document.querySelector('.search-answer h2')?.textContent ?? ''), document.querySelector('.search-answer')?.textContent?.slice(0, 80));
  check('with the steps', /Final Cut Pro XML/.test(document.querySelector('.search-answer ol')?.textContent ?? ''));
  check('and first under the box', groups(homeBox())[0] === 'Answers', groups(homeBox()).join());

  await app('/folders');
  await type(topBox(), 'can I delete a file after it was used?', 300);
  await key(topBox(), 'Enter');
  await wait(120);
  check('Enter on a question opens its answer', document.body.dataset.where === '/help?faq=delete-used', document.body.dataset.where);
  check('opened there, and only that one', document.querySelectorAll('.faq-item.open').length === 1 && document.querySelector('.faq-item.open')?.id === 'faq-delete-used');
  check('the top box is empty again', topBox().value === '', topBox().value);
  await type(topBox(), 'share l', 300);
  const go = [...topBox().closest('.suggest-wrap').querySelectorAll('.suggest-item[data-group="screens"]')];
  check('screens are offered by name', go.some((g) => /Share links/.test(g.textContent)), lines(topBox()).join());

  await app('/help');
  const heads = [...document.querySelectorAll('.faq-group h3')].map((h) => h.textContent);
  check('How GCloud works has the questions, exporting first', /Exporting the timeline/.test(heads[0] ?? '') && heads.length === 5, heads.join(' | '));
  const qs = [...document.querySelectorAll('.faq-q')].map((b) => b.textContent);
  check('with each editing app', ['Premiere Pro', 'DaVinci Resolve', 'Final Cut Pro', 'Avid Media Composer', 'VEGAS Pro', 'Filmora', 'Kdenlive', 'CapCut'].every((a) => qs.some((q) => q.includes(a))));
  let copied = '';
  Object.defineProperty(globalThis.navigator, 'clipboard', { value: { writeText: async (t) => { copied = t; } }, configurable: true });
  await press([...document.querySelectorAll('.faq-group-head button')].find((b) => /Copy link to the guide/.test(b.textContent)), 'Copy link to the guide');
  check('the guide’s link can be copied for an editor', /#\/editor-guide$/.test(copied), copied);
  await press([...document.querySelectorAll('.faq-group-head button')].find((b) => /Copy as text/.test(b.textContent)), 'Copy as text');
  check('or all of it as text', /DaVinci Resolve/.test(copied) && /Promo v1\.xml/.test(copied));

  await mount(el(EditorGuide), '/?app=export-resolve');
  check('the editor’s page opens at one app', document.querySelector('.editor-guide .chip.on')?.textContent === 'DaVinci Resolve' && /File → Export → Timeline/.test(document.querySelector('.editor-guide')?.textContent ?? ''));
  await press([...document.querySelectorAll('.editor-guide .chip')].find((c) => /Premiere/.test(c.textContent)), 'Premiere Pro');
  check('and changes to another', /File → Export → Final Cut Pro XML/.test(document.querySelector('.editor-guide')?.textContent ?? ''));

  check('names and everyday words bring up no help', ['raju singh', 'dil se reels', 'final video', 'how deep is your love', 'track_1.wav'].every((q) => findAnswers(q).length === 0));
  globalThis.fetch = before;
}

await act(async () => { root.unmount(); });
console.error = origError;
const real = errors.filter((e) => !/not wrapped in act|ReactDOMTestUtils/.test(e));
if (real.length) {
  console.log('\nReact errors:');
  real.forEach((e) => console.log('  ', e.slice(0, 400)));
}
await server.close();
if (failures.length || real.length) {
  console.log(`\n${failures.length} failure${failures.length === 1 ? '' : 's'}:`);
  failures.forEach((f) => console.log(`  · ${f}`));
  process.exit(1);
}
console.log('\nEvery row-menu verb reaches the API it should.');
process.exit(0);
