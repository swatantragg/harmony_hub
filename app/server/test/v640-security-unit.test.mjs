// SK-V6.4.0: the timeline reader against files made to hurt it.
//
// Anybody who can put a file in the Drive folder can have it read by the
// server, on the one thread that answers everybody. So a file may be refused or
// read wrongly, but it may never stop the server: not by taking for ever, not
// by taking all the memory, not by leaving a record the database refuses.
// Each of the shapes below did one of those before.

import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { readFileSync } from 'node:fs';

process.env.GCLOUD_SKIP_DOTENV = '1';
process.env.JWT_SECRET ??= 'v640-unit-test-key-material-long-enough';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/v640-unit-never-connected';

const { parseTimeline, parseXml, TIMELINE_MAX_BYTES } = await import('../src/services/timeline-parse.js');
const { scanAsset } = await import('../src/services/timeline-scan.js');
const { db } = await import('../src/db.js');
const usage = await import('../src/services/usage.js');

const xmeml = (body) => `<xmeml version="5">${body}`;
const clip = (i, file, name = `n${i}`) => `<clipitem><name>${name}</name><in>${i}</in><out>${i + 9}</out><file id="${file}"><name>${file}.mp4</name></file></clipitem>`;
const sequence = (clips) => xmeml(`<sequence><name>S</name><media><video><track>${clips}</track></video></media></sequence></xmeml>`);
/** Runs it, and fails if it took longer than any file of that size should. Generous: this is for hangs, not for speed. */
const within = (ms, what, run) => {
  const t = performance.now();
  let out = null;
  try { out = run(); } catch (err) { assert.ok(err instanceof Error && !(err instanceof RangeError), `${what}: ${err?.message}`); }
  const took = performance.now() - t;
  assert.ok(took < ms, `${what} took ${Math.round(took)} ms`);
  return out;
};

describe('a file that would stop the server is read, or refused, quickly', () => {
  const N = 300_000;
  const shapes = {
    'tags that never close': xmeml('<a '.repeat(N)),
    'comments that never close': xmeml('<!--'.repeat(N)),
    'closing tags that never close': xmeml('</a'.repeat(N)),
    'CDATA that never closes': xmeml('<![CDATA['.repeat(N)),
    'instructions that never close': xmeml('<?'.repeat(N)),
    'doctypes that never close': xmeml('<!DOCTYPE ['.repeat(N)),
    'declarations, one after another': xmeml('<!a>'.repeat(N)),
    'quotes that never close': xmeml('<a b="'.repeat(N)),
    'closing tags with nothing to close': xmeml('<a>'.repeat(N) + '</b>'.repeat(N)),
    'one endless attribute': xmeml(`<a ${'b'.repeat(N)}>`),
    'attributes with no values': xmeml(`<a ${'b = '.repeat(N)}>`),
    'an element inside an element, for ever': xmeml('<a>'.repeat(N) + '<file id="1"/>'),
    'many files, deep down': xmeml('<a>'.repeat(3000) + '<file id="1"><name>q</name></file>'.repeat(N)),
    'ampersands': xmeml(`<a>${'&'.repeat(N)}${'&a'.repeat(N)}</a>`),
  };
  for (const [what, text] of Object.entries(shapes)) {
    test(what, () => { within(4000, what, () => parseTimeline('a.xml', text)); });
  }

  test('an EDL line with endless spaces, and one with endless words', () => {
    const head = 'TITLE: x\nFCM: NON-DROP FRAME\n001  AX  V  C  00:00:10:00 00:00:15:00 01:00:00:00 01:00:05:00\n';
    for (const line of [`* FROM CLIP NAME: a${' '.repeat(N)}b`, `* SOURCE FILE: a${' '.repeat(N)}b`, `002 ${' '.repeat(N)}x`, `002  ${'A '.repeat(N)}`]) {
      const read = within(4000, line.slice(0, 20), () => parseTimeline('a.edl', head + line));
      assert.equal(read.kind, 'edl');
    }
  });

  test('a project file that unpacks to gigabytes is not unpacked', () => {
    const bomb = zlib.gzipSync(Buffer.alloc(300 * 1024 * 1024));
    const before = process.memoryUsage().rss;
    assert.equal(within(2000, 'gzip', () => parseTimeline('p.prproj', bomb)), null);
    assert.ok(process.memoryUsage().rss - before < 100 * 1024 * 1024);
    const real = zlib.gzipSync(Buffer.from(`<?xml version="1.0"?><PremiereData Version="3">${'<Object/>'.repeat(50_000)}</PremiereData>`));
    assert.equal(parseTimeline('p.prproj', real).unsupported, true, 'a real project is still named for what it is');
  });

  test('tens of millions of elements are refused with a reason', () => {
    assert.throws(() => parseTimeline('a.xml', xmeml('<a/>'.repeat(2_100_000))), /too many parts/);
  });

  test('an OTIO nested thousands deep is refused with a reason; a normal one is read', () => {
    const nest = (n, inner = '') => '{"OTIO_SCHEMA":"Stack.1","children":['.repeat(n) + inner + ']}'.repeat(n);
    assert.throws(() => parseTimeline('a.otio', `{"OTIO_SCHEMA":"Timeline.1","tracks":${nest(50_000)}}`), /nested too deep/);
    const one = '{"OTIO_SCHEMA":"Clip.1","name":"A.mp4","media_reference":{"OTIO_SCHEMA":"ExternalReference.1","target_url":"A.mp4"}}';
    assert.equal(parseTimeline('a.otio', `{"OTIO_SCHEMA":"Timeline.1","tracks":${nest(20, one)}}`).refs.length, 1);
  });
});

describe('what a file says is data, and nothing more', () => {
  test('entities a file defines are not expanded, nor is anything fetched for it', () => {
    const lol = '<!DOCTYPE xmeml [<!ENTITY a "lol"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY x SYSTEM "file:///etc/passwd">]>';
    const read = parseTimeline('a.xml', `<?xml version="1.0"?>${lol}${sequence(clip(1, 'f1', '&b;').replace('f1.mp4', '&x;.mp4'))}`);
    assert.deepEqual(read.refs.map((r) => r.name), ['&x;.mp4']);
    assert.ok(read.refs[0].names.includes('&b;'));
    assert.ok(!/root:|lollol/.test(JSON.stringify(read)));
  });

  test('names from the object prototype are only names', () => {
    const read = parseTimeline('a.xml', sequence(['__proto__', 'constructor', 'toString', 'hasOwnProperty'].map((n, i) => clip(i, n)).join('')));
    assert.equal(read.refs.length, 4);
    assert.equal(({}).polluted, undefined);
    const tree = parseXml('<a __proto__="1" constructor="2"><__proto__>x</__proto__></a>');
    assert.equal(tree.children[0].attrs.constructor, '2');
    assert.equal(parseXml('<a>&constructor;&toString;</a>').children[0].text, '&constructor;&toString;');
    parseTimeline('a.otio', '{"OTIO_SCHEMA":"Timeline.1","__proto__":{"polluted":1},"tracks":{"OTIO_SCHEMA":"Stack.1","children":[]}}');
    assert.equal(({}).polluted, undefined);
  });

  test('an OTIO with objects and lists where text belongs keeps no objects: a screen would break on them', () => {
    const bad = { a: [1] };
    const doc = {
      OTIO_SCHEMA: 'Timeline.1', name: bad,
      tracks: { OTIO_SCHEMA: 'Stack.1', children: [
        { OTIO_SCHEMA: 'Track.1', kind: bad, children: [
          { OTIO_SCHEMA: 'Clip.1', name: bad, media_reference: { OTIO_SCHEMA: 'ExternalReference.1', target_url: bad, name: 'A.mp4' } },
          { OTIO_SCHEMA: 'Clip.1', name: 'B.mp4', media_reference: { OTIO_SCHEMA: bad, target_url: { toString: 1 } }, source_range: 'x' },
          { OTIO_SCHEMA: { toString: 1 } }, 7, null, 'x', [[]],
        ] },
        { OTIO_SCHEMA: 'Track.1', children: 5 }, { OTIO_SCHEMA: 'Track.1', children: bad },
      ] },
    };
    const read = parseTimeline('a.otio', JSON.stringify(doc));
    assert.equal(read.name, null);
    assert.deepEqual(read.refs.map((r) => r.name), ['A.mp4', 'B.mp4']);
    for (const r of read.refs) {
      assert.ok(r.path === null || typeof r.path === 'string');
      assert.ok(r.names.every((n) => typeof n === 'string'));
    }
  });

  test('a file seen under a hundred thousand names, or one name a megabyte long, is kept to a sane size', () => {
    const many = within(6000, 'names', () => parseTimeline('a.xml', sequence(Array.from({ length: 60_000 }, (_, i) => clip(i, 'A')).join(''))));
    assert.equal(many.refs.length, 1);
    assert.ok(many.refs[0].names.length <= 20);
    const long = parseTimeline('a.xml', sequence(clip(1, 'f', 'x'.repeat(1_000_000)).replace('f.mp4', 'y'.repeat(1_000_000))));
    assert.ok(JSON.stringify(long).length < 5000);
  });

  test('a timeline bigger than its record may be is said to be too large, and keeps what people decided', async () => {
    const asset = { assetId: 't', displayName: 'Big.edl', drive: { fileId: 'd', sizeBytes: 1 }, timeline: { folderIds: ['f1'] } };
    const tc = (s) => [s / 3600, (s / 60) % 60, s % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':');
    const lines = ['TITLE: big', 'FCM: NON-DROP FRAME'];
    for (let f = 0; f < 125; f += 1) {
      for (let i = 0; i < 2000; i += 1) lines.push(`001  ${'R'.repeat(40)}${f}  V  C  ${tc(i * 40)}:01 ${tc(i * 40 + 5)}:02 00:00:00:00 00:00:05:00`);
    }
    const t = await scanAsset(asset, { read: async () => Buffer.from(lines.join('\n')), rows: [] });
    assert.equal(t.status, 'TOO_LARGE', t.problem);
    assert.deepEqual(t.folderIds, ['f1']);
    assert.equal(t.refs, undefined);
  });

  test('the size limit is checked before the file is fetched', async () => {
    const asset = { assetId: 't', displayName: 'Big.xml', drive: { fileId: 'd', sizeBytes: TIMELINE_MAX_BYTES + 1 } };
    const t = await scanAsset(asset, { read: () => assert.fail('it must not be read'), rows: [] });
    assert.equal(t.status, 'TOO_LARGE');
  });
});

describe('five thousand damaged exports', () => {
  // A small seeded generator, so a failure can be run again.
  let seed = 20261215;
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
  const originals = {
    'a.xml': sequence(`${clip(1, 'f1')}${clip(50, 'f2')}<clipitem><in>-1</in><out>-1</out><file id="f1"/></clipitem>`),
    'a.fcpxml': '<?xml version="1.0"?><!DOCTYPE fcpxml><fcpxml version="1.10"><resources><format id="r1" frameDuration="100/2500s"/><asset id="r2" name="A" start="0s" duration="60s" hasVideo="1"><media-rep kind="original-media" src="file:///x/A%20B.mp4"/></asset></resources><library><event><project name="P"><sequence format="r1"><spine><asset-clip ref="r2" offset="0s" start="5s" duration="10s"/></spine></sequence></project></event></library></fcpxml>',
    'a.edl': 'TITLE: t\nFCM: NON-DROP FRAME\n\n001  AX       V     C        00:00:10:00 00:00:15:00 01:00:00:00 01:00:05:00\n* FROM CLIP NAME: A.mp4\n* SOURCE FILE: /x/A.mp4\n',
    'a.otio': JSON.stringify({ OTIO_SCHEMA: 'Timeline.1', name: 'T', tracks: { OTIO_SCHEMA: 'Stack.1', children: [{ OTIO_SCHEMA: 'Track.1', kind: 'Video', children: [{ OTIO_SCHEMA: 'Clip.1', name: 'A.mp4', source_range: { start_time: { value: 5, rate: 25 }, duration: { value: 50, rate: 25 } }, media_reference: { OTIO_SCHEMA: 'ExternalReference.1', target_url: 'file:///A.mp4' } }] }] } }),
  };
  const bits = ['<', '>', '"', "'", '&', '/', '</', '<!--', '-->', ']]>', '<![CDATA[', '\0', '�', '-1', '1e999', 'NaN', '{', '}', '[', ']', 'null', '%', '%00', '\n', '__proto__', '$where', '../../etc/passwd'];
  const damage = (text) => {
    let s = text;
    for (let i = 0; i < 1 + rnd(6); i += 1) {
      const at = rnd(s.length + 1);
      const len = rnd(30);
      s = [
        () => s.slice(0, at) + s.slice(at + len), () => s.slice(0, at) + bits[rnd(bits.length)] + s.slice(at),
        () => s.slice(0, at), () => s.slice(0, at) + s.slice(at, at + len).repeat(1 + rnd(50)) + s.slice(at + len),
        () => s.slice(0, at) + String.fromCharCode(rnd(65536)) + s.slice(at + 1),
      ][rnd(5)]();
    }
    return s;
  };

  test('each is read, or refused; none hangs, and what is read has the right shape', async () => {
    const t = performance.now();
    let read = 0;
    for (const [name, text] of Object.entries(originals)) {
      assert.ok(parseTimeline(name, text).refs.length > 0, `${name} itself is readable`);
      for (let i = 0; i < 1250; i += 1) {
        const bad = damage(text);
        const asset = { assetId: 't', displayName: name, drive: { fileId: 'd', sizeBytes: bad.length } };
        const got = await scanAsset(asset, { read: async () => Buffer.from(bad), rows: [] });
        assert.ok(['PARSED', 'EMPTY', 'UNREADABLE', 'UNSUPPORTED', 'NOT_TIMELINE'].includes(got.status), `${got.status}: ${bad}`);
        assert.ok(!/stack size|undefined|not a function|not iterable|Cannot /.test(got.problem ?? ''), `${got.problem}\n${bad}`);
        if (got.status !== 'PARSED') continue;
        read += 1;
        for (const r of got.refs) {
          assert.equal(typeof r.name, 'string');
          assert.ok(r.name.length > 0 && r.key.length > 0);
          for (const [a, b] of r.ranges) assert.ok(Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b > a, `${a}–${b}\n${bad}`);
        }
      }
    }
    assert.ok(read > 500, `${read} of them still named their files`);
    assert.ok(performance.now() - t < 30_000);
  });
});

describe('a large library', () => {
  beforeEach(() => { for (const k of Object.keys(db)) db[k] = []; });

  test('ten thousand files and two hundred timelines: the list, the badge and one file’s usage each answer in time', () => {
    const day = (n) => new Date(Date.parse('2026-01-01T00:00:00Z') + n * 60_000).toISOString();
    db.folders = Array.from({ length: 200 }, (_, i) => ({ _id: `f${i}`, name: `Folder ${i}`, parentId: i > 20 ? `f${i % 20}` : null, tags: [], deletedAt: null, createdAt: day(0) }));
    db.unfiled = Array.from({ length: 10_000 }, (_, i) => ({
      assetId: `a${i}`, displayName: `Shot ${i}.mp4`, originalName: `Shot ${i}.mp4`, family: 'Video', mimeType: 'video/mp4', folderId: `f${i % 200}`, tags: [], durationSec: 60, chapters: [],
      drive: { fileId: `d${i}`, name: `Shot ${i}.mp4`, createdAt: day(i) }, availability: { status: 'AVAILABLE' }, deletedAt: null, createdAt: day(i),
    }));
    for (let t = 0; t < 200; t += 1) {
      const refs = Array.from({ length: 40 }, (_, i) => {
        const name = `Shot ${(t * 37 + i * 200) % 10_000}.mp4`;
        return { key: `${name}|`, name, names: [name], path: null, mediaDurationSec: null, ranges: [[i, i + 5]], rangeKnown: true, absoluteTc: false, tracks: ['video'] };
      });
      const asset = {
        assetId: `t${t}`, displayName: `Edit ${t} v1.xml`, family: 'Document', folderId: 'f1', tags: [], contentStage: t % 2 ? 'Final approved assets' : 'Edited',
        drive: { fileId: `dt${t}`, name: `Edit ${t} v1.xml`, createdAt: day(20_000 + t) }, availability: { status: 'AVAILABLE' }, deletedAt: null, createdAt: day(20_000 + t),
        timeline: { status: 'PARSED', kind: 'fcp7_xml', refs, shareIds: [], folderIds: [] },
      };
      db.unfiled.push(asset);
      usage.attachFolders(asset, [...new Set(refs.map((r) => db.unfiled.find((a) => a.displayName === r.name).folderId))]);
    }
    const list = within(8000, 'the list', () => { const { of } = usage.standings(); return db.unfiled.filter((a) => a.timeline).map((asset) => usage.timelineSummary(asset, { standing: of(asset) })); });
    assert.equal(list.filter((t) => t.final).length, 100);
    const top = within(8000, 'the ranking', () => usage.topUsage({ limit: 20 }));
    assert.ok(top.files.length > 0);
    const one = within(8000, 'one file', () => usage.assetUsage(db.unfiled[37]));
    assert.ok(one.edits >= 1);
  });
});

describe('nothing a file names reaches a page as markup', () => {
  test('no screen of timelines, usage or help writes raw HTML', async () => {
    const { readdirSync, statSync } = await import('node:fs');
    const root = new URL('../../client/src/', import.meta.url);
    const files = [];
    const look = (dir) => { for (const f of readdirSync(dir)) { const u = new URL(f, dir); if (statSync(u).isDirectory()) look(new URL(`${f}/`, dir)); else if (/\.tsx?$/.test(f)) files.push(u); } };
    look(root);
    assert.ok(files.length > 50);
    const raw = files.filter((u) => /dangerouslySetInnerHTML|\.innerHTML\s*=|document\.write|\beval\(|new Function\(/.test(readFileSync(u, 'utf8'))).map((u) => u.pathname.split('/client/src/')[1]);
    assert.deepEqual(raw, []);
  });
});
