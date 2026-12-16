// V6.4.1: a folder has the details a file has, and its files start from them.
//
// The real routers and catalogue, in process, with a stand-in for Google Drive
// that always says yes: the files in the folder when it is edited, the ones
// moved in, the ones changed by hand afterwards.

import test, { after, before, beforeEach, describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';

process.env.GCLOUD_SKIP_DOTENV = '1';
process.env.JWT_SECRET ??= 'folder-details-test-only-key-material-long-enough';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27018/folder-details-never-connected';

const realStorage = await import('../src/services/storage.js');
const realAuth = await import('../src/middleware/auth.js');
let pushed;
let refuses;
mock.module('../src/services/storage.js', {
  namedExports: {
    ...realStorage,
    driveReady: () => true,
    move: async (id, { toParentId }) => {
      if (refuses.has(id)) throw Object.assign(new Error('no'), { status: 403 });
      return { fileId: id, parentId: toParentId };
    },
    makeFolder: async ({ name }) => ({ fileId: `drv_${name}`, webViewLink: null }),
    renameFolder: async () => ({}),
    syncMetadata: async (asset) => { pushed.push(asset.assetId); return true; },
  },
});
const user = { sub: 'u1', name: 'Tester', role: 'Admin', email: 'tester@example.test' };
const pass = (req, _res, next) => { req.user = user; next(); };
mock.module('../src/middleware/auth.js', {
  namedExports: { ...realAuth, authenticate: pass, optionalAuthenticate: (_q, _s, next) => next(), requireStepUp: () => pass },
});

const { db, assetContext } = await import('../src/db.js');
const { foldersRouter } = await import('../src/routes/folders.js');
const { assetsRouter } = await import('../src/routes/assets.js');

const now = new Date().toISOString();
const MIME = { wav: ['audio/wav', 'Master Audio', 'Audio'], mp4: ['video/mp4', 'Horizontal Video', 'Video'], png: ['image/png', 'Banner Image', 'Image'], xml: ['application/xml', 'Credits / Metadata Sheet', 'Document'] };
/** A file as the sync leaves it: the type it guessed, and nothing else chosen. */
const asset = (name, folderId, extra = {}) => {
  const [id, ext] = name.split('.');
  const [mimeType, type, family] = MIME[ext];
  return {
    assetId: id, displayName: name, originalName: name, description: '', type, family, folderId, origin: 'DRIVE', reviewedAt: null,
    drive: { fileId: `d_${id}`, name, sizeBytes: 10, mimeType, parentId: folderId ? `drv_${folderId}` : 'root' },
    availability: { status: 'AVAILABLE' }, mimeType, tags: [], versionGroupId: id, version: 'V1', isCurrent: true,
    createdAt: now, updatedAt: now, deletedAt: null, ...extra,
  };
};
const folder = (id, extra = {}) => ({
  _id: id, name: id, description: '', tags: [], parentId: null, driveFolderId: `drv_${id}`, createdBy: 'u1', createdAt: now, updatedAt: now, deletedAt: null, ...extra,
});

let server;
let base;
const send = async (path, method = 'GET', body) => {
  const res = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: await res.json() };
};
const edit = async (id, body) => {
  const res = await send(`/folders/${id}`, 'PATCH', body);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
};
const file = (id) => assetContext(id).asset;
const moveTo = (folderId, ids, extra = {}) => send(`/folders/${folderId}/assets`, 'POST', { assetIds: ids, ...extra });

before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/folders', foldersRouter);
  app.use('/assets', assetsRouter);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

beforeEach(() => {
  pushed = [];
  refuses = new Set();
  db.folders = [
    folder('top'), folder('inner', { parentId: 'top' }), folder('deep', { parentId: 'inner' }),
    folder('reels', { type: 'Lyrics Video Reel', contentStage: 'Edited', shootDate: '2026-03-14', language: 'Hindi', tags: ['Romantic', 'Video'] }),
    folder('plain'),
  ];
  db.songs = [
    { _id: 's1', title: 'Dil Se', artistId: 'ar1', assets: [], deletedAt: null },
    { _id: 's2', title: 'Raag', artistId: 'ar1', assets: [], deletedAt: null },
  ];
  db.artists = [{ _id: 'ar1', name: 'Raju Singh' }];
  db.customTypes = [];
  db.unfiled = [
    asset('clip.mp4', 'top'), asset('still.png', 'top'), asset('song.wav', 'top', { contentStage: 'Final approved assets', reviewedAt: now }),
    asset('below.png', 'inner'), asset('lowest.png', 'deep'),
    asset('loose.mp4', null, { contentStage: 'Raw uploaded material', tags: ['Sad'] }), asset('cover.png', null),
  ];
});

describe('a folder’s own details', () => {
  test('are set when it is made, and when it is edited', async () => {
    const made = await send('/folders', 'POST', { name: 'Stills', type: 'Banner Image', contentStage: 'Edited', shootDate: '2026-02-01', language: '', songId: 's1' });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.deepEqual(
      [made.body.type, made.body.contentStage, made.body.shootDate, made.body.language, made.body.songId, made.body.songTitle],
      ['Banner Image', 'Edited', '2026-02-01', null, 's1', 'Dil Se'],
    );
    const changed = await edit(made.body._id, { contentStage: 'In Editing', shootDate: null });
    assert.deepEqual([changed.type, changed.contentStage, changed.shootDate], ['Banner Image', 'In Editing', null]);
  });

  test('have to be ones the library knows, and a refusal changes nothing', async () => {
    for (const bad of [{ type: 'Hologram' }, { contentStage: 'Nearly' }, { shootDate: '2026-02-30' }, { songId: 'nope' }, { contentStage: { a: 1 } }]) {
      for (const [path, method] of [['/folders/top', 'PATCH'], ['/folders', 'POST'], ['/folders/top/details/preview', 'POST']]) {
        const res = await send(path, method, { name: 'x', ...bad });
        assert.equal(res.status, 422, `${method} ${path} ${JSON.stringify(bad)}`);
      }
    }
    assert.equal(db.folders.find((f) => f._id === 'top').name, 'top');
  });

  test('a folder from before has none', async () => {
    const { body } = await send('/folders/plain');
    assert.deepEqual([body.type, body.contentStage, body.shootDate, body.language, body.songId, body.detailsReach], [null, null, null, null, null, 'files']);
  });
});

describe('the files in it when it is edited', () => {
  test('get the stage, and one with a stage of its own keeps it', async () => {
    const out = await edit('top', { contentStage: 'Edited', tagScope: 'files' });
    assert.deepEqual([out.filesDetailed, out.filesKept, out.filesTagged], [2, 1, 0]);
    assert.equal(file('clip').contentStage, 'Edited');
    assert.equal(file('still').contentStage, 'Edited');
    assert.equal(file('song').contentStage, 'Final approved assets');
    assert.equal(file('below').contentStage, undefined, 'a subfolder is not reached');
    assert.ok(file('clip').reviewedAt, 'a file given its details this way is reviewed');
    await new Promise((r) => { setTimeout(r, 20); });
    assert.deepEqual(pushed.sort(), ['clip', 'still'], 'Drive’s copy follows, for the ones that changed');
  });

  test('can have their own replaced, when that is asked for', async () => {
    const ask = await send('/folders/top/details/preview', 'POST', { contentStage: 'Edited', tagScope: 'files' });
    assert.deepEqual(ask.body, { files: 3, changes: 2, changesReplacing: 3, own: 1, ownFields: ['contentStage'] });
    assert.equal(file('clip').contentStage, undefined, 'asking changes nothing');
    const out = await edit('top', { contentStage: 'Edited', tagScope: 'files', replaceDetails: true });
    assert.deepEqual([out.filesDetailed, out.filesKept], [3, 0]);
    assert.equal(file('song').contentStage, 'Edited');
    const entry = db.activityLog.find((e) => e.action === 'FOLDER_UPDATE');
    assert.deepEqual(entry.meta.replaced, { song: { contentStage: 'Final approved assets' } }, 'what was there is on record');
  });

  test('get a type only when it suits them', async () => {
    await edit('top', { type: 'Song Cover', tagScope: 'files' });
    assert.deepEqual([file('still').type, file('still').family], ['Song Cover', 'Image']);
    assert.deepEqual([file('clip').type, file('clip').family], ['Horizontal Video', 'Video']);
    assert.equal(file('song').type, 'Master Audio');
  });

  test('get a language only when they can have one', async () => {
    await edit('top', { language: 'Punjabi', tagScope: 'files' });
    assert.equal(file('clip').language, 'Punjabi');
    assert.equal(file('song').language, 'Punjabi');
    assert.ok(!file('still').language, 'a picture has no language');
  });

  test('stay as they are when only the folder is meant, or only its name changes', async () => {
    await edit('top', { contentStage: 'Edited', tagScope: 'folder' });
    await edit('top', { contentStage: 'In Editing' });
    const out = await edit('top', { name: 'Top 2', tagScope: 'files' });
    assert.equal(out.filesDetailed, 0);
    assert.equal(file('clip').contentStage, undefined);
    assert.equal(file('clip').reviewedAt, null, 'and nobody has reviewed them');
  });

  test('reach down through subfolders when told to, a nearer folder first', async () => {
    await edit('inner', { contentStage: 'Cleaned / sorted material', tagScope: 'folder' });
    const out = await edit('top', { contentStage: 'Edited', tags: ['Viral'], tagScope: 'tree' });
    assert.equal(out.detailsReach, 'tree');
    assert.equal(file('clip').contentStage, 'Edited');
    assert.equal(file('below').contentStage, undefined, 'its own folder says something else');
    assert.equal(file('lowest').contentStage, 'Edited', 'the folder between did not send its own down');
    assert.deepEqual(file('below').tags, ['Viral']);
  });
});

describe('changing one file afterwards', () => {
  test('is kept when the folder changes again; the others follow it', async () => {
    await edit('top', { contentStage: 'Edited', tagScope: 'files' });
    assert.equal((await send('/assets/clip', 'PATCH', { contentStage: 'Published / used assets' })).status, 200);
    const out = await edit('top', { contentStage: 'In Editing', tagScope: 'files' });
    assert.equal(out.filesKept, 2);
    assert.equal(file('clip').contentStage, 'Published / used assets');
    assert.equal(file('still').contentStage, 'In Editing');
  });

  test('back to the type Drive’s sync guessed counts as a choice too', async () => {
    await edit('top', { type: 'Song Cover', tagScope: 'files' });
    await send('/assets/still', 'PATCH', { type: 'Banner Image' });
    await edit('top', { type: 'Artist Photo', tagScope: 'files' });
    assert.equal(file('still').type, 'Banner Image');
  });

  test('taking a detail off the folder takes it off the files that only had it from there', async () => {
    await edit('top', { contentStage: 'Edited', type: 'Song Cover', shootDate: '2026-01-05', tagScope: 'files' });
    await send('/assets/clip', 'PATCH', { contentStage: 'In Editing' });
    await edit('top', { contentStage: '', type: '', tagScope: 'files' });
    assert.equal(file('still').contentStage, null);
    assert.equal(file('still').type, 'Banner Image', 'back to what it was taken for');
    assert.equal(file('still').shootDate, '2026-01-05', 'a detail that was not touched stays');
    assert.equal(file('clip').contentStage, 'In Editing');
    assert.equal(file('song').contentStage, 'Final approved assets');
  });
});

describe('a file moved into it', () => {
  test('takes its details in place of its own, and its tags as well as its own', async () => {
    const out = await moveTo('reels', ['loose', 'cover']);
    assert.deepEqual([out.body.ok, out.body.moved, out.body.filesChanged], [true, 2, 2]);
    const f = file('loose');
    assert.deepEqual([f.type, f.contentStage, f.shootDate, f.language, f.tags], ['Lyrics Video Reel', 'Edited', '2026-03-14', 'Hindi', ['Sad', 'Romantic', 'Video']]);
    assert.deepEqual([file('cover').type, file('cover').contentStage], ['Banner Image', 'Edited'], 'a picture stays a picture');
    assert.ok(!file('cover').language);
    assert.deepEqual(db.activityLog.find((e) => e.action === 'FOLDER_MOVE').meta.replaced.loose, { type: 'Horizontal Video', contentStage: 'Raw uploaded material' });
  });

  test('the same one at a time, and it can be changed after', async () => {
    const out = await send('/assets/loose/move', 'POST', { folderId: 'reels' });
    assert.deepEqual([out.body.moved, out.body.contentStage, out.body.type], [true, 'Edited', 'Lyrics Video Reel']);
    await send('/assets/loose', 'PATCH', { contentStage: 'Final approved assets' });
    await moveTo('reels', ['loose']);
    assert.equal(file('loose').contentStage, 'Final approved assets', 'moved to where it already is: nothing to take');
  });

  test('keeps what the edit screen saved with it', async () => {
    await send('/assets/loose', 'PATCH', { contentStage: 'In Editing', type: 'Lyrics Video Reel', tags: ['Romantic'] });
    await moveTo('reels', ['loose'], { keepDetails: true });
    const f = file('loose');
    assert.deepEqual([f.contentStage, f.type, f.tags, f.shootDate], ['In Editing', 'Lyrics Video Reel', ['Romantic'], undefined]);
    await edit('reels', { type: 'Reel - BTS/MV', contentStage: 'Published / used assets', tagScope: 'files' });
    assert.equal(file('loose').type, 'Reel - BTS/MV', 'left as the folder had it: follows the folder');
    assert.equal(file('loose').contentStage, 'In Editing', 'changed on that screen: its own');
  });

  test('a folder that sets nothing changes nothing, and neither does the top of the library', async () => {
    await moveTo('plain', ['loose']);
    assert.deepEqual([file('loose').contentStage, file('loose').tags], ['Raw uploaded material', ['Sad']]);
    await moveTo('reels', ['loose']);
    await moveTo('none', ['loose']);
    assert.equal(file('loose').contentStage, 'Edited');
  });

  test('one Drive will not move is left alone', async () => {
    refuses.add('d_loose');
    const out = await moveTo('reels', ['loose', 'cover']);
    assert.deepEqual([out.body.ok, out.body.moved], [false, 1]);
    assert.equal(file('loose').contentStage, 'Raw uploaded material');
    assert.deepEqual(file('loose').tags, ['Sad']);
  });

  test('is told what it would get first', async () => {
    const forVideo = await send('/folders/reels/details?assetId=loose');
    assert.deepEqual(forVideo.body, { type: 'Lyrics Video Reel', contentStage: 'Edited', shootDate: '2026-03-14', language: 'Hindi', songId: null, songTitle: null, tags: ['Romantic', 'Video'] });
    assert.equal((await send('/folders/reels/details?assetId=cover')).body.type, null);
    assert.equal((await send('/folders/nowhere/details')).status, 404);
  });
});

describe('a folder’s song', () => {
  test('puts its files on the release, except one already on another', async () => {
    const own = db.unfiled.splice(db.unfiled.findIndex((a) => a.assetId === 'clip'), 1)[0];
    db.songs[1].assets.push(own);
    const total = () => db.unfiled.length + db.songs.reduce((n, s) => n + s.assets.length, 0);
    const before = total();
    await edit('top', { songId: 's1', tagScope: 'files', replaceDetails: true });
    assert.deepEqual(db.songs[0].assets.map((a) => a.assetId).sort(), ['song', 'still']);
    assert.equal(assetContext('clip').song._id, 's2');
    assert.equal(total(), before, 'no file is lost or doubled');
    await edit('top', { songId: null, tagScope: 'files' });
    assert.equal(assetContext('still').song, null, 'and off it again with the folder');
    assert.equal(assetContext('clip').song._id, 's2');
    assert.equal(total(), before);
  });
});

describe('a folder moved into another', () => {
  test('brings its files what is sent down from above, after what it says itself', async () => {
    await edit('top', { contentStage: 'Edited', shootDate: '2026-05-01', tags: ['Viral'], tagScope: 'tree' });
    db.unfiled.push(asset('vid.mp4', 'reels'));
    await edit('reels', { parentId: 'top' });
    assert.equal(file('vid').contentStage, undefined, 'reels sets its own stage, so top’s does not apply');
    assert.deepEqual(file('vid').tags, ['Viral']);
    db.unfiled.push(asset('pic.png', 'plain'));
    await edit('plain', { parentId: 'top' });
    assert.deepEqual([file('pic').contentStage, file('pic').shootDate], ['Edited', '2026-05-01']);
  });

  test('and nothing, when the folders above keep theirs to themselves', async () => {
    await edit('top', { contentStage: 'Edited', tagScope: 'files' });
    db.unfiled.push(asset('pic.png', 'plain'));
    await edit('plain', { parentId: 'top' });
    assert.equal(file('pic').contentStage, undefined);
  });

  test('a loop of folders does not hang it', async () => {
    db.folders.find((f) => f._id === 'top').parentId = 'deep';
    for (const f of db.folders) f.detailsReach = 'tree';
    await edit('top', { contentStage: 'Edited', tagScope: 'tree' });
    assert.equal(file('lowest').contentStage, 'Edited');
  });
});
