import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Share2, Ban, Clock, Copy, Download, Eye, Globe, PenLine, UserCheck, Folder as FolderIcon,
  FileIcon, Search, Infinity as InfinityIcon, Layers,
} from 'lucide-react';
import { api } from '../../lib/api';
import { CopyButton, EmptyState, Skeleton, useToast, useDebounced, ConfirmDialog } from '../../components/ui';
import { Select, pairs } from '../../components/Select';
import { LIST_PAGE_SIZES, Pagination, usePaged } from '../../components/Pagination';
import { countdown, date, pluralise, relative } from '../../lib/format';
import type { Share } from '../../lib/types';
import { useMemo, useState } from 'react';
import { useSession } from '../../app/session';
import { ShareContentsDialog } from './ShareContents';
import { ShareSelection } from './ShareSelection';
import { ScrollX } from '../../components/ScrollX';
import { RowMenu, type RowAction } from '../../components/RowMenu';
import { copyText } from '../../lib/clipboard';

const CATEGORIES = [
  { id: 'all', label: 'All', match: () => true },
  { id: 'selections', label: 'Selections', match: (s: Share) => s.target === 'BUNDLE' },
  { id: 'folders', label: 'Folders', match: (s: Share) => s.target === 'FOLDER' },
  { id: 'songs', label: 'Songs', match: (s: Share) => s.target === 'ASSET' && s.family === 'Audio' },
  { id: 'images', label: 'Images', match: (s: Share) => s.target === 'ASSET' && s.family === 'Image' },
  { id: 'videos', label: 'Videos', match: (s: Share) => s.target === 'ASSET' && s.family === 'Video' },
  { id: 'documents', label: 'Documents', match: (s: Share) => s.target === 'ASSET' && s.family === 'Document' },
] as const;

const SHARE_SORTS = [
  ['newest', 'Newest first'],
  ['oldest', 'Oldest first'],
  ['name', 'Name — A to Z'],
  ['nameDesc', 'Name — Z to A'],
  ['expiring', 'Expiring soonest'],
  ['downloads', 'Most downloaded'],
] as const;
type ShareSort = typeof SHARE_SORTS[number][0];

const STATES = [
  ['', 'Every state'], ['live', 'Live only'], ['expired', 'Expired'], ['revoked', 'Revoked'],
  ['never', 'Never expires'],
] as const;

/** "12 files · 2 folders · 8 audio, 3 videos, 1 image" for a selection. */
function bundleSummary(s: Share) {
  const parts = [pluralise(s.fileCount, 'file')];
  if (s.folderCount) parts.push(pluralise(s.folderCount, 'folder'));
  const kinds = ([['Audio', 'audio', 'audio'], ['Video', 'video', 'videos'], ['Image', 'image', 'images'], ['Document', 'document', 'documents']] as const)
    .filter(([k]) => s.summary?.[k])
    .map(([k, one, many]) => pluralise(s.summary![k]!, one, many));
  if (kinds.length > 1) parts.push(kinds.join(', '));
  return parts.join(' · ');
}

/** A link with no expiry sorts after every dated one, never before. */
const remaining = (s: Share) => (s.remainingMs == null ? Number.POSITIVE_INFINITY : s.remainingMs);

export function ShareManager() {
  const [revoking, setRevoking] = useState<Share | null>(null);
  const [viewing, setViewing] = useState<Share | null>(null);
  const [editing, setEditing] = useState<Share | null>(null);
  const [category, setCategory] = useState<string>('all');
  const [sort, setSort] = useState<ShareSort>('newest');
  const [stateFilter, setStateFilter] = useState('');
  const [q, setQ] = useState('');
  const debounced = useDebounced(q);
  const qc = useQueryClient();
  const toast = useToast();
  const can = useSession((s) => s.can);

  const { data, isLoading } = useQuery({
    queryKey: ['shares'],
    queryFn: () => api<{ data: Share[] }>('/shares'),
    refetchInterval: 30_000,
  });

  const revoke = useMutation({
    mutationFn: (id: string) => api(`/shares/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries();
      toast({ kind: 'ok', title: 'Link revoked', body: 'It stopped working immediately, everywhere.' });
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'The link was not revoked', body: e.message }),
  });

  const withdraw = useMutation({
    mutationFn: ({ shareId, recipientId }: { shareId: string; recipientId: string }) =>
      api(`/shares/${shareId}/recipients/${recipientId}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries();
      toast({
        kind: 'ok',
        title: 'That recipient’s link was withdrawn',
        body: 'Everybody else on this allocation keeps working.',
      });
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not withdraw it', body: e.message }),
  });

  const AUDIENCE_ICON = { PUBLIC: Globe, EDITOR: PenLine, RESTRICTED: UserCheck } as const;

  const state = (s: Share) =>
    s.revokedAt ? { label: 'Revoked', status: 'MISSING' }
      : s.expired ? { label: 'Expired', status: 'UNVERIFIED' }
      : s.exhausted ? { label: 'Limit reached', status: 'RESTORING' }
      : { label: 'Live', status: 'AVAILABLE' };

  const live = data?.data.filter((s) => !s.revokedAt && !s.expired && !s.exhausted) ?? [];
  const openEnded = live.filter((s) => s.neverExpires ?? s.expiresAt == null).length;

  const isLive = (s: Share) => !s.revokedAt && !s.expired && !s.exhausted;
  /**
   * Whether the link went out person by person. A link opened up again after
   * being for named people keeps their links working, but the one to copy is
   * its own again.
   */
  const perPerson = (s: Share) => (s.audience ?? 'PUBLIC') === 'RESTRICTED' && (s.recipients?.length ?? 0) > 0;

  const copyLink = async (s: Share) => {
    if (await copyText(s.url)) toast({ kind: 'ok', title: 'Link copied', body: s.url });
    else toast({ kind: 'warn', title: 'The browser would not copy it', body: `Copy it by hand: ${s.url}` });
  };

  /** A link's ⋮ menu: what was Copy, Edit and Revoke along the row, as files and folders have it. */
  const rowActions = (s: Share): RowAction[] => [
    {
      label: 'See what it shares',
      icon: <Eye size={16} />,
      onSelect: () => setViewing(s),
    },
    {
      label: 'Copy link',
      icon: <Copy size={16} />,
      hidden: !isLive(s),
      disabled: perPerson(s),
      disabledReason: 'Each person has a link of their own — copy theirs under Link type.',
      onSelect: () => { copyLink(s); },
    },
    {
      label: 'Edit link',
      icon: <PenLine size={16} />,
      hidden: !can('share:create') || Boolean(s.revokedAt),
      onSelect: () => setEditing(s),
    },
    {
      label: 'Revoke',
      icon: <Ban size={16} />,
      danger: true,
      hidden: !can('share:revoke') || Boolean(s.revokedAt),
      onSelect: () => setRevoking(s),
    },
  ];

  const countFor = (id: string) =>
    (data?.data ?? []).filter(CATEGORIES.find((c) => c.id === id)!.match).length;

  const rows = useMemo(() => {
    const match = CATEGORIES.find((c) => c.id === category)?.match ?? (() => true);
    const term = debounced.trim().toLowerCase();
    const filtered = (data?.data ?? []).filter((s) => {
      if (!match(s)) return false;
      if (stateFilter === 'live' && !isLive(s)) return false;
      if (stateFilter === 'expired' && !s.expired) return false;
      if (stateFilter === 'revoked' && !s.revokedAt) return false;
      if (stateFilter === 'never' && !(s.neverExpires ?? s.expiresAt == null)) return false;
      if (term) {
        const hay = `${s.query ?? ''} ${s.targetName ?? ''} ${s.assetName ?? ''} ${s.songTitle ?? ''} ${s.artistName ?? ''} ${s.createdByName ?? ''} ${s.note ?? ''}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });

    const name = (s: Share) => (s.targetName ?? s.assetName ?? '').toLowerCase();
    const by: Record<ShareSort, (a: Share, b: Share) => number> = {
      newest: (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
      oldest: (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt),
      name: (a, b) => name(a).localeCompare(name(b)),
      nameDesc: (a, b) => name(b).localeCompare(name(a)),
      expiring: (a, b) => remaining(a) - remaining(b),
      downloads: (a, b) => b.downloadCount - a.downloadCount,
    };
    return [...filtered].sort(by[sort]);
  }, [data, category, sort, stateFilter, debounced]);

  const paged = usePaged(rows, {
    initialSize: 24,
    resetKey: `${category}|${sort}|${stateFilter}|${debounced}`,
  });

  return (
    <div className="page stack-4">
      <div className="page-head">
        <h1 className="t-h1">Share links</h1>
      </div>

      {!isLoading && (data?.data.length ?? 0) > 0 && (
        <div className="tiles as-list">
          <div className="stat plain">
            <div className="stat-k">Live right now</div>
            <div className="stat-v indigo">{live.length}</div>
            <div className="stat-n">reachable by anyone with the link</div>
          </div>
          <div className="stat plain">
            <div className="stat-k">Downloads so far</div>
            <div className="stat-v">{data!.data.reduce((n, s) => n + s.downloadCount, 0)}</div>
            <div className="stat-n">across every link ever created</div>
          </div>
          <div className="stat plain">
            <div className="stat-k">Expiring within a day</div>
            <div className="stat-v warn">{live.filter((s) => (s.remainingMs ?? Infinity) < 86_400_000).length}</div>
            <div className="stat-n">
              {openEnded > 0
                ? `${openEnded} other${openEnded === 1 ? '' : 's'} never lapse — revoke those by hand`
                : 'no action needed — they lapse on their own'}
            </div>
          </div>
        </div>
      )}

      {!isLoading && (data?.data.length ?? 0) > 0 && (
        <div className="stack-3">
          <div className="tabs" style={{ overflowX: 'auto' }}>
            {CATEGORIES.map((c) => {
              const n = countFor(c.id);
              return (
                <button
                  key={c.id}
                  className={`tab ${category === c.id ? 'on' : ''}`}
                  onClick={() => setCategory(c.id)}
                >
                  {c.label}
                  <span className="badge-count" style={{ marginLeft: 7 }}>{n}</span>
                </button>
              );
            })}
          </div>

          <div className="toolbar">
            <div className="searchbar" style={{ maxWidth: 320, flex: '1 1 240px' }}>
              <Search size={16} color="var(--ink-3)" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Filter by file, folder, song or person"
                aria-label="Filter share links"
              />
            </div>
            <Select
              style={{ width: 'auto' }}
              value={sort}
              onChange={(v) => setSort(v as ShareSort)}
              options={pairs(SHARE_SORTS)}
              ariaLabel="Sort links"
              keepOrder
            />
            <Select
              style={{ width: 'auto' }}
              value={stateFilter}
              onChange={setStateFilter}
              options={pairs(STATES)}
              ariaLabel="Filter by state"
            />
            <span className="t-small">{rows.length} of {data!.data.length}</span>
          </div>
        </div>
      )}

      {isLoading ? (
        <Skeleton h={260} />
      ) : (data?.data.length ?? 0) === 0 ? (
        <EmptyState
          icon={<Share2 size={26} />}
          title="No links yet"
          body="Open any file and press Share, or search on Home and press Share to send several at once."
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<Share2 size={26} />}
          title="Nothing in this view"
          body="Try the All tab, or clear the search."
        />
      ) : (
        // clip, not hidden: hidden would make the panel the box the bar over
        // the table sticks inside, and the panel itself never scrolls.
        <div className="panel" style={{ overflow: 'clip' }}>
          <ScrollX label="Share links">
            <table className="tbl shares-tbl">
              <thead>
                <tr>
                  <th>Shared</th><th>Link type</th><th>Status</th><th>Expires</th><th>Downloads</th><th>Created by</th>
                  <th className="shares-actions" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {paged.rows.map((s) => {
                  const st = state(s);
                  const Audience = AUDIENCE_ICON[s.audience ?? 'PUBLIC'] ?? Globe;
                  const isFolder = s.target === 'FOLDER';
                  const isBundle = s.target === 'BUNDLE';
                  return (
                    <tr
                      key={s._id}
                      className="clickable"
                      onClick={(e) => {
                        // A click on a button, a link or a copy box is that control's, not the row's.
                        if ((e.target as HTMLElement).closest('button, a, input')) return;
                        setViewing(s);
                      }}
                      title="See everything this link shares"
                    >
                      <td>
                        <div className="row-tight" style={{ fontWeight: 600 }}>
                          {isBundle ? <Layers size={13} color="var(--indigo)" />
                            : isFolder ? <FolderIcon size={13} color="var(--info)" /> : <FileIcon size={13} color="var(--ink-3)" />}
                          {s.targetName ?? s.assetName}
                        </div>
                        <div className="t-small">
                          {isBundle ? `${bundleSummary(s)} · ` : isFolder ? `${pluralise(s.fileCount, 'file')} · ` : s.songTitle ? `${s.songTitle} · ` : ''}
                          {s.canDownload ? 'download allowed' : 'preview only'}
                          {s.note ? ` · ${s.note}` : ''}
                        </div>
                      </td>
                      <td className="t-small">
                        <span className="row-tight"><Audience size={12} /> {s.audienceLabel ?? 'Open to all'}</span>
                        {perPerson(s) ? (
                          <div className="stack-1" style={{ marginTop: 6 }}>
                            {(s.recipients ?? []).map((r) => (
                              <div key={r._id} className="row-tight" style={{ fontSize: 13, gap: 8, opacity: r.revokedAt ? .5 : 1 }}>
                                <span style={{ textDecoration: r.revokedAt ? 'line-through' : 'none' }}>{r.email}</span>
                                {r.revokedAt ? (
                                  <span className="t-small">withdrawn</span>
                                ) : (
                                  <>
                                    <span className="t-small">
                                      {r.accessCount > 0 ? `opened ${r.accessCount}×` : 'not opened'}
                                      {r.downloadCount > 0 ? ` · ${r.downloadCount} downloaded` : ''}
                                    </span>
                                    {!s.revokedAt && (
                                      <>
                                        <CopyButton value={r.url} label="Link" />
                                        {can('share:revoke') && (
                                          <button
                                            className="btn btn-ghost btn-sm"
                                            title={`Withdraw ${r.email}'s link only`}
                                            onClick={() => withdraw.mutate({ shareId: s._id, recipientId: r._id })}
                                          >
                                            <Ban size={11} />
                                          </button>
                                        )}
                                      </>
                                    )}
                                  </>
                                )}
                              </div>
                            ))}
                          </div>
                        ) : s.allowedEmails?.length > 0 ? (
                          <div className="t-small" style={{ fontSize: 13.5 }}>{s.allowedEmails.join(', ')}</div>
                        ) : null}
                      </td>
                      <td><span className="badge" data-status={st.status}><span className="dot" />{st.label}</span></td>
                      <td className="t-small">
                        {s.revokedAt ? `revoked ${relative(s.revokedAt)}`
                          : s.expired ? date(s.expiresAt)
                          : s.remainingMs == null ? (
                            <span className="row-tight" title="This link has no expiry — revoking it is what ends it">
                              <InfinityIcon size={12} /> Never expires
                            </span>
                          )
                          : <span className="row-tight"><Clock size={12} /> {countdown(s.remainingMs)}</span>}
                      </td>
                      <td className="t-small" style={{ fontFamily: 'var(--mono)' }}>
                        <span className="row-tight"><Download size={12} /> {s.downloadCount}{s.maxDownloads ? ` / ${s.maxDownloads}` : ''}</span>
                      </td>
                      <td className="t-small">{s.createdByName}</td>
                      <td className="shares-actions">
                        <RowMenu actions={rowActions(s)} label={`Actions for ${s.targetName ?? s.assetName}`} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ScrollX>
          <div className="panel-body" style={{ paddingTop: 0 }}>
            <Pagination {...paged.bind} noun="link" sizes={LIST_PAGE_SIZES} />
          </div>
        </div>
      )}

      {viewing && (
        <ShareContentsDialog
          share={viewing}
          live={isLive(viewing)}
          onClose={() => setViewing(null)}
          onEdit={can('share:create') ? () => { setEditing(viewing); setViewing(null); } : undefined}
        />
      )}

      {editing && <ShareSelection editing={editing} onClose={() => setEditing(null)} />}

      {revoking && (
        <ConfirmDialog
          title="Revoke this link?"
          danger
          body={
            <>
              <b>{revoking.targetName ?? revoking.assetName}</b> becomes unreachable through this link immediately, even for
              someone who already has it open. You can always create a new one.
              {(revoking.neverExpires ?? revoking.expiresAt == null) && (
                <> This link has no expiry, so revoking is the only thing that ends it.</>
              )}
            </>
          }
          confirmLabel="Revoke now"
          onConfirm={() => revoke.mutate(revoking._id)}
          onClose={() => setRevoking(null)}
        />
      )}
    </div>
  );
}
