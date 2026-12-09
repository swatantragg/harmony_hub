import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft, ArrowRight, ChevronDown, FileText, Film, Files, Folder as FolderIcon, Image as ImageIcon,
  Loader2, Music2, Search, Share2, Trash2, X,
} from 'lucide-react';
import { api, qs } from '../../lib/api';
import { Modal, Skeleton, useDebounced, useToast } from '../../components/ui';
import { bytes, pluralise } from '../../lib/format';
import type { SearchInventory, Share, ShareContents, SharedItem } from '../../lib/types';
import { searchScope, type AssetSearch } from '../search/searchControls';
import { SuggestingSearchBox } from '../search/SearchSuggest';
import { ShareDialog, type BundleDraft, type ShareForm } from './ShareDialog';

/** What the picker needs of a search. */
export type PickSearch = Pick<AssetSearch, 'q' | 'selected' | 'matchAll' | 'shotFrom' | 'shotTo' | 'pinned' | 'sort'>;

/** A file on a link, as the picker lists it. */
const pickRowOf = (f: SharedItem): PickRow => ({
  assetId: f.assetId, displayName: f.displayName, type: f.type, family: f.family,
  sizeBytes: f.sizeBytes, folderName: f.folderName, availability: f.availability,
});

/** The files a draft puts on a link, with the folder each comes under, as one comparable string. */
const draftKey = (d: Pick<BundleDraft, 'folders' | 'assetIds'>) => [
  ...d.folders.flatMap((f) => f.assetIds.map((id) => `${f.folderId}:${id}`)),
  ...d.assetIds.map((id) => `:${id}`),
].sort().join('|');

/** A file as the picker lists it. */
export interface PickRow {
  assetId: string;
  displayName: string;
  type: string | null;
  family: string | null;
  sizeBytes: number;
  folderName: string | null;
  availability: string;
  /** Inside a picked folder: the folder below it the file is in. */
  subfolder?: string | null;
}

interface FolderPick {
  folderId: string;
  name: string;
  path: string;
  /** null while its files load. */
  files: PickRow[] | null;
  /** Files of it taken out of the link. */
  excluded: string[];
}

export const FAMILIES = [
  { key: 'Audio', label: 'Audio', icon: Music2 },
  { key: 'Video', label: 'Video', icon: Film },
  { key: 'Image', label: 'Images', icon: ImageIcon },
  { key: 'Document', label: 'Documents', icon: FileText },
] as const;
export const familyIcon = (family: string | null) => FAMILIES.find((f) => f.key === family)?.icon ?? Files;
export const familyLabel = (family: string | null) => FAMILIES.find((f) => f.key === family)?.label ?? 'Other';
/** One file's kind, in the singular: Image, not Images. */
export const familyKind = (family: string | null) => (FAMILIES.some((f) => f.key === family) ? family as string : 'Other');

const GONE = ['TRASHED', 'MISSING'];
const LIST_FAMILIES = [...FAMILIES.map((f) => f.key), 'Other'] as string[];
/** The table a file goes in: its family, or Other. */
const familyOf = (family: string | null) => (family && LIST_FAMILIES.includes(family) ? family : 'Other');
const KIND_WORDS: Record<string, [string, string]> = {
  Audio: ['audio', 'audio'], Video: ['video', 'videos'], Image: ['image', 'images'], Document: ['document', 'documents'], Other: ['other', 'others'],
};

type Tab = 'all' | 'folders' | string;

/** A checkbox that can also say "some of these". */
function TriCheck({
  checked, mixed = false, onChange, label, disabled = false,
}: { checked: boolean; mixed?: boolean; onChange: () => void; label: string; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = mixed; }, [mixed]);
  return (
    <input
      ref={ref}
      type="checkbox"
      className="pick-check"
      checked={checked}
      disabled={disabled}
      aria-label={label}
      aria-checked={mixed ? 'mixed' : checked}
      onChange={onChange}
      onClick={(e) => e.stopPropagation()}
    />
  );
}

function KindIcon({ family, size = 14 }: { family: string | null; size?: number }) {
  const Icon = family === 'Folder' ? FolderIcon : familyIcon(family);
  return <span className="search-section-icon pick-icon" data-family={family ?? 'Other'} aria-hidden><Icon size={size} /></span>;
}

/**
 * Share from a search: pick folders and files from what it found — any mix of
 * audio, video, images and documents — and send one link to all of them.
 *
 * Picking a folder picks every file in it, at any depth. Below the list,
 * everything picked is laid out in full — a table of the folders, then one
 * table for each kind of file — where any file can be left out, put back, or
 * taken off altogether; the dialog scrolls to it. Then the usual link
 * options, and one link.
 *
 * With `editing`, the same for a link that has gone out: it opens on the link
 * options, with its files already picked here to change — any link's, a
 * folder's or a single file's too — and a search to find more.
 */
export function ShareSelection({
  search, editing, onClose,
}: { search?: PickSearch; editing?: Share; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [step, setStep] = useState<'pick' | 'options'>(editing ? 'options' : 'pick');
  const remember = useRef<ShareForm | null>(null);
  const [findText, setFindText] = useState(editing?.query ?? '');
  const findQ = useDebounced(findText, 300).trim();
  const [seeded, setSeeded] = useState(!editing);
  const [originalKey, setOriginalKey] = useState<string | null>(null);
  const [folders, setFolders] = useState<Record<string, FolderPick>>({});
  const [loose, setLoose] = useState<Record<string, { row: PickRow; on: boolean }>>({});
  const [tab, setTab] = useState<Tab>('all');
  const [filter, setFilter] = useState('');
  const pickedRef = useRef<HTMLElement>(null);

  const scope = useMemo(
    () => (editing || !search ? { q: findQ } : searchScope(search)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editing, findQ, search?.q, search?.selected, search?.matchAll, search?.shotFrom, search?.shotTo, JSON.stringify(search?.pinned)],
  );
  /** Changing a link, the list is whatever its own search finds — nothing until one is typed. */
  const listOn = !editing || findQ.length >= 2;

  const { data: found, isLoading: filesWaiting } = useQuery({
    queryKey: ['share-pick', scope, search?.sort],
    queryFn: () => api<{ total: number; truncated: boolean; data: PickRow[] }>(
      `/search/pick${qs({ ...scope, sort: search?.sort } as Record<string, unknown>)}`,
    ),
    enabled: listOn,
  });
  // The same request the content inventory makes, so it is usually cached.
  const { data: inventory, isLoading: foldersWaiting } = useQuery({
    queryKey: ['search-inventory', scope],
    queryFn: () => api<SearchInventory>(`/search/inventory${qs(scope as Record<string, unknown>)}`),
    enabled: listOn,
  });
  const filesLoading = listOn && filesWaiting;
  const foldersLoading = listOn && foldersWaiting;

  // ── Changing a link: what is on it now, picked ───────────────────────────
  useEffect(() => {
    if (!editing) return undefined;
    let gone = false;
    (async () => {
      try {
        const c = await qc.fetchQuery({
          queryKey: ['share-contents', editing._id],
          queryFn: () => api<ShareContents>(`/shares/${editing._id}/contents`),
        });
        // A file deleted from the library since cannot go back on.
        const onIt = c.files.filter((f) => !f.removed);
        const opened = await Promise.all(c.folders.map(async (f) => {
          try {
            const r = await qc.fetchQuery({
              queryKey: ['share-folder-files', f.folderId],
              queryFn: () => api<{ files: PickRow[] }>(`/shares/folders/${f.folderId}/files`),
              staleTime: 30_000,
            });
            return { f, files: r.files };
          } catch {
            return { f, files: null };
          }
        }));
        const nextFolders: Record<string, FolderPick> = {};
        const underFolder = new Set<string>();
        for (const { f, files: inFolder } of opened) {
          // A folder gone from the library: its files stay on, each on its own.
          if (!inFolder) continue;
          const mine = new Set(onIt.filter((x) => x.folderId === f.folderId).map((x) => x.assetId));
          if (mine.size === 0) continue;
          for (const x of inFolder) if (mine.has(x.assetId)) underFolder.add(x.assetId);
          nextFolders[f.folderId] = {
            folderId: f.folderId, name: f.name, path: f.path, files: inFolder,
            excluded: inFolder.filter((x) => !mine.has(x.assetId)).map((x) => x.assetId),
          };
        }
        const nextLoose: Record<string, { row: PickRow; on: boolean }> = {};
        for (const x of onIt) if (!underFolder.has(x.assetId)) nextLoose[x.assetId] = { row: pickRowOf(x), on: true };
        if (gone) return;
        setFolders(nextFolders);
        setLoose(nextLoose);
        setSeeded(true);
      } catch (e) {
        if (gone) return;
        toast({ kind: 'danger', title: 'Could not read the files on this link', body: e instanceof Error ? e.message : '' });
        onClose();
      }
    })();
    return () => { gone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing?._id]);

  // ── What is picked ────────────────────────────────────────────────────────
  /** Each file in a picked folder → the first picked folder it is in. */
  const covered = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of Object.values(folders)) for (const file of f.files ?? []) if (!map.has(file.assetId)) map.set(file.assetId, f.folderId);
    return map;
  }, [folders]);

  const included = (assetId: string) => {
    const via = covered.get(assetId);
    if (via) return !folders[via].excluded.includes(assetId);
    return Boolean(loose[assetId]?.on);
  };

  /** Every file going on the link, once, with the folder it goes under. */
  const chosen = useMemo(() => {
    const out: { row: PickRow; via: string | null }[] = [];
    const seen = new Set<string>();
    for (const f of Object.values(folders)) {
      for (const file of f.files ?? []) {
        if (seen.has(file.assetId) || covered.get(file.assetId) !== f.folderId) continue;
        seen.add(file.assetId);
        if (!f.excluded.includes(file.assetId)) out.push({ row: file, via: f.folderId });
      }
    }
    for (const { row, on } of Object.values(loose)) {
      if (on && !seen.has(row.assetId) && !covered.has(row.assetId)) {
        seen.add(row.assetId);
        out.push({ row, via: null });
      }
    }
    return out;
  }, [folders, loose, covered]);

  const pickedFolders = Object.values(folders);
  const stillLoading = pickedFolders.some((f) => f.files == null);
  const totalBytes = chosen.reduce((n, c) => n + (c.row.sizeBytes || 0), 0);
  const perFamily = (key: string) => chosen.filter((c) => familyOf(c.row.family) === key).length;

  // ── Changing it ───────────────────────────────────────────────────────────
  const toggleFolder = async (f: { _id: string; name: string; path: string }) => {
    if (folders[f._id]) {
      setFolders(({ [f._id]: _gone, ...rest }) => rest);
      return;
    }
    setFolders((prev) => ({ ...prev, [f._id]: { folderId: f._id, name: f.name, path: f.path, files: null, excluded: [] } }));
    try {
      const r = await qc.fetchQuery({
        queryKey: ['share-folder-files', f._id],
        queryFn: () => api<{ files: PickRow[] }>(`/shares/folders/${f._id}/files`),
        staleTime: 30_000,
      });
      setFolders((prev) => (prev[f._id] ? { ...prev, [f._id]: { ...prev[f._id], files: r.files } } : prev));
      if (r.files.length === 0) {
        toast({ kind: 'warn', title: `“${f.name}” has no files in Drive`, body: 'There is nothing in it to share.' });
      }
    } catch (e) {
      setFolders(({ [f._id]: _gone, ...rest }) => rest);
      toast({ kind: 'danger', title: `Could not open “${f.name}”`, body: e instanceof Error ? e.message : '' });
    }
  };

  const setExcluded = (folderId: string, ids: string[], out: boolean) => setFolders((prev) => {
    const f = prev[folderId];
    if (!f) return prev;
    const set = new Set(f.excluded);
    for (const id of ids) if (out) set.add(id); else set.delete(id);
    return { ...prev, [folderId]: { ...f, excluded: [...set] } };
  });

  /** Ticks or unticks a file wherever it is: in a picked folder, or on its own. */
  const setFile = (row: PickRow, on: boolean, { keepRow = false } = {}) => {
    const via = covered.get(row.assetId);
    if (via) { setExcluded(via, [row.assetId], !on); return; }
    setLoose((prev) => {
      if (on) return { ...prev, [row.assetId]: { row, on: true } };
      if (keepRow && prev[row.assetId]) return { ...prev, [row.assetId]: { ...prev[row.assetId], on: false } };
      const { [row.assetId]: _gone, ...rest } = prev;
      return rest;
    });
  };

  /** keepRows: a file on its own stays listed, unticked, instead of going. */
  const setMany = (rows: PickRow[], on: boolean, { keepRows = false } = {}) => {
    const byFolder = new Map<string, string[]>();
    const plain: PickRow[] = [];
    for (const r of rows) {
      const via = covered.get(r.assetId);
      if (via) byFolder.set(via, [...(byFolder.get(via) ?? []), r.assetId]);
      else plain.push(r);
    }
    for (const [fid, ids] of byFolder) setExcluded(fid, ids, !on);
    setLoose((prev) => {
      const next = { ...prev };
      for (const r of plain) {
        if (on) next[r.assetId] = { row: r, on: true };
        else if (keepRows && next[r.assetId]) next[r.assetId] = { ...next[r.assetId], on: false };
        else delete next[r.assetId];
      }
      return next;
    });
  };

  // ── The lists ─────────────────────────────────────────────────────────────
  const term = filter.trim().toLowerCase();
  const matches = (...values: (string | null | undefined)[]) => !term || values.some((v) => String(v ?? '').toLowerCase().includes(term));

  const files = (found?.data ?? []).filter((r) => !GONE.includes(r.availability));
  const shownFiles = files.filter((r) => matches(r.displayName, r.type, r.folderName));
  const allFolders = inventory?.folders.data ?? [];
  const shownFolders = allFolders.filter((f) => matches(f.name, f.path));

  const filesOf = (key: string) => shownFiles.filter((r) => familyOf(r.family) === key);

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: allFolders.length + files.length },
    { id: 'folders', label: 'Folders', count: allFolders.length },
    ...FAMILIES.map((f) => ({ id: f.key, label: f.label, count: files.filter((r) => r.family === f.key).length })),
  ];

  const bundle: BundleDraft = {
    name: editing ? editing.targetName ?? editing.assetName ?? 'Selected files'
      : search?.q.trim() || search?.pinned.about || 'Selected files',
    query: editing ? findQ || editing.query || '' : search?.q.trim() ?? '',
    folders: pickedFolders
      .filter((f) => f.files)
      .map((f) => ({
        folderId: f.folderId,
        assetIds: chosen.filter((c) => c.via === f.folderId).map((c) => c.row.assetId),
      }))
      .filter((f) => f.assetIds.length > 0),
    assetIds: chosen.filter((c) => c.via == null).map((c) => c.row.assetId),
    fileCount: chosen.length,
    totalBytes,
  };
  bundle.folderCount = bundle.folders.length;

  // What was on the link when it opened, to tell whether the files changed.
  const currentKey = seeded && !stillLoading ? draftKey(bundle) : null;
  useEffect(() => {
    if (editing && seeded && originalKey === null && currentKey !== null) setOriginalKey(currentKey);
  }, [editing, seeded, originalKey, currentKey]);
  const filesChanged = Boolean(editing) && originalKey !== null && currentKey !== null && currentKey !== originalKey;

  if (step === 'options') {
    return editing ? (
      <ShareDialog
        bundle={bundle}
        editing={editing}
        filesChanged={filesChanged}
        filesReady={originalKey !== null}
        onEditFiles={() => setStep('pick')}
        remember={remember}
        onClose={onClose}
      />
    ) : (
      <ShareDialog bundle={bundle} onBack={() => setStep('pick')} remember={remember} onClose={onClose} />
    );
  }

  // ── What is picked, as tables: the folders, then one table per kind ───────
  type PickedFile = { row: PickRow; via: FolderPick | null; on: boolean };
  /** Every file of one kind that is picked, or was and was left out (so it can go back). */
  const pickedOf = (key: string) => {
    const out: PickedFile[] = [];
    for (const f of pickedFolders) {
      for (const row of f.files ?? []) {
        if (covered.get(row.assetId) !== f.folderId || familyOf(row.family) !== key) continue;
        out.push({ row, via: f, on: !f.excluded.includes(row.assetId) });
      }
    }
    for (const { row, on } of Object.values(loose)) {
      if (!covered.has(row.assetId) && familyOf(row.family) === key) out.push({ row, via: null, on });
    }
    return out;
  };
  const pickedTables = [...FAMILIES, { key: 'Other', label: 'Other', icon: Files }]
    .map((fam) => ({ key: fam.key, label: fam.label, rows: pickedOf(fam.key) }))
    .filter((t) => t.rows.length > 0);
  const filesOfFolder = (f: FolderPick) => (f.files ?? []).filter((x) => covered.get(x.assetId) === f.folderId);
  const jumpTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const nothingPicked = pickedFolders.length === 0 && pickedTables.length === 0;
  // A function, not a component: one defined in render would remount every time.
  const sectionHead = ({ label, family, rows, count }: { label: string; family: string; rows: PickRow[]; count: number }) => {
    const on = rows.filter((r) => included(r.assetId)).length;
    return (
      <div className="pick-section-head">
        <KindIcon family={family} size={13} />
        <span className="t-h3">{label}</span>
        <span className="badge-count">{count}</span>
        <span className="grow" />
        {on > 0 && <span className="t-small">{on} picked</span>}
        {rows.length > 0 && (
          on === rows.length
            ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMany(rows, false)}>Clear</button>
            : <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMany(rows, true)}>Pick all {rows.length}</button>
        )}
      </div>
    );
  };

  const showFolders = tab === 'all' || tab === 'folders';
  const showFamily = (key: string) => tab === 'all' || tab === key;

  return (
    <Modal
      title={editing ? `Change the files on “${bundle.name}”` : 'Share from this search'}
      subtitle={editing ? (
        <>Untick what should come off. Search to find more to put on. Saved with the link options.</>
      ) : (
        <>
          {search?.q.trim() ? <>For “{search.q.trim()}” · </> : null}
          Pick folders and files, then make one link to all of them.
        </>
      )}
      width="cover"
      bodyClass="pick-body"
      onClose={onClose}
      footer={(
        <>
          <span className="t-small grow pick-summary">
            {chosen.length === 0
              ? 'Nothing picked yet.'
              : <>
                <b>{pluralise(chosen.length, 'file')}</b>
                {pickedFolders.length > 0 && <> · {pluralise(pickedFolders.length, 'folder')}</>}
                {' · '}{bytes(totalBytes)}
              </>}
            {stillLoading && <> · <Loader2 size={12} className="spin" style={{ verticalAlign: -1 }} /> opening folders…</>}
            {!nothingPicked && (
              <button
                type="button"
                className="btn btn-ghost btn-sm pick-see"
                onClick={() => pickedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              >
                <ChevronDown size={13} /> See the list
              </button>
            )}
          </span>
          <button type="button" className="btn btn-ghost" onClick={onClose}>{editing ? 'Discard changes' : 'Cancel'}</button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={chosen.length === 0 || stillLoading || chosen.length > 2000}
            title={chosen.length > 2000 ? 'A link can hold at most 2,000 files' : undefined}
            onClick={() => setStep('options')}
          >
            {editing
              ? <><ArrowLeft size={14} /> Back to the link options</>
              : <><Share2 size={14} /> Next: link options <ArrowRight size={14} /></>}
          </button>
        </>
      )}
    >
      <div className="pick">
        {editing && (
          <SuggestingSearchBox
            text={findText}
            setText={setFindText}
            placeholder="Search for files and folders to put on the link"
            ariaLabel="Search for files and folders to add"
            trailing={findText ? (
              <button type="button" className="btn btn-ghost btn-icon" onClick={() => setFindText('')} aria-label="Clear the search">
                <X size={15} />
              </button>
            ) : null}
          />
        )}
        <div className="pick-toolbar">
          <div className="pick-tabs" role="tablist" aria-label="What to list">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                className={`chip ${tab === t.id ? 'on' : ''}`}
                onClick={() => setTab(t.id)}
                disabled={t.id !== 'all' && t.count === 0}
              >
                {t.label} <span className="count">{t.count}</span>
              </button>
            ))}
          </div>
          <div className="searchbar pick-filter">
            <Search size={15} color="var(--ink-3)" />
            <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Narrow by name, type or folder" aria-label="Narrow the list" />
            {filter && (
              <button type="button" className="btn btn-ghost btn-icon" onClick={() => setFilter('')} aria-label="Clear"><X size={14} /></button>
            )}
          </div>
        </div>

        <div className="pick-list" aria-busy={filesLoading || foldersLoading || !seeded}>
          {!listOn && (
            <div className="pick-empty pick-start">
              <Search size={18} />
              <span>
                Search above for files and folders to put on the link.
                {' '}What is on it now is listed below{chosen.length ? ` — ${pluralise(chosen.length, 'file')}` : ''}.
              </span>
            </div>
          )}
          {(filesLoading || foldersLoading) && (
            <div className="stack-3" style={{ padding: 16 }}><Skeleton h={40} /><Skeleton h={40} /><Skeleton h={40} /></div>
          )}

          {!foldersLoading && showFolders && allFolders.length > 0 && (
            <section>
              <div className="pick-section-head">
                <KindIcon family="Folder" size={13} />
                <span className="t-h3">Folders</span>
                <span className="badge-count">{allFolders.length}</span>
                <span className="grow" />
                <span className="t-small pick-hint">A folder brings every file in it.</span>
              </div>
              {shownFolders.map((f) => {
                const pick = folders[f._id];
                const out = pick?.excluded.length ?? 0;
                return (
                  <div
                    key={f._id}
                    className={`pick-row ${pick ? 'on' : ''}`}
                    onClick={() => toggleFolder(f)}
                    role="checkbox"
                    aria-checked={pick ? (out ? 'mixed' : true) : false}
                    tabIndex={-1}
                  >
                    <TriCheck checked={Boolean(pick)} mixed={out > 0} onChange={() => toggleFolder(f)} label={`Pick the folder ${f.name}`} />
                    <KindIcon family="Folder" />
                    <span className="pick-main">
                      <span className="pick-name truncate" title={f.name}>{f.name}</span>
                      <span className="t-small truncate">{f.path || 'Top level'}</span>
                    </span>
                    <span className="t-small pick-meta">
                      {pick?.files == null && pick ? <Loader2 size={12} className="spin" /> : null}
                      {pick?.files && out > 0 ? `${pick.files.length - out} of ${pluralise(pick.files.length, 'file')}` : pluralise(f.fileCount, 'file')}
                    </span>
                  </div>
                );
              })}
              {shownFolders.length === 0 && <div className="pick-empty t-small">No folder matches “{filter}”.</div>}
              {inventory && inventory.folders.total > allFolders.length && (
                <div className="pick-empty t-small">
                  The {allFolders.length} closest folders are listed, of {inventory.folders.total}. Narrow the search to reach the rest.
                </div>
              )}
            </section>
          )}

          {!filesLoading && [...FAMILIES, { key: 'Other', label: 'Other', icon: Files }].map((fam) => {
            if (!showFamily(fam.key)) return null;
            const rows = filesOf(fam.key);
            const total = files.filter((r) => familyOf(r.family) === fam.key).length;
            if (total === 0) return null;
            return (
              <section key={fam.key}>
                {sectionHead({ label: fam.label, family: fam.key, rows, count: total })}
                {rows.map((r) => {
                  const on = included(r.assetId);
                  const via = covered.get(r.assetId);
                  return (
                    <div
                      key={r.assetId}
                      className={`pick-row ${on ? 'on' : ''}`}
                      onClick={() => setFile(r, !on)}
                      role="checkbox"
                      aria-checked={on}
                      tabIndex={-1}
                    >
                      <TriCheck checked={on} onChange={() => setFile(r, !on)} label={`Pick ${r.displayName}`} />
                      <KindIcon family={r.family} />
                      <span className="pick-main">
                        <span className="pick-name truncate" title={r.displayName}>{r.displayName}</span>
                        <span className="t-small truncate">
                          {r.type}
                          {r.folderName ? ` · ${r.folderName}` : ''}
                          {via ? ` · with the folder “${folders[via].name}”` : ''}
                        </span>
                      </span>
                      <span className="t-small pick-meta">{bytes(r.sizeBytes)}</span>
                    </div>
                  );
                })}
                {rows.length === 0 && <div className="pick-empty t-small">Nothing here matches “{filter}”.</div>}
              </section>
            );
          })}

          {listOn && !filesLoading && !foldersLoading && files.length === 0 && allFolders.length === 0 && (
            <div className="pick-empty">This search found nothing that can be shared.</div>
          )}
          {found?.truncated && (
            <div className="pick-empty t-small">
              The first {found.data.length.toLocaleString()} of {found.total.toLocaleString()} files are listed. Narrow the search to reach the rest.
            </div>
          )}
        </div>

        <section className="picked" ref={pickedRef} aria-labelledby="picked-title">
          <div className="picked-head">
            <h3 id="picked-title" className="t-h2 row-tight">Picked <span className="badge-count">{chosen.length}</span></h3>
            {!nothingPicked && (
              <nav className="pick-tabs" aria-label="Go to a table">
                {pickedFolders.length > 0 && (
                  <button type="button" className="chip" onClick={() => jumpTo('picked-table-Folder')}>
                    Folders <span className="count">{pickedFolders.length}</span>
                  </button>
                )}
                {pickedTables.map((t) => (
                  <button key={t.key} type="button" className="chip" onClick={() => jumpTo(`picked-table-${t.key}`)}>
                    {t.label} <span className="count">{perFamily(t.key)}</span>
                  </button>
                ))}
              </nav>
            )}
            <span className="grow" />
            {!nothingPicked && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setFolders({}); setLoose({}); }}>
                <Trash2 size={13} /> Clear all
              </button>
            )}
          </div>

          {nothingPicked && (
            <div className="picked-empty t-small">
              Tick folders and files above. Everything picked is listed here — the folders, then a table for each kind of file — where any of it can be left out or put back.
            </div>
          )}

          {pickedFolders.length > 0 && (
            <div className="picked-block" id="picked-table-Folder">
              <div className="picked-block-head">
                <KindIcon family="Folder" size={13} />
                <span className="t-h3">Folders</span>
                <span className="badge-count">{pickedFolders.length}</span>
                <span className="t-small">Each brings every file in it. Its files are in the tables below.</span>
              </div>
              <div className="table-scroll">
                <table className="tbl pick-table">
                  <colgroup>
                    <col className="c-check" /><col /><col className="c-files" /><col className="c-mix" />
                    <col className="c-where" /><col className="c-size" /><col className="c-x" />
                  </colgroup>
                  <thead>
                    <tr>
                      <th aria-label="On the link" />
                      <th>Name</th><th>Files</th><th>What is in it</th><th>Where</th><th>Size</th>
                      <th aria-label="Remove" />
                    </tr>
                  </thead>
                  <tbody>
                    {pickedFolders.map((f) => {
                      const all = filesOfFolder(f);
                      const onFiles = all.filter((x) => !f.excluded.includes(x.assetId));
                      const on = onFiles.length;
                      const size = onFiles.reduce((n, x) => n + (x.sizeBytes || 0), 0);
                      const mix = Object.entries(KIND_WORDS)
                        .map(([k, [one, many]]) => ({ n: onFiles.filter((x) => familyOf(x.family) === k).length, one, many }))
                        .filter((m) => m.n > 0)
                        .map((m) => pluralise(m.n, m.one, m.many))
                        .join(' · ');
                      const flip = () => { if (f.files) setExcluded(f.folderId, all.map((x) => x.assetId), on > 0); };
                      return (
                        <tr key={f.folderId} className={f.files && on === 0 ? 'off' : ''} onClick={flip}>
                          <td>
                            <TriCheck
                              checked={on > 0}
                              mixed={on > 0 && on < all.length}
                              disabled={f.files == null}
                              label={`All of ${f.name}`}
                              onChange={flip}
                            />
                          </td>
                          <td>
                            <span className="row-tight">
                              <KindIcon family="Folder" size={12} />
                              <b className="truncate picked-name" title={f.name}>{f.name}</b>
                            </span>
                          </td>
                          <td className="t-small nowrap">
                            {f.files == null
                              ? <><Loader2 size={12} className="spin" style={{ verticalAlign: -1 }} /> Opening…</>
                              : `${on} of ${pluralise(all.length, 'file')}`}
                          </td>
                          <td className="t-small">{mix || '—'}</td>
                          <td className="t-small"><span className="truncate picked-path" title={f.path}>{f.path || 'Top level'}</span></td>
                          <td className="t-small t-mono nowrap">{bytes(size)}</td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon btn-sm"
                              aria-label={`Take ${f.name} off`}
                              title="Take the folder off"
                              onClick={(e) => { e.stopPropagation(); setFolders(({ [f.folderId]: _gone, ...rest }) => rest); }}
                            >
                              <X size={13} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {pickedTables.map((t) => {
            const onRows = t.rows.filter((r) => r.on);
            const allOn = onRows.length === t.rows.length;
            const size = onRows.reduce((n, r) => n + (r.row.sizeBytes || 0), 0);
            return (
              <div className="picked-block" id={`picked-table-${t.key}`} key={t.key}>
                <div className="picked-block-head">
                  <KindIcon family={t.key} size={13} />
                  <span className="t-h3">{t.label}</span>
                  <span className="badge-count">{onRows.length}</span>
                  {!allOn && <span className="t-small">{t.rows.length - onRows.length} left out</span>}
                  <span className="grow" />
                  <span className="t-small t-mono">{bytes(size)}</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setMany(t.rows.map((r) => r.row), !allOn, { keepRows: true })}
                  >
                    {allOn ? 'Leave all out' : 'Put all back'}
                  </button>
                </div>
                <div className="table-scroll">
                  <table className="tbl pick-table">
                    <colgroup>
                      <col className="c-check" /><col /><col className="c-type" /><col className="c-from" />
                      <col className="c-size" /><col className="c-x" />
                    </colgroup>
                    <thead>
                      <tr>
                        <th aria-label="On the link" />
                        <th>Name</th><th>Type</th><th>From</th><th>Size</th>
                        <th aria-label="Remove" />
                      </tr>
                    </thead>
                    <tbody>
                      {t.rows.map(({ row, via, on }) => (
                        <tr key={row.assetId} className={on ? '' : 'off'} onClick={() => setFile(row, !on, { keepRow: true })}>
                          <td><TriCheck checked={on} onChange={() => setFile(row, !on, { keepRow: true })} label={`${row.displayName} on the link`} /></td>
                          <td>
                            <span className="row-tight">
                              <KindIcon family={row.family} size={12} />
                              <span className="truncate picked-name" title={row.displayName}>{row.displayName}</span>
                            </span>
                          </td>
                          <td className="t-small">{row.type ?? '—'}</td>
                          <td className="t-small">
                            <span className="truncate picked-path" title={via ? via.name : row.folderName ?? ''}>
                              {via
                                ? <>{via.name}{row.subfolder ? ` › ${row.subfolder}` : ''}</>
                                : <>{row.folderName ?? '—'} <span className="picked-own">· on its own</span></>}
                            </span>
                          </td>
                          <td className="t-small t-mono nowrap">{bytes(row.sizeBytes)}</td>
                          <td>
                            {via ? null : (
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon btn-sm"
                                aria-label={`Take ${row.displayName} off`}
                                title="Take it off the list"
                                onClick={(e) => { e.stopPropagation(); setFile(row, false); }}
                              >
                                <X size={13} />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </section>
      </div>
    </Modal>
  );
}
