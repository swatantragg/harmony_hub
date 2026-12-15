import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Check, Clapperboard, Folder, X } from 'lucide-react';
import { api } from '../lib/api';
import { pluralise } from '../lib/format';
import { useSession } from '../app/session';
import type { TimelineList, TimelineSummary } from '../lib/timelines';
import { ChooseSourceDialog } from '../features/timelines/SourcePicker';

// ── "An edit timeline arrived" ──────────────────────────────────────────────
// Shown at the top of every page as soon as the sync brings in a timeline, so
// nobody has to know to look under Edit timelines: one that needs its folders
// or link is offered "Choose source" right here, and one that attached itself
// (dropped into a shared folder) is shown, so a person can say it is right or
// change it. "Not now" and "Looks right" are remembered on this device.

const SEEN_KEY = 'gcloud.timelines.seen';
/** An automatic attachment older than this is not news any more. */
const RECENT_MS = 3 * 24 * 60 * 60 * 1000;
/** Timelines listed by name before the rest are summed up. */
const SHOWN = 3;

type Seen = Record<string, string>;
const readSeen = (): Seen => {
  try { return JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}') as Seen; } catch { return {}; }
};
const writeSeen = (seen: Seen) => {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch { /* private mode */ }
};

/** What was seen: a timeline that changes — read again, attached anew — is news again. */
const stampOf = (t: TimelineSummary) => (t.state === 'NEEDS_LINK' ? `needs:${t.scannedAt ?? t.arrivedAt ?? ''}` : `auto:${t.linkedAt ?? ''}`);

const isNews = (t: TimelineSummary, now: number) => t.state === 'NEEDS_LINK'
  || (t.attachedBy === 'same_folder' && t.state !== 'SUPERSEDED' && Boolean(t.linkedAt) && now - Date.parse(t.linkedAt ?? '') < RECENT_MS);

export function TimelinePrompt({ hidden }: { hidden: boolean }) {
  const can = useSession((s) => s.can);
  const allowed = can('asset:edit');
  const { data } = useQuery({
    queryKey: ['timelines'],
    queryFn: () => api<TimelineList>('/timelines'),
    refetchInterval: 60_000,
    enabled: allowed,
  });
  const [seen, setSeen] = useState<Seen>(readSeen);
  const [linking, setLinking] = useState<string | null>(null);

  const now = Date.now();
  const items = (data?.data ?? []).filter((t) => isNews(t, now) && seen[t.assetId] !== stampOf(t));
  const mark = (list: TimelineSummary[]) => {
    const next = { ...seen };
    for (const t of list) next[t.assetId] = stampOf(t);
    setSeen(next);
    writeSeen(next);
  };

  const dialog = linking && <ChooseSourceDialog assetId={linking} onClose={() => setLinking(null)} />;
  if (hidden || !allowed || items.length === 0) return dialog || null;

  const needs = items.filter((t) => t.state === 'NEEDS_LINK');
  const shown = items.slice(0, SHOWN);
  const title = needs.length
    ? `${pluralise(needs.length, 'edit timeline')} arrived — say where ${needs.length === 1 ? 'its' : 'their'} files came from`
    : `${pluralise(items.length, 'edit timeline')} attached on ${items.length === 1 ? 'its' : 'their'} own`;

  return (
    <div className={`note ${needs.length ? 'warn' : 'indigo'} review-prompt tl-prompt`} role="status">
      <Clapperboard size={15} />
      <div className="grow" style={{ minWidth: 0 }}>
        <b>{title}</b>
        <ul className="tl-prompt-list">
          {shown.map((t) => (
            <li key={t.assetId}>
              <span className="tl-prompt-text">
                <span className="tl-prompt-name">{t.displayName}</span>
                <span className="t-small muted">
                  {t.state === 'NEEDS_LINK'
                    ? ` · ${[t.kindLabel, t.folderName ? `in ${t.folderName}` : null].filter(Boolean).join(', ')} — choose its folders or link, so what it uses is counted`
                    : ` · put in a shared folder, so it was attached to ${t.links.map((l) => `“${l.name}”`).join(', ')}. What it uses is counted.`}
                </span>
              </span>
              <span className="row-tight tl-prompt-actions">
                {t.state === 'NEEDS_LINK' ? (
                  <>
                    <button className="btn btn-primary btn-sm" onClick={() => setLinking(t.assetId)}><Folder size={13} /> Choose source</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => mark([t])}>Not now</button>
                  </>
                ) : (
                  <>
                    <button className="btn btn-secondary btn-sm" onClick={() => mark([t])}><Check size={13} /> Looks right</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => setLinking(t.assetId)}><Folder size={13} /> Change source</button>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
        {items.length > shown.length && (
          <Link className="t-small" to="/timelines">{pluralise(items.length - shown.length, 'more timeline')} on Edit timelines</Link>
        )}
      </div>
      <button className="btn btn-ghost btn-sm" onClick={() => mark(items)} aria-label="Hide these until something changes">
        <X size={13} /> Later
      </button>
      {dialog}
    </div>
  );
}
