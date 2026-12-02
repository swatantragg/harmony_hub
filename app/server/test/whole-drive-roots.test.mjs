// Whole-drive mode makes nothing in Drive.
//
// It used to make a "Quarantine" folder at the top of My Drive on every boot.
// Somebody binned it; the next boot made another. Nothing uploads through the
// app any more, so nothing needs parking, and a Drive people arrange by hand is
// not the app's to add folders to.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

process.env.GCLOUD_SKIP_DOTENV = 'true';
process.env.DRIVE_WHOLE_DRIVE = 'true';
process.env.JWT_SECRET ??= 'roots-test-only-key-material-long-enough';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/roots-test-never-connected';

const made = [];
const stub = () => async () => { throw new Error('not expected in this test'); };

mock.module('../src/storage/drive.js', {
  namedExports: {
    DriveError: class extends Error {},
    FILE_FIELDS: 'id,name',
    FOLDER_MIME: 'application/vnd.google-apps.folder',
    EXPORT_FORMATS: {},
    isGoogleNative: () => false,
    about: stub(), cancelResumableSession: stub(), copyFile: stub(), createResumableSession: stub(),
    deleteFile: stub(), downloadResponse: stub(), driveErrorCode: () => null, emptyTrash: stub(),
    ensureFolder: async (args) => { made.push(args); return { id: `made-${made.length}`, name: args.name }; },
    escapeQuery: (v) => v, getFile: async (id) => ({ id: id === 'root' ? 'my-drive-root' : id, name: 'My Drive', mimeType: 'application/vnd.google-apps.folder' }),
    isAccessDenied: () => false, isNotFound: () => false, isQuotaExceeded: () => false,
    keepRevisionForever: stub(), listAll: stub(), listRevisions: stub(), mapLimit: stub(), properties: (p) => p,
    trashFile: stub(), untrashFile: stub(), updateFile: stub(), uploadSimple: stub(),
  },
});

test('the whole Drive is the library, and booting creates no folder in it', async () => {
  const storage = await import('../src/services/storage.js');
  const { ROOTS } = await import('../src/config.js');
  const report = await storage.ensureRoots();
  assert.equal(ROOTS.assets, 'my-drive-root');
  assert.equal(ROOTS.quarantine, null);
  assert.equal(report.quarantine, undefined);
  assert.deepEqual(made, [], 'no Quarantine folder, nor anything else');
  assert.equal(storage.driveReady(), true);
});
