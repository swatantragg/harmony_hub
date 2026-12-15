// SK-V6.4.0: reading editors' timeline exports — Premiere / Final Cut 7 XML,
// FCPXML, CMX3600 EDL and OpenTimelineIO — into one list of source files and
// the seconds of each that the edit used. Pure logic: no server, no Drive.

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';

const {
  parseTimeline, detectTimeline, mergeRanges, normName, fcpTime, mightBeTimeline,
} = await import('../src/services/timeline-parse.js');

const FCP7 = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="4"><sequence id="s1"><name>Reel cut v2</name><rate><timebase>25</timebase><ntsc>FALSE</ntsc></rate>
<media><video><track>
<clipitem id="c1"><name>Interview A.mp4</name><rate><timebase>25</timebase><ntsc>FALSE</ntsc></rate><in>250</in><out>500</out>
<file id="file-1"><name>Interview A.mp4</name><pathurl>file://localhost/Users/ed/Interview%20A.mp4</pathurl>
<rate><timebase>25</timebase><ntsc>FALSE</ntsc></rate><duration>90000</duration></file></clipitem>
<clipitem id="c2"><name>Interview A.mp4</name><in>495</in><out>600</out><file id="file-1"/></clipitem>
<clipitem id="c3"><name>Title &amp; logo</name><in>0</in><out>50</out></clipitem>
<clipitem id="c4"><name>B roll</name><in>0</in><out>100</out>
<file id="file-2"><name>B roll.mov</name><rate><timebase>30</timebase><ntsc>TRUE</ntsc></rate><duration>3000</duration></file></clipitem>
</track></video>
<audio><track><clipitem id="a1"><in>250</in><out>500</out><file id="file-1"/></clipitem></track></audio></media></sequence></xmeml>`;

describe('Premiere / Final Cut 7 XML', () => {
  const out = parseTimeline('cut.xml', Buffer.from(FCP7));

  test('one entry per source file, clips merged, titles left out', () => {
    assert.equal(out.kind, 'fcp7_xml');
    assert.equal(out.name, 'Reel cut v2');
    assert.equal(out.refs.length, 2);
    const a = out.refs.find((r) => r.name === 'Interview A.mp4');
    // 250–500 and 495–600 frames at 25 fps overlap: one stretch, 10 s to 24 s.
    assert.deepEqual(a.ranges, [[10, 24]]);
    assert.equal(a.mediaDurationSec, 3600);
    assert.deepEqual(a.tracks.sort(), ['audio', 'video']);
    assert.equal(a.absoluteTc, false);
  });

  test('a file referred to by id alone is the file defined earlier', () => {
    assert.equal(out.clipCount, 4, 'c1, c2, c4 and the audio clip; the title has no file');
  });

  test('NTSC rates are 1000/1001 of the timebase', () => {
    const b = out.refs.find((r) => r.name === 'B roll.mov');
    assert.equal(b.ranges[0][1], Math.round((100 / (30000 / 1001)) * 1000) / 1000);
    assert.equal(Math.round(b.mediaDurationSec), 100);
  });
});

describe('FCPXML', () => {
  const xml = `<?xml version="1.0"?><!DOCTYPE fcpxml><fcpxml version="1.10"><resources>
<format id="r1" frameDuration="100/2500s"/>
<asset id="r2" name="Drone 1" start="3600s" duration="120s" hasVideo="1"><media-rep kind="original-media" src="file:///Vol/Drone_1.mov"/></asset>
<asset id="r3" name="Voice" start="0s" duration="60s" hasVideo="0" src="file:///Vol/Voice.wav"/></resources>
<library><event><project name="Promo"><sequence format="r1"><spine>
<asset-clip ref="r2" offset="0s" start="3610s" duration="5s"/>
<clip offset="5s" start="2s" duration="3s"><video ref="r2" offset="0s" start="3650s" duration="10s"/></clip>
<asset-clip ref="r3" offset="8s" start="30s" duration="2s"/>
</spine></sequence></project></event></library></fcpxml>`;
  const out = parseTimeline('p.fcpxml', Buffer.from(xml));

  test('the asset’s own timecode is taken off: seconds into the file', () => {
    assert.equal(out.kind, 'fcpxml');
    const drone = out.refs.find((r) => r.name === 'Drone_1.mov');
    assert.deepEqual(drone.names, ['Drone_1.mov', 'Drone 1']);
    // asset-clip 3610–3615 → 10–15; the <clip> shows 2–5 s of a video placed at 0 → 3652–3655 → 52–55.
    assert.deepEqual(drone.ranges, [[10, 15], [52, 55]]);
    assert.equal(out.fps, 25);
  });

  test('an audio-only asset is an audio track', () => {
    const voice = out.refs.find((r) => r.name === 'Voice.wav');
    assert.deepEqual(voice.ranges, [[30, 32]]);
    assert.deepEqual(voice.tracks, ['audio']);
  });

  test('rational times', () => {
    assert.equal(fcpTime('3600/25s'), 144);
    assert.equal(fcpTime('10s'), 10);
    assert.equal(fcpTime(''), 0);
    assert.equal(Math.round(fcpTime('1001/30000s') * 1e6), 33367);
  });
});

describe('CMX3600 EDL', () => {
  const edl = `TITLE: Short 01
FCM: NON-DROP FRAME

001  AX       V     C        00:01:05:00 00:01:10:12 00:00:00:00 00:00:05:12
* FROM CLIP NAME: Podcast Ep12.mp4
002  AX       AA    C        00:01:05:00 00:01:10:12 00:00:00:00 00:00:05:12
* FROM CLIP NAME: Podcast Ep12.mp4
003  BL       V     C        00:00:00:00 00:00:01:00 00:00:05:12 00:00:06:12
004  AX       V     C        00:00:20:00 00:00:22:00 00:00:06:12 00:00:08:12
* FROM CLIP NAME: Crowd.mov
`;
  const out = parseTimeline('s.edl', Buffer.from(edl));

  test('events become ranges; black is not a source', () => {
    assert.equal(out.kind, 'edl');
    assert.equal(out.name, 'Short 01');
    assert.equal(out.refs.length, 2);
    const p = out.refs.find((r) => r.name === 'Podcast Ep12.mp4');
    assert.deepEqual(p.ranges, [[65, 70.48]]);
    assert.equal(p.absoluteTc, true, 'EDL times are timecode, checked against the file later');
    assert.equal(p.mediaDurationSec, null);
  });

  test('frame rate: drop-frame says 29.97; otherwise the frame numbers tell', () => {
    assert.equal(out.fps, 25);
    const df = parseTimeline('d.edl', Buffer.from('TITLE: x\nFCM: DROP FRAME\n001  AX  V  C  00:00:01;00 00:00:02;00 00:00:00;00 00:00:01;00\n* FROM CLIP NAME: a.mp4\n'));
    assert.equal(df.fps, 29.97);
    const thirty = parseTimeline('t.edl', Buffer.from('TITLE: x\n001  AX  V  C  00:00:01:27 00:00:02:00 00:00:00:00 00:00:01:00\n* FROM CLIP NAME: a.mp4\n'));
    assert.equal(thirty.fps, 30);
    const given = parseTimeline('g.edl', Buffer.from('TITLE: x\n001  AX  V  C  00:00:01:00 00:00:02:00 00:00:00:00 00:00:01:00\n* FROM CLIP NAME: a.mp4\n'), { fps: 50 });
    assert.equal(given.fps, 50);
  });

  test('an EDL saved as .txt is still an EDL', () => {
    assert.equal(detectTimeline('cut.txt', Buffer.from(edl))?.kind, 'edl');
  });
});

describe('OpenTimelineIO', () => {
  const rt = (value, rate = 25) => ({ OTIO_SCHEMA: 'RationalTime.1', rate, value });
  const doc = {
    OTIO_SCHEMA: 'Timeline.1', name: 'T',
    tracks: {
      OTIO_SCHEMA: 'Stack.1',
      children: [{
        OTIO_SCHEMA: 'Track.1', kind: 'Video',
        children: [
          {
            OTIO_SCHEMA: 'Clip.2', name: 'x',
            source_range: { OTIO_SCHEMA: 'TimeRange.1', start_time: rt(90250), duration: rt(125) },
            active_media_reference_key: 'DEFAULT_MEDIA',
            media_references: {
              DEFAULT_MEDIA: {
                OTIO_SCHEMA: 'ExternalReference.1', target_url: 'file:///a/Song%20Video.mp4',
                available_range: { OTIO_SCHEMA: 'TimeRange.1', start_time: rt(90000), duration: rt(7500) },
              },
            },
          },
          { OTIO_SCHEMA: 'Gap.1' },
        ],
      }],
    },
  };
  test('available range start is taken off', () => {
    const out = parseTimeline('t.otio', Buffer.from(JSON.stringify(doc)));
    assert.equal(out.kind, 'otio');
    assert.equal(out.refs[0].name, 'Song Video.mp4');
    assert.deepEqual(out.refs[0].ranges, [[10, 15]]);
    assert.equal(out.refs[0].mediaDurationSec, 300);
  });
});

describe('what is and is not a timeline', () => {
  test('an XML that is something else is not', () => {
    assert.equal(parseTimeline('drawing.xml', Buffer.from('<?xml version="1.0"?><svg/>')), null);
    assert.equal(parseTimeline('notes.xml', Buffer.from('plain words')), null);
  });

  test('project files are named, with the export to make instead', () => {
    const prproj = zlib.gzipSync(Buffer.from('<?xml version="1.0"?><PremiereData Version="3">'));
    const p = parseTimeline('Edit.prproj', prproj);
    assert.equal(p.unsupported, true);
    assert.equal(p.kind, 'prproj');
    assert.match(p.problem, /Final Cut Pro XML/);
    assert.equal(parseTimeline('Edit.drp', Buffer.from('PK\x03\x04')).kind, 'drp');
    const aaf = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    assert.equal(parseTimeline('Edit.aaf', aaf).kind, 'aaf');
    assert.equal(parseTimeline('Report.doc', aaf), null, 'an OLE file that is not .aaf is a Word document');
  });

  test('which names are worth opening', () => {
    for (const n of ['a.xml', 'a.FCPXML', 'a.edl', 'a.otio', 'a.prproj', 'a.drp', 'a.aaf']) assert.equal(mightBeTimeline(n), true, n);
    for (const n of ['a.mp4', 'a.pdf', 'xml', '']) assert.equal(mightBeTimeline(n), false, n);
  });
});

describe('helpers', () => {
  test('names compare the way a person would', () => {
    assert.equal(normName('Interview_A.MP4'), 'interview a');
    assert.equal(normName('Café - Take 2.mov'), 'cafe take 2');
  });
  test('ranges merge when they overlap or touch', () => {
    assert.deepEqual(mergeRanges([[5, 6], [0, 2], [1.95, 3], [6.05, 7]]), [[0, 3], [5, 7]]);
    assert.deepEqual(mergeRanges([[3, 1], [NaN, 2]]), []);
  });
});
