import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, Loader2, Folder as FolderIcon } from 'lucide-react';
import { api, downloadFile, qs } from '../../lib/api';
import { Modal, useToast } from '../../components/ui';
import { Select } from '../../components/Select';
import { useFolderOptions } from '../../lib/vocabulary';
import { InfoTip } from '../../components/InfoTip';
import { useTagListExport } from './TagListExport';

/** What the dialog downloads: the files with their tags, or the tags themselves. */
type ExportKind = 'files' | 'tags';

export type TagExportOrder = 'location' | 'locationDesc' | 'name' | 'nameDesc' | 'type';

export const TAG_EXPORT_ORDERS: [TagExportOrder, string][] = [
  ['location', 'Folder — A to Z'],
  ['locationDesc', 'Folder — Z to A'],
  ['name', 'Name — A to Z'],
  ['nameDesc', 'Name — Z to A'],
  ['type', 'File type'],
];

/** Picks folder rows, beside the file types. Matches the server. */
const FOLDER = 'folder';
/** Picks every file, whatever its type. Matches the server. */
const ALL_FILES = '*';

interface TypeCounts { folders: number; files: number; types: { type: string; count: number }[] }

/** The fixed columns, before one per tag category. */
const FIXED_COLUMNS = ['Asset name', 'File type', 'Drive link', 'Location'];

/** The address of the spreadsheet for these choices. */
export function tagExportPath({
  folderId, order, types = [], taggedOnly,
}: { folderId?: string | null; order: TagExportOrder; types?: string[]; taggedOnly: boolean }) {
  return `/tags/export.xlsx${qs({
    folderId: folderId || undefined,
    order,
    types: types.length ? types : undefined,
    tagged: taggedOnly ? '1' : undefined,
  })}`;
}

/**
 * The tags spreadsheet: every file — and folder — with its type, its Google
 * Drive link, where it sits, and a column per tag category.
 *
 * Opened from Manage tags for the whole library (or any one folder), and from
 * a folder's menu with that folder already chosen; either way the folder's
 * subfolders, and their files, are in it.
 */
export function TagExportDialog({
  onClose, folder = null, offerTagList = false,
}: {
  onClose: () => void;
  /** Set when opened from a folder's menu. The folder can still be changed. */
  folder?: { _id: string; name: string } | null;
  /** Offer the list of tags too — one row per tag. Manage tags only: a folder has no tag list of its own. */
  offerTagList?: boolean;
}) {
  const [kind, setKind] = useState<ExportKind>('files');
  const tagList = useTagListExport(offerTagList);
  const listing = offerTagList && kind === 'tags';
  const [folderId, setFolderId] = useState<string>(folder?._id ?? '');
  const [order, setOrder] = useState<TagExportOrder>('location');
  // Which rows: nothing picked is everything. "folder", "*" (every file) and
  // file types — "mp3", "mp4" — can be picked together.
  const [chosen, setChosen] = useState<string[]>([]);
  const [taggedOnly, setTaggedOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const { data: folders } = useFolderOptions();
  const { data: categories } = useQuery({
    queryKey: ['tag-categories'],
    queryFn: () => api<{ categories?: string[] }>('/tags'),
    staleTime: 300_000,
    select: (d) => d.categories ?? [],
  });

  const folderOptions = useMemo(() => [
    { value: '', label: 'The whole library', pinned: true },
    ...(folders ?? []).map((f) => ({
      value: f._id,
      label: f.name,
      hint: (f.depth ?? 0) > 0 ? f.path : undefined,
      search: f.path,
      meta: f.assetCount,
    })),
    // Opened from a folder the options have not loaded yet: still show its name.
    ...(folder && !(folders ?? []).some((f) => f._id === folder._id)
      ? [{ value: folder._id, label: folder.name }]
      : []),
  ], [folders, folder]);

  const folderChoice = folderOptions.find((o) => o.value === folderId);

  const { data: counts } = useQuery({
    queryKey: ['tag-export-types', folderId],
    queryFn: () => api<TypeCounts>(`/tags/export/types${qs({ folderId: folderId || undefined })}`),
    staleTime: 30_000,
  });
  // Another folder has other file types; a choice made for the last one would
  // quietly download nothing.
  useEffect(() => { setChosen([]); }, [folderId]);

  const has = (token: string) => chosen.includes(token);
  const toggle = (token: string) => {
    if (token === ALL_FILES) {
      // Every file covers each type, so the single types go.
      setChosen((c) => (c.includes(ALL_FILES) ? c.filter((t) => t !== ALL_FILES) : [...c.filter((t) => t === FOLDER), ALL_FILES]));
      return;
    }
    if (token === FOLDER) {
      setChosen((c) => (c.includes(FOLDER) ? c.filter((t) => t !== FOLDER) : [...c, FOLDER]));
      return;
    }
    setChosen((c) => {
      const rest = c.filter((t) => t !== ALL_FILES);
      return rest.includes(token) ? rest.filter((t) => t !== token) : [...rest, token];
    });
  };

  // How many rows the choice comes to, before "only rows with tags".
  const rows = useMemo(() => {
    if (!counts) return null;
    if (chosen.length === 0) return counts.folders + counts.files;
    const folders = has(FOLDER) ? counts.folders : 0;
    const files = has(ALL_FILES)
      ? counts.files
      : counts.types.filter((t) => chosen.includes(t.type)).reduce((n, t) => n + t.count, 0);
    return folders + files;
  }, [counts, chosen]);

  const picked = chosen.filter((t) => t !== FOLDER && t !== ALL_FILES);
  const list = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
  const describe = chosen.length === 0
    ? 'Everything: every folder and every file.'
    : `Only ${list([
      ...(has(ALL_FILES) ? ['files of every type'] : picked.length ? [`${list(picked)} files`] : []),
      ...(has(FOLDER) ? ['folders'] : []),
    ])}.`;

  const download = async () => {
    setBusy(true);
    if (listing) {
      try {
        await downloadFile(tagList.path, 'gcloud-tag-list.xlsx');
        toast({ kind: 'ok', title: 'Tag list downloaded', body: tagList.describe });
        onClose();
      } catch (e) {
        toast({ kind: 'danger', title: 'Could not build the spreadsheet', body: e instanceof Error ? e.message : 'Unknown error' });
      } finally {
        setBusy(false);
      }
      return;
    }
    try {
      await downloadFile(
        tagExportPath({ folderId, order, types: chosen, taggedOnly }),
        'gcloud-tags.xlsx',
      );
      toast({
        kind: 'ok',
        title: 'Spreadsheet downloaded',
        body: `${folderId
          ? `“${folderChoice?.label ?? 'That folder'}” and its subfolders`
          : 'The whole library'}. ${describe}`,
      });
      onClose();
    } catch (e) {
      toast({ kind: 'danger', title: 'Could not build the spreadsheet', body: e instanceof Error ? e.message : 'Unknown error' });
    } finally {
      setBusy(false);
    }
  };

  const columns = [...FIXED_COLUMNS, ...(categories ?? []).map((c) => `${c} tags`)];
  const count = listing ? tagList.rows : rows;
  const noun = listing ? ['tag', 'tags'] : ['row', 'rows'];

  return (
    <Modal
      title="Download tags as Excel"
      subtitle={listing ? 'One row per tag' : folderId ? folderChoice?.label : 'The whole library'}
      onClose={onClose}
      info={(
        <>
          {offerTagList && (
            <p><b>Tag list</b> is the tags themselves, one row each, with whether each is in use and how many files and folders carry it. <b>Files with tags</b> is below.</p>
          )}
          <p>One row per file and folder, with its Google Drive link and where it sits. Pick file types to download only those — mp3 and mp4, say.</p>
          <p>
            Each tag category is a column of its own, and a category added later gets its own column
            automatically. A cell is left empty when nothing of that category is on the row.
          </p>
        </>
      )}
      footer={(
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || count === 0} onClick={download}>
            {busy ? <Loader2 size={14} className="spin" /> : <FileSpreadsheet size={14} />}
            {count == null ? 'Download .xlsx' : `Download ${count.toLocaleString()} ${count === 1 ? noun[0] : noun[1]}`}
          </button>
        </>
      )}
    >
      <div className="stack-4">
        {offerTagList && (
          <div className="field">
            <span className="label" id="tag-export-kind">What to download</span>
            <div className="seg" role="radiogroup" aria-labelledby="tag-export-kind">
              {([['files', 'Files with tags'], ['tags', 'Tag list']] as [ExportKind, string][]).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={kind === value}
                  className={kind === value ? 'on' : ''}
                  onClick={() => setKind(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        {listing ? tagList.fields : (
          <>
            <div className="field">
              <div className="label-row">
                <label className="label" htmlFor="tag-export-folder">Folder</label>
                <InfoTip label="About the folder" className="sm" size={12}>
                  <p>A folder brings in everything below it: its files, its subfolders, and their files.</p>
                </InfoTip>
              </div>
              <Select
                id="tag-export-folder"
                value={folderId}
                onChange={setFolderId}
                options={folderOptions}
                searchable
                searchPlaceholder="Search folders…"
                ariaLabel="Folder to export"
              />
            </div>

            <div className="field">
              <label className="label" htmlFor="tag-export-order">Order</label>
              <Select
                id="tag-export-order"
                value={order}
                onChange={(v) => setOrder(v as TagExportOrder)}
                options={TAG_EXPORT_ORDERS.map(([value, label]) => ({ value, label }))}
                ariaLabel="Order of the rows"
                keepOrder
              />
            </div>

            <div className="field">
              <div className="label-row">
                <span className="label" id="tag-export-types">File types</span>
                <InfoTip label="About file types" className="sm" size={12}>
                  <p>Pick one or more — mp3 and mp4, say — and only those files are in the sheet. Add Folders to keep the folder rows too. Nothing picked is everything.</p>
                </InfoTip>
              </div>
              <div className="wrap-gap type-chips" role="group" aria-labelledby="tag-export-types">
                <button type="button" className={`chip ${chosen.length === 0 ? 'on' : ''}`} aria-pressed={chosen.length === 0} onClick={() => setChosen([])}>
                  Everything
                </button>
                <button type="button" className={`chip ${has(FOLDER) ? 'on' : ''}`} aria-pressed={has(FOLDER)} onClick={() => toggle(FOLDER)}>
                  Folders {counts && <span className="count">{counts.folders.toLocaleString()}</span>}
                </button>
                <button type="button" className={`chip ${has(ALL_FILES) ? 'on' : ''}`} aria-pressed={has(ALL_FILES)} onClick={() => toggle(ALL_FILES)}>
                  All files {counts && <span className="count">{counts.files.toLocaleString()}</span>}
                </button>
                {(counts?.types ?? []).map((t) => (
                  <button
                    key={t.type}
                    type="button"
                    className={`chip ${has(t.type) ? 'on' : ''}`}
                    aria-pressed={has(t.type)}
                    onClick={() => toggle(t.type)}
                    title={`Only ${t.type} files`}
                  >
                    {t.type} <span className="count">{t.count.toLocaleString()}</span>
                  </button>
                ))}
              </div>
              <div className="hint">{describe}</div>
            </div>

            <label className="check">
              <input
                type="checkbox"
                checked={taggedOnly}
                onChange={(e) => setTaggedOnly(e.target.checked)}
                style={{ accentColor: 'var(--indigo)' }}
              />
              <span className="label" style={{ margin: 0 }}>Only rows that have at least one tag</span>
            </label>

            <div className="field">
              <span className="label">Columns</span>
              <div className="wrap-gap" aria-label="Columns in the spreadsheet">
                {columns.map((c, i) => (
                  <span key={c} className={`tag ${i < FIXED_COLUMNS.length ? '' : 'tag-col'}`}>
                    {i === 3 && <FolderIcon size={11} aria-hidden style={{ marginRight: 4, verticalAlign: -1 }} />}
                    {c}
                  </span>
                ))}
              </div>
              <div className="hint">Location reads Folder 1 &gt; Folder 2 &gt; Folder 3.</div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
