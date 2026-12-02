import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Inbox, ExternalLink, Pencil, ShieldCheck, Loader2, Folder as FolderIcon, RefreshCw, Search, CheckCheck,
} from 'lucide-react';
import { api, qs } from '../../lib/api';
import { pluralise, relative } from '../../lib/format';
import { describeChanges } from '../../lib/review';
import { useDriveSync } from '../../lib/sync';
import type { Asset, ReviewFolder, ReviewQueue } from '../../lib/types';
import { useSession } from '../../app/session';
import {
  AvailabilityBadge, EmptyState, ReviewBadge, RowSkeletons, TagChip, useDebounced, useToast,
} from '../../components/ui';
import { Pagination } from '../../components/Pagination';
import { PageTitle } from '../../components/InfoTip';
import { FAMILY_ICON } from '../assets/AssetCard';
import { AssetDrawer } from '../assets/AssetDrawer';
import { EditMetadataDialog } from '../assets/EditMetadataDialog';

type Reason = 'all' | 'new' | 'changed';

const REASONS: { key: Reason; label: string }[] = [
  { key: 'all', label: 'Everything' },
  { key: 'new', label: 'New in Drive' },
  { key: 'changed', label: 'Changed in Drive' },
];

/**
 * Everything the Drive sync added or changed that nobody has looked at since.
 *
 * Files arrive through Google Drive now, never through the app, so this is the
 * one place where somebody chooses what a file is and how it is found: a type
 * the sync could only guess, and tags it could not guess at all. A file that
 * was renamed, moved or replaced in Drive comes back here too, because the tags
 * chosen for it may no longer fit.
 */
export function Review() {
  const [params, setParams] = useSearchParams();
  const reason = (REASONS.some((r) => r.key === params.get('reason')) ? params.get('reason') : 'all') as Reason;
  const page = Math.max(1, Number(params.get('page') ?? 1) || 1);
  const [pageSize, setPageSize] = useState(25);
  const [text, setText] = useState(params.get('q') ?? '');
  const q = useDebounced(text.trim(), 300);
  const [openAsset, setOpenAsset] = useState<string | null>(null);
  const [editing, setEditing] = useState<Asset | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const { can } = useSession();
  const canEdit = can('asset:edit');
  const qc = useQueryClient();
  const toast = useToast();

  const set = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    if (key !== 'page') next.delete('page');
    setParams(next, { replace: true });
  };

  useEffect(() => { if ((params.get('q') ?? '') !== q) set('q', q || null); }, [q]);
  useEffect(() => { setPicked(new Set()); }, [reason, page, q]);

  const { data, isLoading, error } = useQuery({
    queryKey: ['review', reason, page, pageSize, q],
    queryFn: () => api<ReviewQueue>(`/review${qs({ reason, page, limit: pageSize, q: q || undefined })}`),
    refetchInterval: 60_000,
  });

  const sync = useDriveSync();

  const done = useMutation({
    mutationFn: (body: { assetIds?: string[]; folderIds?: string[] }) =>
      api<{ reviewed: { files: number; folders: number } }>('/review/done', { method: 'POST', body }),
    onSuccess: (out) => {
      setPicked(new Set());
      qc.invalidateQueries();
      const n = out.reviewed.files + out.reviewed.folders;
      toast({ kind: 'ok', title: n === 1 ? 'Marked reviewed' : `${n} marked reviewed` });
    },
    onError: (err: Error) => toast({ kind: 'danger', title: 'Could not mark them reviewed', body: err.message }),
  });

  const files = data?.files.data ?? [];
  const folders = data?.folders.data ?? [];
  const counts = data?.counts;
  const allPicked = files.length > 0 && files.every((a) => picked.has(a.assetId));
  const toggle = (id: string) => setPicked((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const reasonCount = useMemo(() => ({
    all: counts?.total ?? 0,
    new: (counts?.newFiles ?? 0) + (counts?.newFolders ?? 0),
    changed: (counts?.changedFiles ?? 0) + (counts?.changedFolders ?? 0),
  }), [counts]);

  return (
    <div className="page stack-5">
      <section className="stack-3">
        <div className="spread" style={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
          <PageTitle
            title="Review"
            className="t-display"
            style={{ fontSize: 'clamp(28px, 3.4vw, 40px)' }}
            info={(
              <>
                <p>
                  Files are added, renamed and moved in Google Drive, and the library follows by itself. What
                  it cannot do is choose a file&rsquo;s type and tags — and those are what search finds things by.
                </p>
                <p>
                  Everything here was added or changed in Drive since anybody looked. Check each one, fix its
                  type and tags, and mark it reviewed.
                </p>
                {data?.sync.lastFinishedAt && (
                  <p>
                    Last checked Google Drive {relative(data.sync.lastFinishedAt)}
                    {data.sync.running ? ' · checking again now' : ''}.
                  </p>
                )}
              </>
            )}
          />
          <div className="row-tight" style={{ flexWrap: 'wrap' }}>
            <button
              className="btn btn-secondary"
              onClick={() => sync.mutate(false)}
              aria-label={sync.isPending ? `Checking Google Drive, ${sync.elapsed} elapsed` : 'Check Google Drive now'}
            >
              <RefreshCw size={15} className={sync.isPending ? 'spin' : undefined} />
              {sync.isPending ? `Checking Drive… ${sync.elapsed}` : 'Check Drive now'}
            </button>
            {data?.driveUrl && (
              <a className="btn btn-primary" href={data.driveUrl} target="_blank" rel="noreferrer">
                <ExternalLink size={15} /> Open Google Drive
              </a>
            )}
          </div>
        </div>
        {data && !data.sync.driveReady && (
          <div className="t-small" style={{ color: 'var(--danger)' }}>Google Drive is not answering right now.</div>
        )}
      </section>

      <section className="stack-3">
        <div className="spread" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div className="wrap-gap" role="tablist" aria-label="What to show">
            {REASONS.map((r) => (
              <button
                key={r.key}
                role="tab"
                aria-selected={reason === r.key}
                className={`chip ${reason === r.key ? 'on' : ''}`}
                onClick={() => set('reason', r.key === 'all' ? null : r.key)}
              >
                {r.label}
                <span className="count">{reasonCount[r.key]}</span>
              </button>
            ))}
          </div>
          <div className="searchbar" style={{ maxWidth: 340, flex: '1 1 220px' }}>
            <Search size={16} color="var(--ink-3)" />
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Find by name, type, tag or folder"
              aria-label="Search the review list"
            />
          </div>
        </div>
      </section>

      {error && (
        <div className="note danger"><span className="grow">{(error as Error).message}</span></div>
      )}

      {isLoading ? <RowSkeletons n={6} /> : counts && counts.total === 0 && !q ? (
        <EmptyState
          icon={<Inbox size={26} />}
          title="Nothing to review"
          body="Everything from Google Drive has been looked at."
          action={data?.driveUrl
            ? <a className="btn btn-primary" href={data.driveUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open Google Drive</a>
            : undefined}
        />
      ) : (
        <>
          {folders.length > 0 && (
            <section className="stack-3" aria-labelledby="review-folders">
              <div className="spread">
                <h2 className="t-h2" id="review-folders">Folders <span className="muted">· {data?.folders.total}</span></h2>
                {canEdit && folders.length > 1 && (
                  <button
                    className="btn btn-ghost btn-sm"
                    disabled={done.isPending}
                    onClick={() => done.mutate({ folderIds: folders.map((f) => f._id) })}
                  >
                    <CheckCheck size={14} /> Mark all folders reviewed
                  </button>
                )}
              </div>
              <div className="panel">
                {folders.map((folder) => (
                  <ReviewFolderRow
                    key={folder._id}
                    folder={folder}
                    canEdit={canEdit}
                    busy={done.isPending}
                    onDone={() => done.mutate({ folderIds: [folder._id] })}
                  />
                ))}
              </div>
            </section>
          )}

          <section className="stack-3" aria-labelledby="review-files">
            <div className="spread" style={{ flexWrap: 'wrap', gap: 8 }}>
              <h2 className="t-h2" id="review-files">Files <span className="muted">· {data?.files.total ?? 0}</span></h2>
              {canEdit && files.length > 0 && (
                <div className="row-tight" style={{ flexWrap: 'wrap' }}>
                  <label className="row-tight t-small" style={{ cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={allPicked}
                      onChange={() => setPicked(allPicked ? new Set() : new Set(files.map((a) => a.assetId)))}
                    />
                    Select this page
                  </label>
                  <button
                    className="btn btn-secondary btn-sm"
                    disabled={picked.size === 0 || done.isPending}
                    onClick={() => done.mutate({ assetIds: [...picked] })}
                  >
                    {done.isPending ? <Loader2 size={13} /> : <ShieldCheck size={13} />}
                    {picked.size ? `Mark ${pluralise(picked.size, 'file')} reviewed` : 'Mark selected reviewed'}
                  </button>
                </div>
              )}
            </div>

            {files.length === 0 ? (
              <div className="panel"><div className="panel-body t-small">
                {q ? 'No file waiting for review matches that.' : 'No files are waiting for review.'}
              </div></div>
            ) : (
              <div className="panel">
                {files.map((asset) => (
                  <ReviewFileRow
                    key={asset.assetId}
                    asset={asset}
                    canEdit={canEdit}
                    picked={picked.has(asset.assetId)}
                    onPick={() => toggle(asset.assetId)}
                    onOpen={() => setOpenAsset(asset.assetId)}
                    onEdit={() => setEditing(asset)}
                    busy={done.isPending}
                    onDone={() => done.mutate({ assetIds: [asset.assetId] })}
                  />
                ))}
              </div>
            )}

            {(data?.files.total ?? 0) > pageSize && (
              <Pagination
                page={page}
                pageSize={pageSize}
                total={data?.files.total ?? 0}
                onPage={(p) => set('page', String(p))}
                onPageSize={(n) => { setPageSize(n); set('page', null); }}
                noun="file"
              />
            )}
          </section>
        </>
      )}

      {openAsset && <AssetDrawer assetId={openAsset} onClose={() => setOpenAsset(null)} />}
      {editing && <EditMetadataDialog asset={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function ReviewFileRow({
  asset, canEdit, picked, onPick, onOpen, onEdit, onDone, busy,
}: {
  asset: Asset; canEdit: boolean; picked: boolean; busy: boolean;
  onPick: () => void; onOpen: () => void; onEdit: () => void; onDone: () => void;
}) {
  const Icon = FAMILY_ICON[asset.family];
  const changed = asset.reviewReason === 'CHANGED';
  return (
    <div className="row-item review-row" data-reason={asset.reviewReason ?? 'NEW'}>
      {canEdit && (
        <input
          type="checkbox"
          checked={picked}
          onChange={onPick}
          aria-label={`Select ${asset.displayName}`}
          style={{ flex: 'none' }}
        />
      )}
      <span className="row-icon" data-family={asset.family}><Icon size={18} /></span>
      <span className="row-main">
        <span className="name-line">
          <button className="row-title link-button truncate" onClick={onOpen}>{asset.displayName}</button>
          <ReviewBadge reason={asset.reviewReason} changes={asset.driveChanges} />
        </span>
        <span className="row-sub">
          {changed
            ? `${describeChanges(asset.driveChanges)} ${relative(asset.driveChanges?.at(-1)?.at ?? asset.updatedAt)}.`
            : `Added in Google Drive ${relative(asset.createdAt)}. Type guessed as ${asset.type}.`}
        </span>
        <span className="row-sub">
          <FolderIcon size={11} style={{ verticalAlign: -1 }} /> {asset.folderName ?? 'Library'}
          {' · '}{asset.type}
        </span>
        {asset.tags.length > 0 && (
          <span className="wrap-gap" style={{ marginTop: 5 }}>
            {asset.tags.slice(0, 8).map((t) => <TagChip key={t} name={t} />)}
            {asset.tags.length > 8 && <span className="t-small">+{asset.tags.length - 8}</span>}
          </span>
        )}
      </span>
      <span className="row-tight review-actions" style={{ flex: 'none', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
        <AvailabilityBadge status={asset.availability.status} />
        {canEdit && (
          <>
            <button className="btn btn-primary btn-sm" onClick={onEdit}>
              <Pencil size={13} /> {changed ? 'Check tags' : 'Review and tag'}
            </button>
            <button className="btn btn-secondary btn-sm" disabled={busy} onClick={onDone}>
              <ShieldCheck size={13} /> Looks right
            </button>
          </>
        )}
      </span>
    </div>
  );
}

function ReviewFolderRow({
  folder, canEdit, busy, onDone,
}: { folder: ReviewFolder; canEdit: boolean; busy: boolean; onDone: () => void }) {
  const changed = folder.reviewReason === 'CHANGED';
  return (
    <div className="row-item review-row" data-reason={folder.reviewReason ?? 'NEW'}>
      <span className="row-icon info"><FolderIcon size={18} /></span>
      <span className="row-main">
        <span className="name-line">
          <Link className="row-title truncate" to={`/folders/${folder._id}`}>{folder.name}</Link>
          <ReviewBadge reason={folder.reviewReason} changes={folder.driveChanges} />
        </span>
        <span className="row-sub">
          {changed
            ? `${describeChanges(folder.driveChanges)} ${relative(folder.driveChanges.at(-1)?.at ?? folder.updatedAt)}.`
            : `Added in Google Drive ${relative(folder.createdAt)}.`}
          {' '}{pluralise(folder.assetCount, 'file')} inside{folder.parentName ? `, in ${folder.parentName}` : ''}.
        </span>
        {folder.tags.length > 0 && (
          <span className="wrap-gap" style={{ marginTop: 5 }}>
            {folder.tags.map((t) => <TagChip key={t} name={t} />)}
          </span>
        )}
      </span>
      <span className="row-tight review-actions" style={{ flex: 'none', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
        {folder.driveWebViewLink && (
          <a className="btn btn-ghost btn-sm" href={folder.driveWebViewLink} target="_blank" rel="noreferrer" aria-label={`Open ${folder.name} in Google Drive`}>
            <ExternalLink size={13} />
          </a>
        )}
        {canEdit && (
          <>
            <Link className="btn btn-primary btn-sm" to={`/folders/${folder._id}`}>
              <Pencil size={13} /> {changed ? 'Check tags' : 'Review and tag'}
            </Link>
            <button className="btn btn-secondary btn-sm" disabled={busy} onClick={onDone}>
              <ShieldCheck size={13} /> Looks right
            </button>
          </>
        )}
      </span>
    </div>
  );
}
