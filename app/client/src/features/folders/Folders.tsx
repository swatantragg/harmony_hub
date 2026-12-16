import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Folder as FolderIcon, FolderPlus, ArrowLeft, AlertTriangle, FolderInput,
  Pencil, Trash2, Search, Music2, Film, Image as ImageIcon, FileText, Share2, ExternalLink,
  Inbox, Loader2, X, Files, FolderTree, Tag as TagIcon, FileSpreadsheet, ArrowRight,
} from 'lucide-react';
import { TagExportDialog } from '../tagging/TagExportDialog';
import { api } from '../../lib/api';
import {
  ConfirmDialog, EmptyState, Modal, ReviewBadge, RowSkeletons, Skeleton, TagChip, useDebounced, useToast,
} from '../../components/ui';
import { RowMenu } from '../../components/RowMenu';
import { LIST_PAGE_SIZES, Pagination, usePaged } from '../../components/Pagination';
import type { RowAction } from '../../components/RowMenu';
import { AssetList, StageChip } from '../assets/AssetCard';
import { AssetDrawer } from '../assets/AssetDrawer';
import { FolderRemarksField, NewFolderDialog } from './FolderPicker';
import { DETAIL_KEYS, DETAIL_LABEL, FolderDetailsFields, detailsOf, type FolderDetails } from './FolderDetailsFields';
import { MoveDialog } from './MoveDialog';
import { ShareDialog } from '../shares/ShareDialog';
import { ShareButton } from '../shares/ShareButton';
import { TagPicker } from '../tagging/TagPicker';
import { bytes, date, day, pluralise, relative } from '../../lib/format';
import { isSameTag } from '../../lib/vocabulary';
import { describeChanges, ownDescription } from '../../lib/review';
import { useSession } from '../../app/session';
import { InfoTip } from '../../components/InfoTip';
import type { Asset, Folder, Family } from '../../lib/types';
import {
  ArrangeSelect, arrangeFiles, arrangeFolders, folderBytes, folderFiles, useFileSort, useFolderSort,
} from './arrange';

const FAMILY_ICON: Record<string, typeof Music2> = { Audio: Music2, Video: Film, Image: ImageIcon, Document: FileText };

/** Where a folder's tags and details go when it is edited: itself, its files, or every file below it. */
type TagScope = 'folder' | 'files' | 'tree';
const FAMILY_ORDER: Family[] = ['Audio', 'Video', 'Image', 'Document'];
const FAMILY_LABEL: Record<Family, string> = {
  Audio: 'Audio', Video: 'Videos', Image: 'Images', Document: 'Documents',
};

/** What the top of the library holds: its folders, and the files beside them. */
interface LibraryRoot {
  subfolders: Folder[];
  assets: Asset[];
  assetCount: number;
  totalBytes: number;
  driveWebViewLink: string | null;
}

/** A heading over one list, with the dropdown that arranges it. */
function SectionHead({ title, count, children }: { title: string; count: number; children?: ReactNode }) {
  return (
    <div className="section-head">
      <h2 className="t-h3">
        {title} <span className="section-count">{count.toLocaleString()}</span>
      </h2>
      {children}
    </div>
  );
}

function useFolderActions(folder: Folder | null, opts: { onDeleted?: () => void } = {}) {
  // Open, and for whom: a scope asked for by the button pressed, or 'default'.
  const [editing, setEditing] = useState<TagScope | 'default' | null>(null);
  const [sharing, setSharing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [addingChild, setAddingChild] = useState(false);
  const [exporting, setExporting] = useState(false);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const can = useSession((s) => s.can);

  const remove = useMutation({
    mutationFn: () => api<{ filesReleased: number }>(`/folders/${folder?._id}`, { method: 'DELETE' }),
    onSuccess: (r) => {
      qc.invalidateQueries();
      toast({
        kind: 'ok',
        title: 'Folder removed',
        body: `${pluralise(r.filesReleased, 'file')} moved back to the library root, in Google Drive too. Nothing was deleted.`,
      });
      opts.onDeleted?.();
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not remove the folder', body: e.message }),
  });

  // Beside the ⋮, not in it: see ShareButton.
  const share: RowAction = {
    label: 'Share folder',
    icon: <Share2 size={16} />,
    hidden: !folder || !can('share:create'),
    disabled: (folder?.totalAssetCount ?? folder?.assetCount ?? 0) === 0,
    disabledReason: 'Nothing is filed in this folder or in any folder inside it yet.',
    onSelect: () => setSharing(true),
  };

  const actions: RowAction[] = folder ? [
    {
      label: 'New folder inside',
      icon: <FolderPlus size={16} />,
      hidden: !can('asset:upload'),
      onSelect: () => setAddingChild(true),
    },
    {
      label: 'Move folder',
      icon: <FolderInput size={16} />,
      hidden: !can('asset:edit'),
      onSelect: () => setMoving(true),
    },
    {
      label: 'Edit folder',
      icon: <Pencil size={16} />,
      hidden: !can('asset:edit'),
      onSelect: () => setEditing('default'),
    },
    {
      // Everything in it and below it: its files, its subfolders and theirs.
      label: 'Download tags (Excel)',
      icon: <FileSpreadsheet size={16} />,
      hidden: !can('asset:read'),
      onSelect: () => setExporting(true),
    },
    {
      label: 'Delete folder',
      icon: <Trash2 size={16} />,
      danger: true,
      hidden: !can('asset:delete'),
      onSelect: () => setDeleting(true),
    },
  ] : [];

  const dialogs = folder ? (
    <>
      {editing && <EditFolderDialog folder={folder} defaultScope={editing === 'default' ? undefined : editing} onClose={() => setEditing(null)} />}
      {sharing && <ShareDialog folder={folder} onClose={() => setSharing(false)} />}
      {exporting && <TagExportDialog folder={{ _id: folder._id, name: folder.name }} onClose={() => setExporting(false)} />}
      {moving && (
        <MoveDialog
          target={{ kind: 'folder', id: folder._id, name: folder.name, currentParentId: folder.parentId ?? null }}
          onClose={() => setMoving(false)}
        />
      )}
      {addingChild && (
        <NewFolderDialog
          parentId={folder._id}
          parentName={folder.name}
          onClose={() => setAddingChild(false)}
          onCreated={(f) => { setAddingChild(false); navigate(`/folders/${f._id}`); }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title={`Remove “${folder.name}”?`}
          body={
            <>
              The {pluralise(folder.assetCount, 'file')} inside go back to the library — nothing is
              deleted — they are moved back to the library root, in Google Drive as well as here, and
              only the emptied folder goes to the bin. Any share link pointing at this folder stops
              resolving, since the grouping it described is gone.
            </>
          }
          confirmLabel="Remove folder"
          onConfirm={() => remove.mutate()}
          onClose={() => setDeleting(false)}
        />
      )}
    </>
  ) : null;

  return {
    actions, share, dialogs,
    openMove: () => setMoving(true),
    openNewChild: () => setAddingChild(true),
    openEdit: (scope: TagScope | 'default' = 'default') => setEditing(scope),
  };
}

function FolderRow({ folder, onOpen }: { folder: Folder; onOpen: () => void }) {
  const { actions, share, dialogs } = useFolderActions(folder);
  return (
    <>
      <div className="row-item" role="button" tabIndex={0} onClick={onOpen}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); }
        }}
      >
        <span className="row-icon info"><FolderIcon size={20} /></span>
        <span className="row-main">
          <span className="name-line">
            <span className="row-title">{folder.name}</span>
            {folder.awaitingReview && <ReviewBadge reason={folder.reviewReason} changes={folder.driveChanges} />}
          </span>
          {folder.parentName && <span className="row-sub">in {folder.parentName}</span>}
          {ownDescription(folder.description) && <span className="row-sub">{folder.description}</span>}
          {(folder.tags.length > 0 || folder.needsAttention > 0 || folder.subfolderCount > 0 || (folder.newFileCount ?? 0) > 0) && (
            <span className="wrap-gap" style={{ marginTop: 5 }}>
              {(folder.newFileCount ?? 0) > 0 && (
                <span className="tag new-tag" title="Files added or changed in Google Drive that nobody has reviewed yet">
                  {pluralise(folder.newFileCount ?? 0, 'file')} to review
                </span>
              )}
              {folder.needsAttention > 0 && (
                <span className="tag" style={{ background: 'var(--danger-soft)', color: 'var(--danger-ink)', borderColor: 'var(--danger-edge)' }}>
                  {folder.needsAttention} need{folder.needsAttention === 1 ? 's' : ''} attention
                </span>
              )}
              {folder.subfolderCount > 0 && (
                <span className="tag">{pluralise(folder.subfolderCount, 'subfolder')}</span>
              )}
              {folder.tags.slice(0, 3).map((t) => <TagChip key={t} name={t} />)}
            </span>
          )}
        </span>
        <span className="row-meta" title="Everything inside, its subfolders included">
          <span>{pluralise(folderFiles(folder), 'file')}</span>
          <b>{bytes(folderBytes(folder))}</b>
        </span>
        <ShareButton action={share} name={folder.name} />
        <RowMenu actions={actions} label={`Actions for ${folder.name}`} />
      </div>
      {dialogs}
    </>
  );
}

/**
 * "To review" beside the Folders heading. Lit while folders added or changed in Google
 * Drive are waiting for somebody to review and tag them, grey when none are —
 * and it says which, on hover or on a tap. Lit, it opens the one new folder, or
 * lists them when there are several.
 */
function NewFromDriveButton({ listing, onList }: { listing: boolean; onList: (on: boolean) => void }) {
  const navigate = useNavigate();
  const [tipOpen, setTipOpen] = useState(false);
  const { data } = useQuery({
    queryKey: ['folders', 'new-from-drive'],
    queryFn: () => api<{ data: Folder[]; total: number }>('/folders?review=pending'),
    staleTime: 30_000,
  });
  const count = data?.total ?? data?.data?.length ?? 0;

  // A phone has no hover, so a tap on the grey one shows the explanation instead.
  useEffect(() => {
    if (!tipOpen) return undefined;
    const t = setTimeout(() => setTipOpen(false), 5000);
    return () => clearTimeout(t);
  }, [tipOpen]);

  const tip = listing
    ? `Showing only the ${pluralise(count, 'folder')} added or changed in Google Drive. Click to show every folder again.`
    : count === 0
      ? 'Nothing to review from Google Drive. When somebody adds, renames or moves a folder in Drive, this lights up until that folder has been reviewed and tagged.'
      : count === 1
        ? '1 folder was added or changed in Google Drive and nobody has reviewed it yet. Click to open it.'
        : `${count} folders were added or changed in Google Drive and nobody has reviewed them yet. Click to list them.`;

  const onClick = () => {
    if (listing) { onList(false); return; }
    if (count === 0) { setTipOpen((v) => !v); return; }
    const only = count === 1 ? data?.data?.[0] : null;
    if (only) { navigate(`/folders/${only._id}`); return; }
    onList(true);
  };

  return (
    <span className={`tip ${tipOpen ? 'open' : ''}`}>
      <button
        type="button"
        className={`new-pill ${count > 0 ? 'on' : ''}`}
        aria-disabled={count === 0 && !listing}
        aria-pressed={listing}
        aria-describedby="new-from-drive-tip"
        onClick={onClick}
        onBlur={() => setTipOpen(false)}
      >
        To review
        {count > 0 && <span className="new-pill-count">{count}</span>}
        {listing && <X size={12} aria-hidden />}
      </button>
      <span className="tip-bubble" role="tooltip" id="new-from-drive-tip">{tip}</span>
    </span>
  );
}

export function FolderList() {
  const [q, setQ] = useState('');
  const [folderSort, setFolderSort] = useFolderSort();
  const [fileSort, setFileSort] = useFileSort();
  const [creating, setCreating] = useState(false);
  const [openAsset, setOpenAsset] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const debounced = useDebounced(q);
  const navigate = useNavigate();
  const can = useSession((s) => s.can);

  // Folders put straight into Drive and not reviewed yet, wherever they sit —
  // so this one lists every level, not just the top.
  const pendingOnly = params.get('review') === 'pending';
  const setPending = (on: boolean) => {
    const next = new URLSearchParams(params);
    if (on) next.set('review', 'pending');
    else next.delete('review');
    setParams(next, { replace: true });
  };

  // Unfiltered, this page is the top of the library as Drive shows it: the
  // folders there, and the files beside them. Filtering searches every level.
  const browsing = !pendingOnly && !debounced;
  const root = useQuery({
    queryKey: ['folders', 'root'],
    queryFn: () => api<LibraryRoot>('/folders/root'),
    enabled: browsing,
  });
  const filtered = useQuery({
    queryKey: ['folders', debounced, pendingOnly],
    queryFn: () => api<{ data: Folder[] }>(
      pendingOnly
        ? `/folders?review=pending${debounced ? `&q=${encodeURIComponent(debounced)}` : ''}`
        : `/folders?q=${encodeURIComponent(debounced)}`,
    ),
    enabled: !browsing,
  });
  const isLoading = browsing ? root.isLoading : filtered.isLoading;
  const rawFolders = browsing ? root.data?.subfolders : filtered.data?.data;

  const folders = useMemo(() => arrangeFolders(rawFolders ?? [], folderSort), [rawFolders, folderSort]);
  const files = useMemo(() => (browsing ? arrangeFiles(root.data?.assets ?? [], fileSort) : []), [browsing, root.data, fileSort]);

  const paged = usePaged(folders, { initialSize: 24, resetKey: `${folderSort}|${debounced}|${pendingOnly}` });
  const pagedFiles = usePaged(files, { initialSize: 24, resetKey: fileSort });
  const nothing = !isLoading && folders.length === 0 && files.length === 0;

  return (
    <div className="page stack-4">
      <div className="spread page-head" style={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
        <div className="row tip-host" style={{ gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <h1 className="t-h1">Folders</h1>
          <InfoTip label="About folders">
            <p>Every folder here is a real Google Drive folder, laid out as Drive has it: the top level first, then whatever is inside.</p>
            <p>Make or rearrange folders in Drive and the library follows within a couple of minutes. A folder&rsquo;s size and file count include everything in its subfolders.</p>
          </InfoTip>
          <NewFromDriveButton listing={pendingOnly} onList={setPending} />
        </div>
        {can('asset:upload') && (
          <button className="btn btn-primary" onClick={() => setCreating(true)}>
            <FolderPlus size={15} /> New folder
          </button>
        )}
      </div>

      <div className="toolbar">
        <div className="searchbar" style={{ maxWidth: 400, flex: '1 1 260px' }}>
          <Search size={17} color="var(--ink-3)" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by name, description, remarks or tag" aria-label="Filter folders" />
        </div>
        {!isLoading && (
          <span className="t-small">
            {pluralise(folders.length, 'folder')}
            {browsing && files.length > 0 ? ` and ${pluralise(files.length, 'file')} at the top level` : ''}
          </span>
        )}
      </div>

      {pendingOnly && (
        <div className="note">
          <Inbox size={15} />
          <div className="grow">
            <b>Only folders waiting for review</b>{' '}
            <InfoTip label="About this list" className="sm" size={12}>
              <p>Folders added or changed in Google Drive that nobody has reviewed yet, at every level. Open one to tag it — and its files, in one go.</p>
            </InfoTip>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={() => setPending(false)}>Show every folder</button>
        </div>
      )}

      {isLoading ? (
        <RowSkeletons n={4} />
      ) : nothing ? (
        <EmptyState
          icon={<FolderIcon size={26} />}
          title={q ? 'No folder matches that' : pendingOnly ? 'Nothing new from Drive' : 'No folders yet'}
          body={
            q
              ? 'Folders can be searched by name, description, remarks or tag. Try a shorter term.'
              : pendingOnly
                ? 'Every folder added or changed in Google Drive has been reviewed.'
                : 'Folders come from Google Drive. Make one there — or here — and whatever is put in it in Drive shows up inside it within a couple of minutes.'
          }
          action={can('asset:upload') ? <button className="btn btn-primary" onClick={() => setCreating(true)}>Create a folder</button> : undefined}
        />
      ) : (
        <>
          {folders.length > 0 && (
            <section className="stack-3">
              <SectionHead title={browsing ? 'Folders' : 'Matching folders'} count={folders.length}>
                <ArrangeSelect kind="folders" value={folderSort} onChange={setFolderSort} />
              </SectionHead>
              <div className="panel rows">
                {paged.rows.map((f) => (
                  <FolderRow key={f._id} folder={f} onOpen={() => navigate(`/folders/${f._id}`)} />
                ))}
              </div>
              <Pagination {...paged.bind} noun="folder" sizes={LIST_PAGE_SIZES} />
            </section>
          )}
          {files.length > 0 && (
            <section className="stack-3">
              <SectionHead title="Files at the top level" count={files.length}>
                <ArrangeSelect kind="files" value={fileSort} onChange={setFileSort} />
              </SectionHead>
              <AssetList assets={pagedFiles.rows} selectedId={openAsset} onOpen={(a) => setOpenAsset(a.assetId)} />
              <Pagination {...pagedFiles.bind} noun="file" sizes={LIST_PAGE_SIZES} />
            </section>
          )}
        </>
      )}

      {openAsset && <AssetDrawer assetId={openAsset} onClose={() => setOpenAsset(null)} />}
      {creating && <NewFolderDialog onClose={() => setCreating(false)} onCreated={(f) => navigate(`/folders/${f._id}`)} />}
    </div>
  );
}

/** What GET /folders/:id/search answers. */
interface FolderSearchResult {
  q: string;
  folderId: string;
  inside: {
    total: number;
    data: (Asset & { location?: string[] })[];
    folders: { _id: string; name: string; path: string[]; tags: string[] }[];
  };
  elsewhere: {
    total: number;
    folderCount?: number;
    folders: {
      folderId: string | null;
      name: string;
      path: string[];
      count: number;
      nameMatch: boolean;
      matches: { assetId: string; displayName: string; family: Family }[];
    }[];
  };
}

/**
 * A search inside one folder. What it holds — in it or in any folder below —
 * comes first, as files. Then where else in the library the same words turn
 * up, folder by folder: a click goes to that folder with the search still on.
 */
function FolderSearchResults({
  folderId, folderName, q, openAsset, onOpenAsset,
}: {
  folderId: string;
  folderName: string;
  q: string;
  openAsset: string | null;
  onOpenAsset: (assetId: string) => void;
}) {
  const navigate = useNavigate();
  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['folder-search', folderId, q],
    queryFn: () => api<FolderSearchResult>(`/folders/${folderId}/search?q=${encodeURIComponent(q)}&limit=200`),
    placeholderData: (prev) => (prev?.folderId === folderId ? prev : undefined),
  });

  if (isLoading || !data) return <RowSkeletons n={3} />;

  const goTo = (target: string | null, assetId?: string) => {
    if (!target) {
      // The top of the library is not a folder page: search there instead.
      if (assetId) { onOpenAsset(assetId); return; }
      navigate(`/?q=${encodeURIComponent(q)}&folderId=none`);
      return;
    }
    navigate(`/folders/${target}?q=${encodeURIComponent(q)}${assetId ? `&open=${encodeURIComponent(assetId)}` : ''}`);
  };

  const { inside, elsewhere } = data;
  const nothing = inside.total === 0 && inside.folders.length === 0 && elsewhere.folders.length === 0;

  return (
    <div className="stack-5" aria-busy={isFetching}>
      {nothing && (
        <EmptyState
          icon={<Search size={26} />}
          title={`Nothing matches “${q}”`}
          body="Not in this folder, and not anywhere else in the library either. Try a shorter word, a tag, a song or an artist."
        />
      )}

      {!nothing && (
        <section className="stack-3">
          <SectionHead title={`In ${folderName}`} count={inside.total + inside.folders.length} />
          {inside.folders.length > 0 && (
            <div className="panel rows">
              {inside.folders.map((f) => (
                <div
                  key={f._id}
                  className="row-item"
                  role="button"
                  tabIndex={0}
                  onClick={() => navigate(`/folders/${f._id}`)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(`/folders/${f._id}`); } }}
                >
                  <span className="row-icon info"><FolderIcon size={20} /></span>
                  <span className="row-main">
                    <span className="row-title">{f.name}</span>
                    <span className="row-sub">{f.path.length ? `in ${f.path.join(' › ')}` : `directly in ${folderName}`}</span>
                  </span>
                </div>
              ))}
            </div>
          )}
          {inside.total > 0 ? (
            <>
              <AssetList assets={inside.data} selectedId={openAsset} onOpen={(a) => onOpenAsset(a.assetId)} />
              {inside.total > inside.data.length && (
                <div className="t-small">
                  Showing the best {inside.data.length} of {inside.total}.{' '}
                  <Link to={`/?q=${encodeURIComponent(q)}`}>See them all in search</Link>
                </div>
              )}
            </>
          ) : inside.folders.length === 0 && (
            <div className="note neutral">
              <Search size={15} />
              <div>Nothing in this folder matches “{q}”{elsewhere.folders.length ? ' — but it turned up elsewhere, below.' : '.'}</div>
            </div>
          )}
        </section>
      )}

      {elsewhere.folders.length > 0 && (
        <section className="stack-3">
          <SectionHead title="In other folders" count={elsewhere.total} />
          <div className="panel rows">
            {elsewhere.folders.map((g) => (
              <div
                key={g.folderId ?? 'root'}
                className="row-item elsewhere-row"
                role="button"
                tabIndex={0}
                onClick={() => goTo(g.folderId)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goTo(g.folderId); }
                }}
                title={g.folderId ? `Open ${g.name} with this search` : 'Search the top of the library'}
              >
                <span className="row-icon info"><FolderIcon size={20} /></span>
                <span className="row-main">
                  <span className="name-line">
                    <span className="row-title">{g.name}</span>
                    {g.nameMatch && <span className="tag">Folder name matches</span>}
                  </span>
                  <span className="elsewhere-path">
                    {g.folderId ? (g.path.length > 1 ? g.path.slice(0, -1).join(' › ') : 'Top level') : 'Files not in any folder'}
                  </span>
                  {g.matches.length > 0 && (
                    <span className="elsewhere-matches">
                      {g.matches.map((m) => (
                        <button
                          key={m.assetId}
                          type="button"
                          className="elsewhere-match"
                          title={`Open ${m.displayName} in its folder`}
                          onClick={(e) => { e.stopPropagation(); goTo(g.folderId, m.assetId); }}
                        >
                          {m.displayName}
                        </button>
                      ))}
                      {g.count > g.matches.length && <span className="t-small">+{g.count - g.matches.length} more</span>}
                    </span>
                  )}
                </span>
                <span className="row-meta">
                  <span>{g.count > 0 ? pluralise(g.count, 'match', 'matches') : 'folder'}</span>
                  <b>Go <ArrowRight size={12} style={{ verticalAlign: -1 }} /></b>
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

type FolderTab = 'all' | 'folders' | Family;

export function FolderDetail() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const [openAsset, setOpenAsset] = useState<string | null>(params.get('open'));
  const [tab, setTab] = useState<FolderTab>('all');
  // Search inside this folder. Kept in the address, so a match found from
  // another folder lands here with the same search on.
  const [term, setTerm] = useState(params.get('q') ?? '');
  const searched = useDebounced(term.trim(), 250);
  useEffect(() => {
    setTerm(params.get('q') ?? '');
    const open = params.get('open');
    if (open) setOpenAsset(open);
  }, [id]);
  useEffect(() => {
    const next = new URLSearchParams(params);
    if (searched) next.set('q', searched); else next.delete('q');
    next.delete('open');
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [searched]);
  const [folderSort, setFolderSort] = useFolderSort();
  const [fileSort, setFileSort] = useFileSort();
  const navigate = useNavigate();
  const can = useSession((s) => s.can);

  const { data, isLoading } = useQuery({
    queryKey: ['folder', id],
    queryFn: () => api<Folder>(`/folders/${id}`),
  });

  const { actions, share, dialogs, openNewChild, openEdit } = useFolderActions(data ?? null, {
    onDeleted: () => navigate('/folders'),
  });
  const qc = useQueryClient();
  const toast = useToast();

  const review = useMutation({
    mutationFn: (files: boolean) =>
      api<{ folderReviewed: boolean; filesReviewed: number }>(`/folders/${id}/review`, { method: 'POST', body: { files } }),
    onSuccess: (r) => {
      qc.invalidateQueries();
      const parts = [
        ...(r.folderReviewed ? ['the folder'] : []),
        ...(r.filesReviewed ? [pluralise(r.filesReviewed, 'file')] : []),
      ];
      toast({
        kind: 'ok',
        title: 'Marked as reviewed',
        body: parts.length ? `The New badge is off ${parts.join(' and ')}. Nothing else changed.` : 'Nothing here was still waiting.',
      });
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not mark them reviewed', body: e.message }),
  });

  const visibleAssets = useMemo(() => {
    if (!data || tab === 'folders') return [];
    const rows = tab !== 'all'
      ? data.assetsByFamily?.[tab] ?? []
      : data.assets?.length ? data.assets : FAMILY_ORDER.flatMap((f) => data.assetsByFamily?.[f] ?? []);
    return arrangeFiles(rows, fileSort);
  }, [data, tab, fileSort]);

  const subfolderRows = useMemo(() => arrangeFolders(data?.subfolders ?? [], folderSort), [data, folderSort]);

  // One page position per tab, reset on every switch: page four of the images
  // tab means nothing once you are looking at documents.
  const pagedAssets = usePaged(visibleAssets, { initialSize: 24, resetKey: `${id}|${tab}|${fileSort}` });
  const pagedSubfolders = usePaged(subfolderRows, { initialSize: 24, resetKey: `${id}|${folderSort}` });

  if (isLoading || !data) {
    return <div className="page stack-3"><Skeleton h={32} w="34%" /><Skeleton h={96} /><RowSkeletons n={4} /></div>;
  }

  const subfolders = data.subfolders ?? [];
  const newFiles = (data.assets ?? []).filter((a) => a.awaitingReview).length;

  // All is the folder as Drive shows it: its folders first, then its files.
  const tabs: { id: FolderTab; label: string; count: number }[] = [
    ...(data.assetCount > 0 ? [{ id: 'all' as FolderTab, label: 'All', count: data.assetCount + subfolders.length }] : []),
    ...(subfolders.length > 0 ? [{ id: 'folders' as FolderTab, label: 'Folders', count: subfolders.length }] : []),
    ...FAMILY_ORDER
      .filter((f) => data.assetsByFamily?.[f]?.length)
      .map((f) => ({ id: f as FolderTab, label: FAMILY_LABEL[f], count: data.assetsByFamily![f].length })),
  ];

  const active = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id;

  return (
    <div className="page stack-5">
      <div>
        <Link className="btn btn-ghost btn-sm" to="/folders" style={{ marginBottom: 12, paddingLeft: 0 }}>
          <ArrowLeft size={14} /> All folders
        </Link>

        <div className="spread" style={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: 14 }}>
          <div style={{ minWidth: 0 }}>
            <div className="row-tight" style={{ marginBottom: 7 }}>
              <FolderIcon size={15} color="var(--info)" />
              <span className="eyebrow">Folder</span>
              {data.awaitingReview && <ReviewBadge reason={data.reviewReason} changes={data.driveChanges} long />}
              {data.songTitle && (
                <span className="t-small">· <Link to={`/songs/${data.songId}`}>{data.songTitle}</Link></span>
              )}
            </div>
            <div className="title-row">
              <h1 className="t-h1">{data.name}</h1>
              <InfoTip label="About this folder">
                {ownDescription(data.description) && <p>{data.description}</p>}
                <p>
                  <b>A real Google Drive folder.</b> Every file listed here sits inside it in Drive as well.
                  Add files to it in Drive and they show up here within a couple of minutes; move, rename or
                  delete them there and the library follows.
                </p>
                <p>Moving files from here re-parents them in Drive — no bytes are copied.</p>
                <p>Created {date(data.createdAt)} by {data.createdByName}.</p>
              </InfoTip>
            </div>

            {data.breadcrumb && data.breadcrumb.length > 1 && (
              <div className="t-small" style={{ marginTop: 6 }}>
                {data.breadcrumb.map((crumb, i) => (
                  <span key={crumb._id}>
                    {i > 0 && ' / '}
                    {i === data.breadcrumb!.length - 1
                      ? crumb.name
                      : <Link to={`/folders/${crumb._id}`}>{crumb.name}</Link>}
                  </span>
                ))}
              </div>
            )}

            <div className="wrap-gap" style={{ marginTop: 11 }}>
              <span className="pill"><b>Files</b> · {data.assetCount}</span>
              {data.subfolderCount > 0 && <span className="pill"><b>Subfolders</b> · {data.subfolderCount}</span>}
              <span className="pill"><b>Size</b> · {bytes(data.totalBytes)}</span>
              <span className="pill"><b>Updated</b> · {relative(data.updatedAt)}</span>
            </div>

            {data.remarks?.trim() && (
              <div className="folder-remarks">
                <span className="eyebrow">Remarks</span>
                <p className="t-body remarks-text">{data.remarks}</p>
              </div>
            )}

            {(data.type || data.contentStage || data.shootDate || data.language) && (
              <div className="wrap-gap folder-gives" style={{ marginTop: 10, alignItems: 'center' }}>
                <span className="eyebrow">Files here start as</span>
                {data.type && <span className="pill">{data.type}</span>}
                {data.contentStage && <StageChip stage={data.contentStage} />}
                {data.shootDate && <span className="pill"><b>Shot</b> · {day(data.shootDate)}</span>}
                {data.language && <span className="pill">{data.language}</span>}
              </div>
            )}

            {data.tags.length > 0 && (
              <div className="wrap-gap" style={{ marginTop: 10 }}>
                {data.tags.map((t) => (
                  <Link key={t} to={`/?tags=${encodeURIComponent(t)}`} style={{ textDecoration: 'none' }}>
                    <TagChip name={t} />
                  </Link>
                ))}
              </div>
            )}
          </div>

          <div className="row-tight" style={{ flexWrap: 'wrap' }}>
            {data.driveWebViewLink && (
              <a
                className="btn btn-spark"
                href={data.driveWebViewLink}
                target="_blank"
                rel="noreferrer"
                title="Files are added in Google Drive. Whatever you put in this folder there shows up here within a couple of minutes."
              >
                <ExternalLink size={14} /> Add files in Drive
              </a>
            )}
            {can('asset:upload') && !data.goneFromDrive && (
              <button className="btn btn-secondary" onClick={openNewChild}>
                <FolderPlus size={15} /> New folder inside
              </button>
            )}
            <ShareButton action={share} name={data.name} labelled />
            <RowMenu actions={actions} label={`Actions for ${data.name}`} />
          </div>
        </div>
      </div>

      {data.goneFromDrive && (
        <div className="note danger">
          <AlertTriangle size={15} />
          <div>
            <b>
              {data.driveState === 'TRASHED'
                ? 'This folder is in the Google Drive bin.'
                : data.driveState === 'OUTSIDE'
                  ? 'This folder was moved out of the library in Google Drive.'
                  : 'This folder was deleted from Google Drive.'}
            </b>{' '}
            <InfoTip label="What happens now" className="sm" size={12}>
              <p>
                It is off the folder lists, and its tags are kept.{' '}
                {data.driveState === 'MISSING'
                  ? 'If it is restored in Drive it comes back here by itself.'
                  : data.driveState === 'TRASHED'
                    ? 'Restore it from the bin in Drive and it comes back here by itself, with everything in it.'
                    : 'Move it back into the library in Drive and it comes back here by itself, with everything in it.'}
              </p>
            </InfoTip>
          </div>
        </div>
      )}

      {(data.awaitingReview || newFiles > 0) && (
        <div className="note">
          <Inbox size={15} />
          <div className="grow">
            <b>
              {data.awaitingReview
                ? data.reviewReason === 'CHANGED'
                  ? `Changed in Google Drive: ${describeChanges(data.driveChanges).replace(/^./, (c) => c.toLowerCase())}.`
                  : 'New — this folder was added in Google Drive.'
                : `${pluralise(newFiles, 'file in here was', 'files in here were')} added or changed in Google Drive.`}
            </b>{' '}
            <InfoTip label="What to do" className="sm" size={12}>
              <p>
                {data.awaitingReview && newFiles > 0 && `So ${newFiles === 1 ? 'was 1 file' : `were ${newFiles} files`} inside it. `}
                {data.awaitingReview && !newFiles
                  ? data.reviewReason === 'CHANGED'
                    ? 'Check its tags still fit, or mark it reviewed if they do.'
                    : 'Nobody has reviewed it yet and it has no real tags. Tag it, or mark it reviewed if it is right as it is.'
                  : 'Nobody has reviewed them since — check their type and tags. Open anything marked New or Changed to tag it, or mark them reviewed if they are right as they are.'}
              </p>
            </InfoTip>
            {can('asset:edit') && (
              <div className="row-tight" style={{ marginTop: 10, flexWrap: 'wrap' }}>
                {data.awaitingReview && (
                  <button className="btn btn-primary btn-sm" onClick={() => openEdit(newFiles > 0 ? 'files' : 'default')}>
                    <Pencil size={13} /> {newFiles > 0 ? 'Tag this folder and its files' : data.reviewReason === 'CHANGED' ? 'Check its tags' : 'Tag this folder'}
                  </button>
                )}
                <button
                  className="btn btn-secondary btn-sm"
                  disabled={review.isPending}
                  onClick={() => review.mutate(newFiles > 0)}
                >
                  {review.isPending && <Loader2 size={13} />}
                  {data.awaitingReview && newFiles > 0
                    ? `Mark the folder and its ${pluralise(newFiles, 'file')} reviewed`
                    : newFiles > 0 ? `Mark ${newFiles === 1 ? 'the file' : `all ${newFiles}`} reviewed` : 'Mark reviewed'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {data.needsAttention > 0 && (
        <div className="note danger">
          <AlertTriangle size={15} />
          <div>
            <b>{pluralise(data.needsAttention, 'file in here needs', 'files in here need')} attention.</b>{' '}
            <InfoTip label="Why" className="sm" size={12}>
              <p>Their stored file does not match the catalogue record. Storage health has the details.</p>
            </InfoTip>
          </div>
        </div>
      )}

      <div className="folder-search">
        <div className="searchbar">
          <Search size={17} color="var(--ink-3)" />
          <input
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape' && term) { e.preventDefault(); setTerm(''); } }}
            placeholder={`Search in ${data.name}…`}
            aria-label={`Search in ${data.name}`}
          />
          {term && (
            <button type="button" className="btn btn-ghost btn-icon" onClick={() => setTerm('')} aria-label="Clear the search">
              <X size={14} />
            </button>
          )}
        </div>
        <InfoTip label="About searching a folder" className="sm" size={12}>
          <p>Finds files in this folder and every folder inside it — by name, tag, song, artist, remarks or type. &ldquo;and&rdquo;, &ldquo;or&rdquo; and &ldquo;quotes&rdquo; work as in the main search.</p>
          <p>Matches in other folders are listed under it: click one to go there with the same search.</p>
        </InfoTip>
      </div>

      {searched ? (
        <FolderSearchResults
          folderId={data._id}
          folderName={data.name}
          q={searched}
          openAsset={openAsset}
          onOpenAsset={setOpenAsset}
        />
      ) : tabs.length === 0 ? (
        <EmptyState
          icon={<FolderIcon size={26} />}
          title="This folder is empty"
          body="Put files in it in Google Drive."
          action={data.driveWebViewLink
            ? <a className="btn btn-spark" href={data.driveWebViewLink} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open it in Google Drive</a>
            : undefined}
        />
      ) : (
        <section className="stack-3">
          <div className="tabs" style={{ overflowX: 'auto' }}>
            {tabs.map((t) => (
              <button
                key={t.id}
                className={`tab ${active === t.id ? 'on' : ''}`}
                onClick={() => setTab(t.id)}
              >
                {t.label}
                <span className="badge-count" style={{ marginLeft: 7 }}>{t.count}</span>
              </button>
            ))}
          </div>

          {(active === 'folders' || active === 'all') && subfolderRows.length > 0 && (
            <div className="stack-3">
              <SectionHead title="Folders" count={subfolderRows.length}>
                <ArrangeSelect kind="folders" value={folderSort} onChange={setFolderSort} />
              </SectionHead>
              <div className="panel rows">
                {pagedSubfolders.rows.map((sub) => (
                  <FolderRow key={sub._id} folder={sub} onOpen={() => navigate(`/folders/${sub._id}`)} />
                ))}
              </div>
              <Pagination {...pagedSubfolders.bind} noun="folder" sizes={LIST_PAGE_SIZES} />
            </div>
          )}
          {active !== 'folders' && (
            <div className="stack-3">
              <SectionHead title={active === 'all' ? 'Files' : FAMILY_LABEL[active as Family] ?? 'Files'} count={visibleAssets.length}>
                <ArrangeSelect kind="files" value={fileSort} onChange={setFileSort} />
              </SectionHead>
              <AssetList assets={pagedAssets.rows} selectedId={openAsset} onOpen={(a) => setOpenAsset(a.assetId)} />
              <Pagination {...pagedAssets.bind} noun="file" sizes={LIST_PAGE_SIZES} />
            </div>
          )}
        </section>
      )}
      {openAsset && <AssetDrawer assetId={openAsset} onClose={() => setOpenAsset(null)} />}
      {dialogs}
    </div>
  );
}

/**
 * A folder's details: the ones a file has — content type, content stage, shoot
 * date, language, song, tags — plus its own name, description and remarks.
 *
 * The folder's details are where its files start. They go to the files in it
 * (or below it, or none, as chosen here) and to every file put in it later. A
 * file changed by hand keeps what it has, unless "replace" is ticked.
 */
function EditFolderDialog({
  folder, onClose, defaultScope,
}: { folder: Folder; onClose: () => void; defaultScope?: TagScope }) {
  const [name, setName] = useState(folder.name);
  const [description, setDescription] = useState(folder.description);
  const [remarks, setRemarks] = useState(folder.remarks ?? '');
  const [tags, setTags] = useState<string[]>(folder.tags);
  const was = useMemo(() => detailsOf(folder), [folder]);
  const [details, setDetails] = useState<FolderDetails>(was);

  const direct = folder.assetCount ?? 0;
  const deep = Math.max(direct, folder.totalAssetCount ?? direct);
  const reachesDeeper = folder.subfolderCount > 0;
  const scopes: { value: TagScope; label: string; hint: string; icon: typeof FolderIcon }[] = [
    { value: 'folder', label: 'Only this folder', hint: 'Files already in it stay exactly as they are. Files put in it later still get these.', icon: FolderIcon },
    ...(direct > 0 || reachesDeeper ? [{
      value: 'files' as TagScope,
      label: direct > 0 ? `This folder and the ${pluralise(direct, 'file')} in it` : 'This folder and the files put straight in it',
      hint: 'Every file gets the folder’s tags and details. A tag or detail you take off the folder comes off them too; what a file has of its own stays.',
      icon: Files,
    }] : []),
    ...(reachesDeeper ? [{
      value: 'tree' as TagScope,
      label: deep > direct
        ? direct > 0
          ? `…and every file in its subfolders — ${deep} in all`
          : `This folder and the ${pluralise(deep, 'file')} in its subfolders`
        : '…and every file put in its subfolders',
      hint: 'The same, reaching down through every folder inside this one, now and later. A subfolder with details of its own keeps those.',
      icon: FolderTree,
    }] : []),
  ];
  const [scope, setScope] = useState<TagScope>(() => {
    const first = defaultScope
      ?? (folder.detailsReach === 'tree' || (direct === 0 && deep > 0) ? 'tree' : 'files');
    return scopes.some((o) => o.value === first) ? first : 'folder';
  });
  // Asked for by name — a choice pressed here, or the button that opened this —
  // everything goes to the files again. Otherwise only what was changed does,
  // so fixing a typo in the name never touches a file.
  const [sendAll, setSendAll] = useState(Boolean(defaultScope) && defaultScope !== 'folder');
  const [replace, setReplace] = useState(false);

  const reach = scope === 'tree' ? deep : direct;
  const dropped = folder.tags.filter((t) => !tags.some((x) => isSameTag(x, t)));
  const tagsChanged = dropped.length > 0 || tags.some((t) => !folder.tags.some((x) => isSameTag(x, t)));
  const changedKeys = DETAIL_KEYS.filter((k) => details[k].trim() !== was[k]);
  const sentKeys = DETAIL_KEYS.filter((k) => changedKeys.includes(k) || (sendAll && scope !== 'folder' && details[k]));
  const sendsTags = tagsChanged || (sendAll && scope !== 'folder');
  const sent = Object.fromEntries(sentKeys.map((k) => [k, details[k].trim()])) as Partial<FolderDetails>;
  const handsDown = scope !== 'folder' && (sendsTags || sentKeys.length > 0);

  // How many of those files have a stage, a type… of their own, before saving.
  const question = useDebounced(JSON.stringify({ ...sent, tagScope: scope }), 250);
  const asks = scope !== 'folder' && reach > 0 && sentKeys.length > 0;
  const { data: effect } = useQuery({
    queryKey: ['folder-details-preview', folder._id, question],
    queryFn: () => api<{ files: number; changes: number; changesReplacing: number; own: number; ownFields: (keyof FolderDetails)[] }>(
      `/folders/${folder._id}/details/preview`, { method: 'POST', body: JSON.parse(question) },
    ),
    enabled: asks,
    placeholderData: (prev) => prev,
  });
  const own = asks ? effect?.own ?? 0 : 0;
  const ownNames = (effect?.ownFields ?? []).map((f) => DETAIL_LABEL[f]);

  const reached = replace && own > 0 ? effect?.changesReplacing : effect?.changes;
  const gets = sentKeys.filter((k) => details[k].trim() && k !== 'songId').map((k) => details[k].trim());
  const loses = [
    ...(sendsTags ? dropped.map((t) => `“${t}”`) : []),
    ...changedKeys.filter((k) => !details[k].trim() && was[k]).map((k) => `the ${DETAIL_LABEL[k]} it had from this folder`),
  ];
  const givesTags = sendsTags ? tags : [];

  const qc = useQueryClient();
  const toast = useToast();
  const save = useMutation({
    mutationFn: () => api<Folder & { filesTagged: number; filesDetailed: number; filesKept: number }>(`/folders/${folder._id}`, {
      method: 'PATCH',
      body: {
        name, description, remarks: remarks.trim(),
        ...(sendsTags ? { tags } : {}),
        ...sent,
        ...(handsDown ? { tagScope: scope, replaceDetails: replace && own > 0 } : {}),
      },
    }),
    onSuccess: (r) => {
      qc.invalidateQueries();
      const did = [
        ...(r.filesDetailed ? [`${pluralise(r.filesDetailed, 'file')} got its details`] : []),
        ...(r.filesTagged ? [`${pluralise(r.filesTagged, 'file')} got its tags`] : []),
        ...(r.filesKept ? [`${pluralise(r.filesKept, 'file')} kept what ${r.filesKept === 1 ? 'it has' : 'they have'} of ${r.filesKept === 1 ? 'its' : 'their'} own`] : []),
      ];
      toast({
        kind: 'ok',
        title: 'Folder updated',
        body: !handsDown
          ? sendsTags || sentKeys.length
            ? 'Files put in this folder from now on start with its details and tags.'
            : 'Saved here and in Google Drive. No file was changed.'
          : did.length
            ? `${did.join(', ')}.`
            : reach > 0 ? 'Its files already had all of this.' : 'Files put in it start with these.',
      });
      onClose();
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not save', body: e.message }),
  });
  return (
    <Modal
      title="Edit folder"
      subtitle={folder.name}
      info={(
        <>
          <p>Content type, content stage, shoot date, language, song and tags are what the files in this folder start from: the ones here now, the ones moved in, and the ones that arrive in Google Drive.</p>
          <p>Any of them can be changed on one file with ⋮ → Edit file. That file then keeps its own.</p>
        </>
      )}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={!name.trim() || save.isPending} onClick={() => save.mutate()}>
            Save changes
          </button>
        </>
      }
    >
      <div className="stack-4">
        <div className="field">
          <div className="label-row">
            <label className="label">Folder name</label>
            <InfoTip label="About renaming" className="sm" size={12}>
              <p>Renames the Google Drive folder too. Every file inside keeps its own name and its own Drive file id, so nothing breaks.</p>
            </InfoTip>
          </div>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </div>

        <FolderDetailsFields
          value={details}
          onChange={(patch) => setDetails((d) => ({ ...d, ...patch }))}
          tags={tags}
          onTags={setTags}
          songTitle={folder.songTitle}
        />

        <FolderRemarksField value={remarks} onChange={setRemarks} />
        <div className="field">
          <label className="label">Description</label>
          <textarea className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <TagPicker value={tags} onChange={setTags} label="Folder tags" />

        {scopes.length > 1 ? (
          <div className="field">
            <label className="label" id="tag-scope-label">Where do these details and tags go?</label>
            <div className="stack-2" role="radiogroup" aria-labelledby="tag-scope-label">
              {scopes.map(({ value, label, hint, icon: Icon }) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={scope === value}
                  className={`choice ${scope === value ? 'on' : ''}`}
                  onClick={() => { setScope(value); setSendAll(value !== 'folder'); }}
                >
                  <span className="choice-mark"><Icon size={15} /></span>
                  <span>
                    <span className="label">{label}</span>
                    <span className="hint">{hint}</span>
                  </span>
                </button>
              ))}
            </div>
            {scope !== 'folder' && reach > 0 && (
              <div className={`bulk-verdict ${handsDown ? 'set' : ''}`} aria-live="polite">
                <TagIcon size={14} aria-hidden />
                <span>
                  {!handsDown ? (
                    <>Nothing changes on the files until you change a detail or a tag above, or press a choice here to send them all again.</>
                  ) : (
                    <>
                      {gets.length > 0 && (
                        <>
                          <span className="wrap-gap" style={{ display: 'inline-flex', verticalAlign: 'middle', gap: 6 }}>
                            {gets.map((v) => <span key={v} className="pill">{v}</span>)}
                          </span>{' '}
                          {reached == null ? 'goes to the files it suits.' : `changes ${reached.toLocaleString()} of the ${pluralise(reach, 'file')}.`}{' '}
                        </>
                      )}
                      {givesTags.length > 0 && (
                        <>
                          Each of the {pluralise(reach, 'file')} gets{' '}
                          <span className="wrap-gap" style={{ display: 'inline-flex', verticalAlign: 'middle', gap: 6 }}>
                            {givesTags.map((t) => <TagChip key={t} name={t} />)}
                          </span>.{' '}
                        </>
                      )}
                      {loses.length > 0 && <>Each of the {pluralise(reach, 'file')} loses {loses.join(', ')}.</>}
                      {gets.length + givesTags.length + loses.length === 0 && <>The folder has nothing to hand on.</>}
                    </>
                  )}
                </span>
              </div>
            )}
            {own > 0 && (
              <label className="row-tight t-small" style={{ marginTop: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
                <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} style={{ marginTop: 3 }} />
                <span>
                  <b>Replace {pluralise(own, 'file')}’{own === 1 ? 's' : ''} own {ownNames.join(', ')} too.</b>{' '}
                  <span className="hint">
                    {own === 1 ? 'It has one' : 'They have one'} set already. Left as {own === 1 ? 'it is' : 'they are'} unless you tick this.
                  </span>
                </span>
              </label>
            )}
          </div>
        ) : (
          <div className="hint">There are no files in this folder yet. Files put in it start with these details and tags.</div>
        )}
      </div>
    </Modal>
  );
}
