import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, Folder, Link2, Loader2, Search, X } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { Modal, RowSkeletons, useToast } from '../../components/ui';
import { pluralise, relative } from '../../lib/format';
import { useFolderOptions } from '../../lib/vocabulary';
import { useSession } from '../../app/session';
import type { Share } from '../../lib/types';
import type { SourceChoice, TimelineDetail, TimelineState, TimelineStats } from '../../lib/timelines';
import { FinishedVideo } from './FinishedVideo';

// ── Where a timeline's files came from ──────────────────────────────────────
// The folders they are in, the share links they went out on, or both. Used on
// Edit timelines, and from anywhere a timeline file shows — its row in a file
// list, its window, the prompt that says one has arrived — so nobody has to go
// looking for it before what it uses can count.

/** States in which there is nothing to attach: the file was never read as a timeline. */
const UNREADABLE: TimelineState[] = ['PENDING', 'UNSUPPORTED', 'UNREADABLE', 'TOO_LARGE', 'EMPTY'];

/** How many of "every other" folder or link show before a search is needed. */
const OTHERS_SHOWN = 40;

export function StatsLine({ stats }: { stats: TimelineStats }) {
  const parts = [
    `${stats.matched} found`,
    stats.ambiguous ? `${stats.ambiguous} to choose` : null,
    stats.unmatched ? `${stats.unmatched} not found` : null,
    stats.external ? `${stats.external} from outside` : null,
    stats.ignored ? `${stats.ignored} not counted` : null,
  ].filter(Boolean);
  return <span className="t-small muted">{parts.join(' · ')}</span>;
}

/** "2 folders and 1 link" */
export const choiceText = ({ folderIds, shareIds }: SourceChoice) => [
  folderIds.length ? pluralise(folderIds.length, 'folder') : null,
  shareIds.length ? pluralise(shareIds.length, 'link') : null,
].filter(Boolean).join(' and ');

export function AttachButton({
  assetId, choice, suggested = false, onDone, label = 'Attach', disabled = false,
}: { assetId: string; choice: SourceChoice; suggested?: boolean; onDone: (d: TimelineDetail) => void; label?: string; disabled?: boolean }) {
  const toast = useToast();
  const [low, setLow] = useState<TimelineStats | null>(null);
  const any = choice.folderIds.length + choice.shareIds.length > 0;
  const attach = useMutation({
    mutationFn: (confirmLowMatch: boolean) => api<TimelineDetail>(`/timelines/${assetId}/sources`, {
      method: 'PUT', body: { ...choice, suggested, confirmLowMatch },
    }),
    onSuccess: (d) => { setLow(null); onDone(d); toast({ kind: 'ok', title: any ? 'Attached — what it uses now counts' : 'Detached' }); },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409 && err.details.code === 'LOW_MATCH') {
        setLow(err.details.stats as TimelineStats);
        return;
      }
      toast({ kind: 'danger', title: 'Could not attach', body: (err as Error).message });
    },
  });
  return (
    <>
      <button className={`btn btn-sm ${any ? 'btn-primary' : 'btn-ghost'}`} disabled={disabled || attach.isPending} onClick={() => attach.mutate(false)}>
        {attach.isPending ? <Loader2 size={13} className="spin" /> : any && <Check size={13} />} {label}
      </button>
      {low && (
        <Modal
          title="This may be the wrong place"
          width="narrow"
          onClose={() => setLow(null)}
          footer={(
            <div className="row-tight" style={{ justifyContent: 'flex-end', width: '100%' }}>
              <button className="btn btn-ghost" onClick={() => setLow(null)}>Go back</button>
              <button className="btn btn-primary" onClick={() => attach.mutate(true)}>Attach anyway</button>
            </div>
          )}
        >
          <p className="t-body" style={{ margin: 0 }}>
            Only {low.matched + low.ambiguous} of the {low.total - low.external - low.ignored} files this timeline uses are in
            the {choiceText(choice)} you chose. The right ones normally hold most of them.
          </p>
        </Modal>
      )}
    </>
  );
}

/** One folder or link to tick. */
function Pick({
  on, onToggle, icon: Icon, name, note, suggested = false,
}: { on: boolean; onToggle: () => void; icon: typeof Folder; name: string; note: string; suggested?: boolean }) {
  return (
    <label className={`link-pick ${on ? 'on' : ''}`}>
      <input type="checkbox" checked={on} onChange={onToggle} />
      <Icon size={16} color="var(--ink-3)" aria-hidden />
      <span className="grow">
        <b>{name}</b>
        <span className="t-small muted"> {note}</span>
      </span>
      {suggested && <span className="badge" data-tone="indigo">Suggested</span>}
    </label>
  );
}

type Tab = 'folders' | 'links';

/**
 * Every folder and every link there is, the ones that hold this edit's files
 * first and ticked. A suggestion only: anything can be ticked or unticked, and
 * folders and links can be mixed.
 */
export function SourcePicker({
  detail, onClose, onDone, onDetail,
}: {
  detail: TimelineDetail;
  onClose: () => void;
  onDone: (d: TimelineDetail) => void;
  /** Something about the timeline was saved while the picker stays open. */
  onDetail: (d: TimelineDetail) => void;
}) {
  const { timeline, suggestions } = detail;
  const canEdit = useSession((s) => s.can)('asset:edit');
  const attached = (timeline.folderIds?.length ?? 0) + timeline.shareIds.length > 0;
  const [chosen, setChosen] = useState<SourceChoice>(() => (attached
    ? { folderIds: timeline.folderIds ?? [], shareIds: timeline.shareIds }
    : suggestions?.pick ?? { folderIds: [], shareIds: [] }));
  const [tab, setTab] = useState<Tab>(() => (detail.mayLink && chosen.shareIds.length > 0 && chosen.folderIds.length === 0 ? 'links' : 'folders'));
  const [text, setText] = useState('');
  const { data: folderOptions } = useFolderOptions();
  const { data: shares } = useQuery({ queryKey: ['shares'], queryFn: () => api<{ data: Share[] }>('/shares'), enabled: detail.mayLink });

  const toggle = (key: keyof SourceChoice, id: string) => setChosen((c) => ({
    ...c, [key]: c[key].includes(id) ? c[key].filter((x) => x !== id) : [...c[key], id],
  }));

  const total = suggestions?.totalRefs ?? timeline.refCount;
  const goodFolders = suggestions?.folders ?? [];
  const goodLinks = suggestions?.links ?? [];
  const q = text.trim().toLowerCase();
  const otherFolders = useMemo(() => {
    const listed = new Set(goodFolders.map((f) => f.folderId));
    return (folderOptions ?? []).filter((f) => !listed.has(f._id) && (!q || f.path.toLowerCase().includes(q)));
  }, [folderOptions, goodFolders, q]);
  const otherLinks = useMemo(() => {
    const listed = new Set(goodLinks.map((l) => l.shareId));
    return (shares?.data ?? []).filter((s) => !listed.has(s._id)
      && (!q || `${s.targetName ?? s.assetName} ${(s.allowedEmails ?? []).join(' ')}`.toLowerCase().includes(q)));
  }, [shares, goodLinks, q]);

  // What is ticked, named, so it is in view whichever list is open.
  const names = useMemo(() => {
    const out = new Map<string, string>();
    for (const f of folderOptions ?? []) out.set(f._id, f.name);
    for (const f of [...goodFolders, ...(timeline.folders ?? [])]) if (!out.has(f.folderId)) out.set(f.folderId, f.name);
    for (const s of shares?.data ?? []) out.set(s._id, s.targetName ?? s.assetName ?? 'Link');
    for (const l of [...goodLinks, ...timeline.links]) if (!out.has(l.shareId)) out.set(l.shareId, l.name);
    return out;
  }, [folderOptions, shares, goodFolders, goodLinks, timeline]);

  const any = chosen.folderIds.length + chosen.shareIds.length > 0;
  const { data: preview, isFetching } = useQuery({
    queryKey: ['timeline-preview', timeline.assetId, [...chosen.folderIds].sort().join(','), [...chosen.shareIds].sort().join(',')],
    queryFn: () => api<{ stats: TimelineStats }>(`/timelines/${timeline.assetId}/preview`, { method: 'POST', body: chosen }),
    enabled: any,
  });

  const others = tab === 'folders' ? otherFolders : otherLinks;
  const good = tab === 'folders' ? goodFolders.length : goodLinks.length;

  return (
    <Modal
      title="Where did its files come from?"
      subtitle={`${timeline.displayName} — tick the folders its footage, music and pictures are in, or the share link they went out on. Both can be ticked.`}
      onClose={onClose}
      width="wide"
      footer={(
        <div className="spread" style={{ width: '100%', flexWrap: 'wrap', gap: 8 }}>
          <span className="t-small muted" aria-live="polite">
            {!any ? 'Nothing chosen' : isFetching ? 'Checking…' : preview ? <StatsLine stats={preview.stats} /> : null}
          </span>
          <div className="row-tight">
            <button className="btn btn-ghost btn-sm" onClick={onClose}>Not now</button>
            {attached && <AttachButton assetId={timeline.assetId} choice={{ folderIds: [], shareIds: [] }} onDone={onDone} label="Detach all" />}
            <AttachButton assetId={timeline.assetId} choice={chosen} onDone={onDone} disabled={!any} label={`Attach ${choiceText(chosen)}`} />
          </div>
        </div>
      )}
    >
      <div className="stack-4">
        {any && (
          <div className="wrap-gap" aria-label="Chosen">
            {(['folderIds', 'shareIds'] as const).flatMap((key) => chosen[key].map((id) => (
              <button key={id} type="button" className="chip on" onClick={() => toggle(key, id)} title="Untick it">
                {key === 'folderIds' ? <Folder size={13} /> : <Link2 size={13} />} {names.get(id) ?? '…'} <X size={12} />
              </button>
            )))}
          </div>
        )}

        <div className="spread" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div className="seg" role="tablist" aria-label="Folders or share links">
            <button type="button" role="tab" aria-selected={tab === 'folders'} className={tab === 'folders' ? 'on' : ''} onClick={() => setTab('folders')}>
              <Folder size={15} /> Folders
            </button>
            {detail.mayLink && (
              <button type="button" role="tab" aria-selected={tab === 'links'} className={tab === 'links' ? 'on' : ''} onClick={() => setTab('links')}>
                <Link2 size={15} /> Share links
              </button>
            )}
          </div>
          <div className="searchbar" style={{ maxWidth: 320, flex: '1 1 200px' }}>
            <Search size={15} color="var(--ink-3)" />
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={tab === 'folders' ? 'Find a folder' : 'Find a link'}
              aria-label={tab === 'folders' ? 'Find a folder' : 'Find a link'}
            />
          </div>
        </div>

        {good > 0 ? (
          <div className="stack-2">
            <div className="eyebrow">Suggested — {tab === 'folders' ? 'these folders hold files it uses' : 'these links carried files it uses'}</div>
            {tab === 'folders' ? goodFolders.map((f) => (
              <Pick
                key={f.folderId}
                icon={Folder}
                on={chosen.folderIds.includes(f.folderId)}
                onToggle={() => toggle('folderIds', f.folderId)}
                name={f.name}
                note={`· ${f.covers} of ${pluralise(total, 'file')}${f.path && f.path !== f.name ? ` · ${f.path}` : ''}`}
                suggested={suggestions?.recommendedFolders.includes(f.folderId)}
              />
            )) : goodLinks.map((l) => (
              <Pick
                key={l.shareId}
                icon={Link2}
                on={chosen.shareIds.includes(l.shareId)}
                onToggle={() => toggle('shareIds', l.shareId)}
                name={l.name}
                note={[
                  `· ${l.covers} of ${pluralise(total, 'file')}`,
                  l.sameFolder ? 'the timeline is in its folder' : null,
                  !l.live ? (l.revoked ? 'revoked' : 'expired') : null,
                  l.recipients.length ? `for ${l.recipients.join(', ')}` : null,
                  l.createdAt ? `made ${relative(l.createdAt)}` : null,
                ].filter(Boolean).join(' · ')}
                suggested={suggestions?.recommended.includes(l.shareId)}
              />
            ))}
          </div>
        ) : (
          <div className="note warn">
            <AlertTriangle size={16} />
            <div>
              {tab === 'folders'
                ? 'No folder holds a file with a name this edit uses. If the editor renamed them, tick the folder they came from below: they are then found by their length.'
                : 'No link carried the files this edit uses. Tick one below by hand, or choose folders instead.'}
            </div>
          </div>
        )}

        <div className="stack-2">
          <div className="eyebrow">{tab === 'folders' ? 'All other folders' : 'All other links'}</div>
          <div className="pick-scroll">
            {tab === 'folders' ? otherFolders.slice(0, OTHERS_SHOWN).map((f) => (
              <Pick
                key={f._id}
                icon={Folder}
                on={chosen.folderIds.includes(f._id)}
                onToggle={() => toggle('folderIds', f._id)}
                name={f.name}
                note={`· ${pluralise(f.assetCount, 'file')}${(f.depth ?? 0) > 0 ? ` · ${f.path}` : ''}`}
              />
            )) : otherLinks.slice(0, OTHERS_SHOWN).map((s) => (
              <Pick
                key={s._id}
                icon={Link2}
                on={chosen.shareIds.includes(s._id)}
                onToggle={() => toggle('shareIds', s._id)}
                name={s.targetName ?? s.assetName ?? 'Link'}
                note={`· ${pluralise(s.fileCount ?? 0, 'file')} · none of this edit’s files`}
              />
            ))}
          </div>
          {others.length > OTHERS_SHOWN && (
            <span className="t-small muted">Showing {OTHERS_SHOWN} of {others.length} — search to find the rest.</span>
          )}
          {others.length === 0 && <span className="t-small muted">{text ? 'Nothing matches.' : 'There are no others.'}</span>}
          {tab === 'folders' && <span className="t-small muted">A folder includes every folder inside it.</span>}
        </div>

        <FinishedVideo detail={detail} canEdit={canEdit} onChange={onDetail} />
      </div>
    </Modal>
  );
}

/**
 * The source picker for one timeline, opened from wherever the timeline shows.
 * Loads what it needs; once attached, everything that shows the timeline or a
 * source's usage is refreshed.
 */
export function ChooseSourceDialog({ assetId, onClose }: { assetId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ['timeline', assetId],
    queryFn: () => api<TimelineDetail>(`/timelines/${assetId}`),
  });
  const saved = (next: TimelineDetail) => {
    qc.setQueryData(['timeline', assetId], next);
    // Rows, badges, the sidebar count, the prompt and every usage panel change.
    void qc.invalidateQueries();
  };

  const plain = (body: React.ReactNode) => (
    <Modal title="Where did its files come from?" width="narrow" onClose={onClose}
      footer={<div className="row-tight" style={{ justifyContent: 'flex-end', width: '100%' }}><button className="btn btn-secondary" onClick={onClose}>Close</button></div>}>
      {body}
    </Modal>
  );
  if (error) return plain(<div className="note danger">{(error as Error).message}</div>);
  if (isLoading || !data) return plain(<RowSkeletons n={4} />);
  if (UNREADABLE.includes(data.timeline.state)) {
    return plain(<div className="note warn"><AlertTriangle size={16} /><div>{data.timeline.problem ?? 'This timeline could not be read, so it cannot be attached to anything.'}</div></div>);
  }
  return <SourcePicker detail={data} onClose={onClose} onDetail={saved} onDone={(next) => { saved(next); onClose(); }} />;
}
