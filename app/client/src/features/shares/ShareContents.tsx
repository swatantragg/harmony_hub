import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Folder as FolderIcon, PenLine, Search, X } from 'lucide-react';
import { api } from '../../lib/api';
import { AvailabilityBadge, CopyButton, Modal, Skeleton } from '../../components/ui';
import { bytes, date, pluralise } from '../../lib/format';
import type { Availability, Share, ShareContents as Contents, SharedItem } from '../../lib/types';
import { FAMILIES, familyIcon, familyKind } from './ShareSelection';

type View = 'all' | 'folders' | string;

function KindIcon({ family }: { family: string | null }) {
  const Icon = family === 'Folder' ? FolderIcon : familyIcon(family);
  return <span className="search-section-icon pick-icon" data-family={family ?? 'Other'} aria-hidden><Icon size={12} /></span>;
}

/**
 * What one link shares, over 80% of the screen: the folders on it and every
 * file, with its kind, size and whether it is in Google Drive right now.
 * Opened from a row on Share links.
 */
export function ShareContentsDialog({
  share, live, onClose, onEdit,
}: {
  share: Share; live: boolean; onClose: () => void;
  /** Opens the link for changing: its files, who it is for, the rest. */
  onEdit?: () => void;
}) {
  const [view, setView] = useState<View>('all');
  const [filter, setFilter] = useState('');
  const { data, isLoading, error } = useQuery({
    queryKey: ['share-contents', share._id],
    queryFn: () => api<Contents>(`/shares/${share._id}/contents`),
  });

  const files = data?.files ?? [];
  const folders = data?.folders ?? [];
  const term = filter.trim().toLowerCase();
  const hit = (f: SharedItem) => !term
    || [f.displayName, f.type, f.folderName, f.songTitle].some((v) => String(v ?? '').toLowerCase().includes(term));

  const count = (key: string) => files.filter((f) => f.family === key).length;
  const totalBytes = files.reduce((n, f) => n + (f.sizeBytes || 0), 0);
  const inFolders = files.filter((f) => f.folderId && folders.some((x) => x.folderId === f.folderId)).length;
  const gone = files.filter((f) => f.removed || f.availability === 'MISSING' || f.availability === 'TRASHED').length;

  // Folders first, each with its files under it; then the files picked on
  // their own. A family view is every file of that kind, wherever it came from.
  const rows = useMemo(() => {
    type Row = { kind: 'folder'; folder: Contents['folders'][number]; n: number } | { kind: 'file'; file: SharedItem; child: boolean };
    const out: Row[] = [];
    if (view === 'all' || view === 'folders') {
      for (const folder of folders) {
        const inIt = files.filter((f) => f.folderId === folder.folderId && hit(f));
        if (term && inIt.length === 0 && !folder.name.toLowerCase().includes(term)) continue;
        out.push({ kind: 'folder', folder, n: files.filter((f) => f.folderId === folder.folderId).length });
        for (const file of inIt) out.push({ kind: 'file', file, child: true });
      }
      if (view === 'all') {
        for (const file of files) if (!folders.some((f) => f.folderId === file.folderId) && hit(file)) out.push({ kind: 'file', file, child: false });
      }
    } else {
      for (const file of files) if (file.family === view && hit(file)) out.push({ kind: 'file', file, child: false });
    }
    return out;
  }, [files, folders, view, term]);

  const folderName = new Map(folders.map((f) => [f.folderId, f.name]));
  const tiles: { id: View; label: string; n: number; family: string }[] = [
    { id: 'all', label: 'Everything', n: files.length, family: 'Other' },
    { id: 'folders', label: 'Folders', n: folders.length, family: 'Folder' },
    ...FAMILIES.map((f) => ({ id: f.key, label: f.label, n: count(f.key), family: f.key })),
  ];

  const kindWord = share.target === 'BUNDLE' ? 'Selection' : share.target === 'FOLDER' ? 'Folder' : 'File';

  return (
    <Modal
      title={share.targetName ?? share.assetName}
      subtitle={(
        <>
          {kindWord} · {share.audienceLabel} · made by {share.createdByName} on {date(share.createdAt)}
          {share.query ? <> · picked from the search “{share.query}”</> : null}
          {share.note ? <> · {share.note}</> : null}
        </>
      )}
      width="cover"
      bodyClass="fill"
      onClose={onClose}
      headExtra={(
        <>
          {onEdit && !share.revokedAt && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onEdit}>
              <PenLine size={13} /> Edit link
            </button>
          )}
          {live && !((share.audience ?? 'PUBLIC') === 'RESTRICTED' && (share.recipients?.length ?? 0) > 0)
            ? <CopyButton value={share.url} label="Copy link" /> : null}
        </>
      )}
      footer={(
        <>
          <span className="t-small pick-summary">
            {pluralise(files.length, 'file')}
            {folders.length > 0 && (
              <>
                {' — '}{inFolders} in {pluralise(folders.length, 'folder')}
                {files.length > inFolders ? `, ${files.length - inFolders} on ${files.length - inFolders === 1 ? 'its' : 'their'} own` : ''}
              </>
            )}
            {' · '}{bytes(totalBytes)}
            {' · '}{share.canDownload ? 'download allowed' : 'preview only'}
            {gone > 0 && <> · <b>{gone} no longer in Drive</b></>}
          </span>
          <button type="button" className="btn btn-primary" onClick={onClose}>Close</button>
        </>
      )}
    >
      <div className="pick">
        <div className="contents-tiles" role="tablist" aria-label="What to list">
          {tiles.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={view === t.id}
              className={`contents-tile ${view === t.id ? 'on' : ''}`}
              disabled={t.id !== 'all' && t.n === 0}
              onClick={() => setView(t.id)}
            >
              <KindIcon family={t.family} />
              <span><b>{t.n}</b><span className="t-small">{t.label}</span></span>
            </button>
          ))}
        </div>

        <div className="pick-toolbar">
          <div className="searchbar pick-filter" style={{ marginLeft: 0 }}>
            <Search size={15} color="var(--ink-3)" />
            <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Narrow by name, type or folder" aria-label="Narrow the list" />
            {filter && <button type="button" className="btn btn-ghost btn-icon" onClick={() => setFilter('')} aria-label="Clear"><X size={14} /></button>}
          </div>
          {share.target === 'FOLDER' && (
            <span className="t-small">A folder link always shares what is in the folder now — this is today’s list.</span>
          )}
        </div>

        <div className="contents-table-wrap">
          {isLoading ? (
            <div className="stack-3" style={{ padding: 16 }}><Skeleton h={36} /><Skeleton h={36} /><Skeleton h={36} /></div>
          ) : error ? (
            <div className="pick-empty">{(error as Error).message}</div>
          ) : rows.length === 0 ? (
            <div className="pick-empty">{term ? `Nothing on this link matches “${filter}”.` : 'Nothing to list here.'}</div>
          ) : (
            <table className="tbl contents-table">
              <thead>
                <tr><th>Name</th><th>Kind</th><th>Type</th><th>Folder</th><th>Size</th><th>In Drive</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (r.kind === 'folder' ? (
                  <tr key={`f:${r.folder.folderId}`} className="group">
                    <td>
                      <span className="row-tight">
                        <KindIcon family="Folder" />
                        <span className="truncate" style={{ maxWidth: '48ch' }} title={r.folder.name}>{r.folder.name}</span>
                      </span>
                    </td>
                    <td>Folder</td>
                    <td className="t-small">
                      {r.folder.folderFileCount > r.n
                        ? `${r.n} of its ${pluralise(r.folder.folderFileCount, 'file')}`
                        : pluralise(r.n, 'file')}
                    </td>
                    <td className="t-small truncate" style={{ maxWidth: '30ch' }}>{r.folder.path || 'Top level'}</td>
                    <td className="t-small t-mono">
                      {bytes(files.filter((f) => f.folderId === r.folder.folderId).reduce((n, f) => n + (f.sizeBytes || 0), 0))}
                    </td>
                    <td />
                  </tr>
                ) : (
                  <tr key={`a:${r.file.assetId}`} className={r.child ? 'child' : ''}>
                    <td>
                      <span className="row-tight">
                        <KindIcon family={r.file.family} />
                        <span
                          className="truncate"
                          style={{ maxWidth: '52ch', textDecoration: r.file.removed ? 'line-through' : undefined }}
                          title={r.file.displayName}
                        >
                          {r.file.displayName}
                        </span>
                      </span>
                    </td>
                    <td>{familyKind(r.file.family)}</td>
                    <td className="t-small">{r.file.type ?? '—'}</td>
                    <td className="t-small truncate" style={{ maxWidth: '30ch' }}>
                      {r.file.folderId && !r.child ? folderName.get(r.file.folderId) ?? r.file.folderName : r.file.folderName ?? '—'}
                    </td>
                    <td className="t-small t-mono">{r.file.removed ? '—' : bytes(r.file.sizeBytes)}</td>
                    <td>
                      {r.file.removed
                        ? <span className="t-small">Deleted from GCloud</span>
                        : <AvailabilityBadge status={r.file.availability as Availability} />}
                    </td>
                  </tr>
                )))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </Modal>
  );
}
