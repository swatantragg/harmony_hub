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
  '/folders': { data: [folder('fo1', 'Masters'), { ...folder('fo2', 'Artwork'), origin: 'DRIVE', awaitingReview: true }] },
  '/tags': { languages: ['Hindi'], moods: [], data: [] },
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
  '/asset-types': { data: [], families: ['Audio'], builtinCount: 0, customCount: 0 },
};

FIXTURES['/assets/a1'] = asset;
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

const shareEntry = menuItem('Share folder');
check('Share is offered on a folder whose files are all in subfolders', shareEntry && !shareEntry.disabled);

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
check('the file menu opens with all five verbs', fileEntries.length === 5, fileEntries.join(', '));

await press(menuItem('Move to folder'), 'Move to folder');
check('pressing Move opens the move dialog', /Move “track_1.wav”/.test(modalTitle()), modalTitle());
await press([...document.querySelectorAll('.move-option')].find((b) => /Library root/.test(b.textContent)), 'Library root');
await press(footBtn(/Move here/), 'Move here');
const assetMove = calls.find((c) => c.method === 'POST' && c.path === '/folders/none/assets');
check('the file is moved back to the root', assetMove?.body?.assetIds?.[0] === 'a1', JSON.stringify(assetMove?.body));

await press(document.querySelector('.tbl .row-menu-trigger'), 'file menu trigger');
await press(menuItem('Share file'), 'Share file');
check('pressing Share opens the share dialog', /Share outside/.test(modalTitle()), modalTitle());
await press(document.querySelector('.modal-head .btn-icon'), 'close');
check('the dialog closes', !document.querySelector('.scrim'));

console.log('\nFile drawer');
await mount(el(AssetDrawer, { assetId: 'a1', onClose: () => {} }));
check('the drawer opens', !!document.querySelector('.drawer'));
const drawerShare = [...document.querySelectorAll('.drawer-foot .btn')].find((b) => /Share/.test(b.textContent));
check('the drawer offers Share', !!drawerShare && !drawerShare.disabled);
await press(drawerShare, 'drawer Share');
check('the share dialog opens over the drawer', /Share outside/.test(modalTitle()), modalTitle());
check('the drawer is still behind it', !!document.querySelector('.drawer'));
await press(document.querySelector('.modal-head .btn-icon'), 'close the dialog');
check('closing the dialog leaves the drawer open', !document.querySelector('.scrim') && !!document.querySelector('.drawer'));
check('the page stays locked while the drawer is up', document.body.style.overflow === 'hidden');
const drawerMove = [...document.querySelectorAll('.drawer-foot .btn')].find((b) => /Move/.test(b.textContent));
check('the drawer offers Move, as the folder screens promise it does', !!drawerMove);
await press(drawerMove, 'drawer Move');
check('the move dialog opens over the drawer', /Move “track_1.wav”/.test(modalTitle()), modalTitle());
await press(footBtn(/Cancel/), 'Cancel');

console.log('\nFolder detail');
await mount(el(FolderDetail), '/folders/fo1');
check('the folder page renders', /Masters/.test(document.querySelector('.t-h1')?.textContent ?? ''));
const headerTrigger = document.querySelector('.page-head, .spread')?.querySelector('.row-menu-trigger')
  ?? document.querySelector('.row-menu-trigger');
await press(headerTrigger, 'folder page menu trigger');
await press(menuItem('Share folder'), 'Share folder');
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
const scopeChoices = () => [...document.querySelectorAll('.modal [role="radio"]')];
check('the edit dialog asks where the tags go',
  scopeChoices().map((c) => c.querySelector('.label')?.textContent).join(' | ') === 'Only this folder | This folder and the 1 file in it',
  scopeChoices().map((c) => c.querySelector('.label')?.textContent).join(' | '));
check('only the folder, unless told otherwise', scopeChoices()[0]?.getAttribute('aria-checked') === 'true');
await press(scopeChoices()[1], 'folder and its file');
await press([...document.querySelectorAll('.modal button.chip')].find((b) => b.textContent.trim() === 'Romantic'), 'Romantic');
check('choosing the files says what each one gets',
  /Each of the 1 file gets\s*Romantic/.test(document.querySelector('.modal .bulk-verdict')?.textContent ?? ''),
  document.querySelector('.modal .bulk-verdict')?.textContent);
await press(footBtn(/Save changes/), 'Save changes');
const folderPatch = [...calls].reverse().find((c) => c.method === 'PATCH' && c.path === '/folders/fo1');
check('the save carries the choice', folderPatch?.body?.tagScope === 'files', JSON.stringify(folderPatch?.body));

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
check('Check tags opens the details editor for that file', /Edit details/.test(modalTitle()), modalTitle());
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
check('cancelling leaves the details editor open', modalTitle() === 'Edit details', modalTitle());
await mount(el(EditMetadataDialog, { asset: fromDrive, onClose: () => {} }));
const songTrigger = document.querySelector('[aria-label="Song"].select-trigger');
check('a file can be put on a song', !!songTrigger);
await press(songTrigger, 'song dropdown');
check('the songs are offered, with their artist', optionTexts().includes('Raag — Asha'), optionTexts().join(' | '));
await press([...document.querySelectorAll('.select-menu .select-option')].find((o) => /Raag — Asha/.test(o.textContent)), 'Raag');
await press(footBtn(/Save changes/), 'Save changes');
const songPatch = [...calls].reverse().find((c) => c.method === 'PATCH' && c.path === '/assets/a2');
check('saving sends the song', songPatch?.body?.songId === 's1', JSON.stringify(songPatch?.body));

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
