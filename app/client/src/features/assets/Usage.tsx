import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { BadgeCheck, Film, Flame, TrendingUp } from 'lucide-react';
import { api } from '../../lib/api';
import { InfoTip } from '../../components/InfoTip';
import { pluralise, relative } from '../../lib/format';
import { formatTime } from '../../lib/timecode';
import { rangesText, type AssetUsage, type UsageVersion } from '../../lib/timelines';
import type { Asset } from '../../lib/types';

/** Seek, once the player knows enough to; then play. */
function playFrom(media: HTMLMediaElement | null, at: number) {
  if (!media) return;
  const go = () => {
    media.currentTime = at;
    const started = media.play();
    if (started) started.catch(() => {});
  };
  if (media.readyState >= 1) go();
  else media.addEventListener('loadedmetadata', go, { once: true });
}

/** "1 final · 3 edits" */
const countsText = (finals: number, edits: number) => `${finals} final · ${pluralise(edits, 'edit')}`;

function VersionRow({ v, still }: { v: UsageVersion; still: boolean }) {
  return (
    <li className="usage-final">
      {v.final ? <BadgeCheck size={15} color="var(--ok)" /> : <Film size={14} color="var(--ink-3)" />}
      <span className="usage-final-name">
        <Link className="link-btn" to={`/timelines?open=${encodeURIComponent(v.timelineAssetId)}`}>{v.output?.name ?? v.timelineName}</Link>
        <span className="t-small muted">
          {[
            v.output ? `timeline ${v.timelineName}` : 'finished video not chosen yet',
            v.versionCount > 1 ? `version ${v.versionNo} of ${v.versionCount}` : null,
            v.output?.deleted ? 'video deleted since' : null,
            v.arrivedAt ? relative(v.arrivedAt) : null,
          ].filter(Boolean).join(' · ')}
        </span>
      </span>
      <span className="grow" />
      {v.final && <span className="badge" data-tone="ok">Final</span>}
      {!still && <span className="t-small t-mono muted">{v.rangeKnown ? rangesText(v.ranges, 2) : 'part not known'}</span>}
    </li>
  );
}

/**
 * Where this video, sound or picture has been used, from the editors' timelines
 * (Edit timelines). Two counts: Usage, the final videos it is in, and Used in
 * edits, every version that used it. Under them, for anything with a length, a
 * strip as long as the file — solid where final videos cut in, faint where only
 * edits did — then its time stamps by use, and the versions themselves.
 */
export function Usage({ asset, media }: { asset: Asset; media: HTMLMediaElement | null }) {
  const { data } = useQuery({
    queryKey: ['usage', asset.assetId],
    queryFn: () => api<AssetUsage>(`/usage/assets/${asset.assetId}`),
    staleTime: 30_000,
  });
  // An older server, or one that answered something else: no panel rather than a broken drawer.
  if (!data || !Array.isArray(data.segments) || !Array.isArray(data.versions)) return null;

  const length = data.durationSec
    ?? (media && Number.isFinite(media.duration) && media.duration > 0 ? media.duration : null)
    ?? Math.max(0, ...data.segments.map((s) => s.endSec), ...data.chapters.map((c) => c.endSec));
  const pct = (sec: number) => `${Math.min(100, Math.max(0, (sec / (length || 1)) * 100))}%`;
  const used = data.chapters.filter((c) => c.edits > 0).sort((a, b) => b.usage - a.usage || b.edits - a.edits);

  return (
    <section className="usage" aria-label="Usage">
      <div className="row-tight chapters-head">
        <TrendingUp size={14} />
        <span className="eyebrow">Where it is used</span>
      </div>

      <div className="usage-counts">
        <div className="usage-count" data-kind="final">
          <span className="usage-count-n">{data.usage}</span>
          <span className="usage-count-k">
            Usage
            <InfoTip label="About Usage" className="sm" size={12}>
              <p><b>Final videos this file is in.</b></p>
              <p>
                It goes up by one when an edit that uses this file is set to final, and down again if that is taken
                back. Two versions both set to final are two.
              </p>
              <p>
                An edit is final when the Content stage of its finished video, or of its timeline file, is Final approved
                or Published. Set it with ⋮ → Edit file, or with Set as final on Edit timelines.
              </p>
            </InfoTip>
          </span>
          <span className="t-small muted">final videos</span>
        </div>
        <div className="usage-count" data-kind="edits">
          <span className="usage-count-n">{data.edits}</span>
          <span className="usage-count-k">
            Used in edits
            <InfoTip label="About Used in edits" className="sm" size={12}>
              <p><b>Every version of every edit that used this file</b>, final or not.</p>
              <p>
                Each new version an editor sends back with its timeline adds one: v1, v2 and v3 are three. However many
                times one version cuts to this file, it counts once.
              </p>
            </InfoTip>
          </span>
          <span className="t-small muted">versions, final or not</span>
        </div>
      </div>

      {data.edits === 0 ? (
        <p className="t-small muted" style={{ margin: 0 }}>
          No edit uses this file yet. It is counted when a timeline that uses it is attached on <Link to="/timelines">Edit timelines</Link>.
        </p>
      ) : (
        <div className="stack-3">
          {!data.still && length > 0 && data.segments.length > 0 && (
            <div className="usage-strip-wrap">
              <div className="usage-strip" role="img" aria-label={`Used stretches: ${data.segments.map((s) => `${formatTime(s.startSec)} to ${formatTime(s.endSec)}, ${countsText(s.finals, s.count)}`).join('; ')}`}>
                {data.segments.map((s) => (
                  <button
                    key={`${s.startSec}-${s.endSec}`}
                    type="button"
                    className={`usage-seg ${s.finals ? '' : 'draft'}`}
                    style={{
                      left: pct(s.startSec), width: `max(2px, ${pct(s.endSec - s.startSec)})`,
                      opacity: s.finals ? 0.45 + 0.55 * (s.finals / (data.peakFinals || 1)) : 0.25 + 0.3 * (s.count / (data.peak || 1)),
                    }}
                    title={`${formatTime(s.startSec)}–${formatTime(s.endSec)} · ${countsText(s.finals, s.count)}`}
                    onClick={() => playFrom(media, s.startSec)}
                  />
                ))}
              </div>
              {data.chapters.length > 0 && (
                <div className="usage-chapters" aria-hidden>
                  {data.chapters.map((c) => (
                    <span key={c.id} className="usage-chapter" style={{ left: pct(c.startSec), width: pct(c.endSec - c.startSec) }} title={c.title} />
                  ))}
                </div>
              )}
              <div className="spread t-small muted"><span>0:00</span><span>{formatTime(length)}</span></div>
              <div className="usage-key t-small muted">
                <span><i className="usage-dot" /> in final videos · {formatTime(data.finalSec)}</span>
                <span><i className="usage-dot draft" /> in edits only · {formatTime(Math.max(0, data.usedSec - data.finalSec))}</span>
              </div>
            </div>
          )}

          {data.editsWithoutRanges > 0 && (
            <p className="t-small muted" style={{ margin: 0 }}>
              {pluralise(data.editsWithoutRanges, 'edit')} used this file without saying which part — an EDL from a camera file with its own timecode.
            </p>
          )}

          {used.length > 0 && (
            <div className="stack-2">
              <div className="eyebrow">Time stamps by use</div>
              <ul className="usage-list">
                {used.map((c) => (
                  <li key={c.id}>
                    <button type="button" className="link-btn" onClick={() => playFrom(media, c.startSec)}>{c.title}</button>
                    <span className="t-mono muted">{formatTime(c.startSec)}–{formatTime(c.endSec)}</span>
                    <span className="grow" />
                    <span className="t-small"><b>{countsText(c.usage, c.edits)}</b></span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {data.hotZones.length > 0 && (
            <div className="stack-2">
              <div className="eyebrow">Used, with no time stamp</div>
              <ul className="usage-list">
                {data.hotZones.map((h) => (
                  <li key={`${h.startSec}-${h.endSec}`}>
                    <Flame size={13} color="var(--spark-deep)" />
                    <button type="button" className="link-btn t-mono" onClick={() => playFrom(media, h.startSec)}>{formatTime(h.startSec)}–{formatTime(h.endSec)}</button>
                    <span className="grow" />
                    <span className="t-small">{countsText(h.finals, h.count)} · worth a time stamp</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="stack-2">
            <div className="eyebrow">The edits it is in · {data.edits}</div>
            <ul className="usage-list">
              {data.versions.map((v) => <VersionRow key={v.versionKey} v={v} still={data.still} />)}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
