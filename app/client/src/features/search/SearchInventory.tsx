import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  ClipboardList, Folder as FolderIcon, Music2, Film, Image as ImageIcon, FileText, Files,
  ChevronDown, ChevronUp, AlertTriangle, ArrowRight, ExternalLink,
} from 'lucide-react';
import { api, qs } from '../../lib/api';
import { Skeleton } from '../../components/ui';
import { bytes, pluralise } from '../../lib/format';
import type { InventoryType, SearchInventory as Inventory } from '../../lib/types';
import type { AssetSearch } from './searchControls';

const FAMILY_ICON: Record<string, typeof Music2> = {
  Audio: Music2, Video: Film, Image: ImageIcon, Document: FileText, Other: Files,
};

/** How many folders show before "Show all". */
const FOLDERS_SHOWN = 6;

/** Available or missing, the way the content sheet says it. */
function StatusBadge({ available, count }: { available: boolean; count?: number }) {
  return (
    <span className="badge inv-badge" data-status={available ? 'AVAILABLE' : 'MISSING'}>
      <span className="dot" />
      {available ? (count != null ? `${count} available` : 'Available') : 'Missing'}
    </span>
  );
}

/**
 * What a search found before the files themselves: the folders it has, how
 * much audio, video, artwork and paperwork, and which kinds of file it has none
 * of yet. Laid out like a release's content sheet — each kind of file with
 * Available or Missing beside it, and how many of the kinds are there.
 *
 * The same filters as the results apply, so narrowing the search narrows this.
 */
export function SearchInventory({ search }: { search: AssetSearch }) {
  const [allFolders, setAllFolders] = useState(false);
  const [missingOnly, setMissingOnly] = useState(false);

  // Everything the results use except paging and sorting, which do not change
  // what is found.
  const query = useMemo(() => {
    const s = search.selected;
    return {
      q: search.q,
      availability: s.availability, family: s.family, type: s.type, artistId: s.artist, artistTag: s.artistTag,
      language: s.language, mood: s.mood, tags: s.tags, contentStage: s.contentStage, year: s.year,
      folderId: s.folder, review: s.review,
      shotFrom: search.shotFrom || undefined, shotTo: search.shotTo || undefined,
      match: search.matchAll ? 'all' : undefined,
      ...search.pinned,
    };
  }, [search.q, search.selected, search.matchAll, search.shotFrom, search.shotTo, JSON.stringify(search.pinned)]);

  const { data, isLoading } = useQuery({
    queryKey: ['search-inventory', query],
    queryFn: () => api<Inventory>(`/search/inventory${qs(query as Record<string, unknown>)}`),
    placeholderData: (prev) => prev,
  });

  if (isLoading || !data) {
    return (
      <section className="panel inventory" aria-busy="true">
        <div className="panel-body stack-3"><Skeleton h={22} w="40%" /><Skeleton h={88} /><Skeleton h={120} /></div>
      </section>
    );
  }

  const folders = data.folders.data;
  const shownFolders = allFolders ? folders : folders.slice(0, FOLDERS_SHOWN);
  const familyOn = (key: string) => search.selected.family.includes(key);
  const typeOn = (type: string) => search.selected.type.includes(type);

  const byFamily = new Map<string, InventoryType[]>();
  for (const row of data.types.rows) {
    if (missingOnly && row.status === 'available') continue;
    const list = byFamily.get(row.family) ?? [];
    list.push(row);
    byFamily.set(row.family, list);
  }
  const missingCount = data.types.expected - data.types.available;
  const term = [search.pinned.about, data.q].filter(Boolean).join(' · ');

  return (
    <section className="panel inventory" aria-label="Content inventory">
      <div className="inventory-head">
        <div className="inventory-title">
          <span className="search-section-icon" aria-hidden><ClipboardList size={14} /></span>
          <div style={{ minWidth: 0 }}>
            <h2 className="t-h3">Content inventory</h2>
            <div className="t-small truncate">
              {term ? <>For “{term}” · </> : null}
              {pluralise(data.total, 'file')}
              {data.folders.total > 0 && <> in {pluralise(data.folders.total, 'folder')}</>}
            </div>
          </div>
        </div>
        <span
          className="inventory-score"
          title={`${data.types.available} of the ${data.types.expected} kinds of file in the library are here`}
        >
          <b>{data.types.available}/{data.types.expected}</b> kinds available
        </span>
      </div>

      <div className="inventory-tiles" role="list">
        <a
          role="listitem"
          className="inv-tile"
          data-family="Folder"
          href="#inventory-folders"
          onClick={(e) => {
            e.preventDefault();
            document.getElementById('inventory-folders')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }}
        >
          <span className="inv-tile-icon"><FolderIcon size={16} /></span>
          <span className="inv-tile-label">Folders</span>
          <span className="inv-tile-count">{data.folders.total.toLocaleString()}</span>
          <StatusBadge available={data.folders.total > 0} />
        </a>
        {data.families.map((f) => {
          const Icon = FAMILY_ICON[f.key] ?? Files;
          const on = familyOn(f.key);
          const filterable = f.key !== 'Other' && (f.count > 0 || on);
          return (
            <button
              key={f.key}
              type="button"
              role="listitem"
              className={`inv-tile ${on ? 'on' : ''}`}
              data-family={f.key}
              disabled={!filterable}
              aria-pressed={on}
              title={filterable
                ? on ? `Show every kind of file again` : `Show only ${f.label.toLowerCase()}`
                : `No ${f.label.toLowerCase()} for this search`}
              onClick={() => filterable && search.toggle('family', f.key)}
            >
              <span className="inv-tile-icon"><Icon size={16} /></span>
              <span className="inv-tile-label">{f.label}</span>
              <span className="inv-tile-count">{f.count.toLocaleString()}</span>
              {f.count > 0
                ? <span className="t-small inv-tile-bytes">{bytes(f.bytes)}</span>
                : <StatusBadge available={false} />}
            </button>
          );
        })}
      </div>

      {data.gone > 0 && (
        <div className="note danger inventory-gone">
          <AlertTriangle size={15} />
          <div className="grow">
            <b>{pluralise(data.gone, 'matching file is', 'matching files are')} in the Drive bin or missing from Drive.</b>{' '}
            They are not in the results below.
          </div>
          <Link
            className="btn btn-secondary btn-sm"
            to={`/${qs({ q: search.q, availability: ['TRASHED', 'MISSING'] })}`}
          >
            Show them
          </Link>
        </div>
      )}

      {folders.length > 0 && (
        <div className="inventory-block" id="inventory-folders">
          <div className="inventory-block-head">
            <span className="eyebrow">Folders</span>
            <span className="t-small">{data.folders.total.toLocaleString()}</span>
          </div>
          <div className="inventory-folders">
            {shownFolders.map((f) => (
              <Link key={f._id} to={`/folders/${f._id}`} className="inv-folder">
                <span className="inv-folder-icon"><FolderIcon size={16} /></span>
                <span className="inv-folder-main">
                  <span className="inv-folder-name truncate" title={f.name}>{f.name}</span>
                  <span className="t-small truncate" title={f.path || 'Top level'}>
                    {f.path || 'Top level'}
                  </span>
                  {f.remarksMatch && f.remarks && (
                    <span className="t-small truncate inv-folder-remarks" title={f.remarks}>
                      Remarks: {f.remarks}
                    </span>
                  )}
                </span>
                <span className="inv-folder-meta">
                  <span>{pluralise(f.fileCount, 'file')}</span>
                  {f.matchedFiles > 0 && (
                    <span className="t-small" title="Files in this folder that match the search">
                      {f.matchedFiles} {f.matchedFiles === 1 ? 'match' : 'matches'}
                    </span>
                  )}
                </span>
              </Link>
            ))}
          </div>
          {(folders.length > FOLDERS_SHOWN || data.folders.total > folders.length) && (
            <div className="row-tight" style={{ marginTop: 8, flexWrap: 'wrap' }}>
              {folders.length > FOLDERS_SHOWN && (
                <button className="btn btn-ghost btn-sm" onClick={() => setAllFolders((v) => !v)}>
                  {allFolders
                    ? <><ChevronUp size={13} /> Show fewer</>
                    : <><ChevronDown size={13} /> Show all {folders.length}</>}
                </button>
              )}
              {data.folders.total > folders.length && (
                <Link className="btn btn-ghost btn-sm" to="/folders">
                  {data.folders.total - folders.length} more — open Folders <ArrowRight size={13} />
                </Link>
              )}
            </div>
          )}
        </div>
      )}

      <div className="inventory-block">
        <div className="inventory-block-head">
          <span className="eyebrow">Kinds of file</span>
          <span className="t-small">
            {data.types.available} available · {missingCount} missing
          </span>
          <div className="seg inventory-seg" role="group" aria-label="Which kinds of file to list">
            <button className={!missingOnly ? 'on' : ''} onClick={() => setMissingOnly(false)} aria-pressed={!missingOnly}>
              All
            </button>
            <button className={missingOnly ? 'on' : ''} onClick={() => setMissingOnly(true)} aria-pressed={missingOnly}>
              Missing only
            </button>
          </div>
        </div>

        {byFamily.size === 0 ? (
          <div className="t-small">Every kind of file is here.</div>
        ) : (
          <div className="inventory-types">
            {[...byFamily.entries()].map(([family, rows]) => {
              const Icon = FAMILY_ICON[family] ?? Files;
              const label = data.families.find((f) => f.key === family)?.label ?? family;
              return (
                <div key={family} className="inv-type-col" data-family={family}>
                  <div className="inv-type-head">
                    <span className="inv-tile-icon sm"><Icon size={13} /></span>
                    {label}
                  </div>
                  <ul className="inv-type-list">
                    {rows.map((t) => {
                      const on = typeOn(t.type);
                      return (
                        <li key={t.type}>
                          <button
                            type="button"
                            className={`inv-type ${on ? 'on' : ''}`}
                            disabled={t.count === 0 && !on}
                            aria-pressed={on}
                            title={t.count > 0 ? `Show only ${t.type}` : `Nothing of this kind for this search yet`}
                            onClick={() => search.toggle('type', t.type)}
                          >
                            <span className="inv-type-name">{t.type}</span>
                            <StatusBadge available={t.count > 0} count={t.count > 0 ? t.count : undefined} />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {folders.some((f) => f.driveWebViewLink) && folders.length === 1 && (
        <a className="btn btn-ghost btn-sm" href={folders[0].driveWebViewLink!} target="_blank" rel="noreferrer" style={{ alignSelf: 'flex-start' }}>
          <ExternalLink size={13} /> Open “{folders[0].name}” in Google Drive
        </a>
      )}
    </section>
  );
}
