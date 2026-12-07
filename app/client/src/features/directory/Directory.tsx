// Artists, Songs and Events: every name in that tag section (and, for artists
// and songs, every release), as a list or as blocks; each name opens a page of
// everything about it — its folders, then its audio, video, images and
// documents, the way a search shows them.

import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft, CalendarDays, Disc3, ExternalLink, LayoutGrid, List, Search, Users, X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { CardSkeletons, EmptyState, RowSkeletons, Skeleton, useDebounced } from '../../components/ui';
import { Select, pairs } from '../../components/Select';
import { LIST_PAGE_SIZES, Pagination, usePaged } from '../../components/Pagination';
import { InfoTip } from '../../components/InfoTip';
import { AssetDrawer } from '../assets/AssetDrawer';
import { bytes, pluralise } from '../../lib/format';
import {
  FiltersButton, FiltersDialog, SearchActions, SearchResults, SearchStatus, useAssetSearch,
} from '../search/searchControls';
import { SearchInventory } from '../search/SearchInventory';

export type DirectoryKind = 'artists' | 'songs' | 'events';

export interface DirectoryEntry {
  key: string;
  name: string;
  tagged: boolean;
  release: boolean;
  fileCount: number;
  folderCount: number;
  totalBytes: number;
  byFamily: Record<string, number>;
  releaseId?: string | null;
}

const KIND = {
  artists: { title: 'Artists', one: 'artist', section: 'Artist', Icon: Users, release: 'Artist page' },
  songs: { title: 'Songs', one: 'song', section: 'Song', Icon: Disc3, release: 'Release page' },
  events: { title: 'Events', one: 'event', section: 'Event', Icon: CalendarDays, release: '' },
} as const;

const SORTS = [
  ['name', 'Name — A to Z'],
  ['nameDesc', 'Name — Z to A'],
  ['files', 'Most files first'],
  ['filesAsc', 'Fewest files first'],
] as const;
type Sort = typeof SORTS[number][0];

type Layout = 'list' | 'blocks';
const LAYOUT_KEY = 'gcloud.directory.layout';
const readLayout = (): Layout => {
  try { return localStorage.getItem(LAYOUT_KEY) === 'blocks' ? 'blocks' : 'list'; } catch { return 'list'; }
};
const writeLayout = (l: Layout) => { try { localStorage.setItem(LAYOUT_KEY, l); } catch { /* private mode */ } };

const FILLED_KEY = 'gcloud.directory.withFiles';
const readFilled = () => { try { return localStorage.getItem(FILLED_KEY) === '1'; } catch { return false; } };
const writeFilled = (on: boolean) => { try { localStorage.setItem(FILLED_KEY, on ? '1' : '0'); } catch { /* private mode */ } };

const initials = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const two = parts.length > 1 ? parts[0][0] + parts[1][0] : name.trim().slice(0, 2);
  return two.toUpperCase();
};

export const directoryPath = (kind: DirectoryKind, name: string) => `/${kind}/name/${encodeURIComponent(name)}`;

const FAMILY_ORDER = ['Audio', 'Video', 'Image', 'Document', 'Other'];
const FAMILY_NOUN: Record<string, [string, string]> = {
  Audio: ['audio', 'audio'], Video: ['video', 'videos'], Image: ['image', 'images'], Document: ['document', 'documents'],
};

function familyLine(byFamily: Record<string, number>) {
  return Object.entries(byFamily)
    .sort(([a], [b]) => FAMILY_ORDER.indexOf(a) - FAMILY_ORDER.indexOf(b))
    .map(([f, n]) => {
      const [one, many] = FAMILY_NOUN[f] ?? ['other', 'other'];
      return pluralise(n, one, many);
    })
    .join(' · ');
}

const counts = (e: DirectoryEntry) => [
  pluralise(e.fileCount, 'file'),
  e.folderCount > 0 ? pluralise(e.folderCount, 'folder') : '',
].filter(Boolean).join(' · ');

export function DirectoryList({ kind }: { kind: DirectoryKind }) {
  const spec = KIND[kind];
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('name');
  const [layout, setLayoutState] = useState<Layout>(readLayout);
  const [withFiles, setWithFilesState] = useState(readFilled);
  const setLayout = (l: Layout) => { setLayoutState(l); writeLayout(l); };
  const setWithFiles = (on: boolean) => { setWithFilesState(on); writeFilled(on); };
  const debounced = useDebounced(q, 150);

  const { data, isLoading } = useQuery({
    queryKey: ['directory', kind],
    queryFn: () => api<{ data: DirectoryEntry[]; total: number }>(`/directory/${kind}`),
  });

  const rows = useMemo(() => {
    const needle = debounced.trim().toLowerCase();
    const list = (data?.data ?? [])
      .filter((e) => !withFiles || e.fileCount > 0)
      .filter((e) => !needle || e.name.toLowerCase().includes(needle));
    const byName = (a: DirectoryEntry, b: DirectoryEntry) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
    const by: Record<Sort, (a: DirectoryEntry, b: DirectoryEntry) => number> = {
      name: byName,
      nameDesc: (a, b) => byName(b, a),
      files: (a, b) => b.fileCount - a.fileCount || byName(a, b),
      filesAsc: (a, b) => a.fileCount - b.fileCount || byName(a, b),
    };
    return list.sort(by[sort] ?? byName);
  }, [data, debounced, sort, withFiles]);

  const paged = usePaged(rows, { initialSize: 48, resetKey: `${kind}|${sort}|${debounced}|${withFiles}` });
  const total = data?.data.length ?? 0;
  const { Icon } = spec;

  return (
    <div className="page stack-4">
      <div className="page-head">
        <h1 className="t-h1 row-tight">
          {spec.title}
          <InfoTip label={`Where these ${spec.one}s come from`}>
            <p>
              Every tag in the <b>{spec.section}</b> section
              {kind === 'events' ? '' : `, and every ${spec.one} in the catalogue`}.
              A tag added to that section shows up here straight away.
            </p>
            <p>
              Opening one lists every folder and file about it: tagged with it, inside a folder tagged with it,
              {kind === 'events' ? '' : ' on its release,'} or with it in the file’s or folder’s name.
            </p>
          </InfoTip>
        </h1>
        <div className="toolbar" style={{ marginTop: 16 }}>
          <div className="searchbar" style={{ maxWidth: 380, flex: '1 1 260px' }}>
            <Icon size={17} color="var(--ink-3)" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={`Filter ${spec.one}s by name`}
              aria-label={`Filter ${spec.one}s`}
            />
            {q && (
              <button className="btn btn-ghost btn-icon" onClick={() => setQ('')} aria-label="Clear"><X size={15} /></button>
            )}
          </div>
          <Select
            style={{ width: 'auto' }}
            value={sort}
            onChange={(v) => setSort(v as Sort)}
            options={pairs(SORTS)}
            ariaLabel={`Sort ${spec.one}s`}
            keepOrder
          />
          <div className="seg" role="group" aria-label="Layout">
            <button className={layout === 'list' ? 'on' : ''} aria-pressed={layout === 'list'} onClick={() => setLayout('list')}>
              <List size={15} /> List
            </button>
            <button className={layout === 'blocks' ? 'on' : ''} aria-pressed={layout === 'blocks'} onClick={() => setLayout('blocks')}>
              <LayoutGrid size={15} /> Blocks
            </button>
          </div>
          <label className="check-line">
            <input type="checkbox" checked={withFiles} onChange={(e) => setWithFiles(e.target.checked)} />
            Only with files
          </label>
          {!isLoading && (
            <span className="t-small">
              {rows.length === total ? pluralise(total, spec.one) : `${rows.length} of ${pluralise(total, spec.one)}`}
            </span>
          )}
        </div>
      </div>

      {isLoading ? (
        layout === 'blocks' ? <CardSkeletons n={8} /> : <RowSkeletons n={6} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<Icon size={26} />}
          title={total === 0 ? `No ${spec.one}s yet` : 'Nothing matched'}
          body={total === 0
            ? `Add a tag to the ${spec.section} section, from Manage tags or a file’s tags, and it appears here.`
            : 'Try another spelling, or turn off “Only with files”.'}
        />
      ) : (
        <>
          {layout === 'list' ? (
            <div className="panel rows directory-rows">
              {paged.rows.map((e) => (
                <Link key={e.key} to={directoryPath(kind, e.name)} className="row-item">
                  <span className="row-icon">{initials(e.name)}</span>
                  <span className="row-main">
                    <span className="row-title">{e.name}</span>
                    <span className="row-sub">{familyLine(e.byFamily) || 'No files yet'}</span>
                  </span>
                  <span className="row-meta">
                    <span>{counts(e)}</span>
                    <b>{e.totalBytes > 0 ? bytes(e.totalBytes) : '—'}</b>
                  </span>
                </Link>
              ))}
            </div>
          ) : (
            <div className="cards directory-cards">
              {paged.rows.map((e) => (
                <Link key={e.key} to={directoryPath(kind, e.name)} className={`panel directory-card ${e.fileCount === 0 ? 'empty' : ''}`}>
                  <span className="directory-badge" aria-hidden>{initials(e.name)}</span>
                  <span className="directory-name">{e.name}</span>
                  <span className="t-small">{counts(e)}</span>
                  {e.totalBytes > 0 && <span className="t-small directory-size">{bytes(e.totalBytes)}</span>}
                </Link>
              ))}
            </div>
          )}
          <Pagination {...paged.bind} noun={spec.one} sizes={LIST_PAGE_SIZES} />
        </>
      )}
    </div>
  );
}

export function DirectoryDetail({ kind }: { kind: DirectoryKind }) {
  const spec = KIND[kind];
  const { name = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const [openAsset, setOpenAsset] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [text, setText] = useState(params.get('q') ?? '');
  const debounced = useDebounced(text, 300);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['directory', kind, name],
    queryFn: () => api<DirectoryEntry>(`/directory/${kind}/${encodeURIComponent(name)}`),
    retry: false,
  });

  const search = useAssetSearch(params, setParams, {
    pinned: { about: data?.name ?? name },
    defaultPageSize: 50,
  });

  // Another name on the same page: its own search box and no open file.
  useEffect(() => {
    setText(params.get('q') ?? '');
    setOpenAsset(null);
  }, [kind, name]);

  useEffect(() => {
    const next = new URLSearchParams(params);
    if (debounced.trim()) next.set('q', debounced.trim());
    else next.delete('q');
    next.delete('page');
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [debounced]);

  const back = (
    <Link className="btn btn-ghost btn-sm" to={`/${kind}`} style={{ marginBottom: 12, paddingLeft: 0 }}>
      <ArrowLeft size={14} /> All {spec.one}s
    </Link>
  );

  if (isLoading) {
    return <div className="page stack-3"><Skeleton h={34} w="40%" /><Skeleton h={110} /><CardSkeletons n={4} /></div>;
  }
  if (isError || !data) {
    return (
      <div className="page stack-4">
        <div>{back}</div>
        <EmptyState
          icon={<spec.Icon size={26} />}
          title={`No ${spec.one} called “${name}”`}
          body={`It may have been renamed or taken out of the ${spec.section} section.`}
        />
      </div>
    );
  }

  const releaseLink = data.releaseId && spec.release
    ? `/${kind}/${data.releaseId}`
    : null;

  return (
    <div className="page stack-4">
      <div>
        {back}
        <div className="panel">
          <div className="panel-body directory-head">
            <div className="directory-avatar" aria-hidden>{initials(data.name)}</div>
            <div className="grow" style={{ minWidth: 220 }}>
              <h1 className="t-h1">{data.name}</h1>
              <div className="wrap-gap" style={{ marginTop: 9 }}>
                {data.tagged && <span className="pill"><b>{spec.section}</b> tag</span>}
                {data.release && <span className="pill">In the catalogue</span>}
                {familyLine(data.byFamily) && <span className="pill">{familyLine(data.byFamily)}</span>}
              </div>
              {releaseLink && (
                <Link className="btn btn-secondary btn-sm" to={releaseLink} style={{ marginTop: 12 }}>
                  <ExternalLink size={13} /> {spec.release}
                </Link>
              )}
            </div>
            <div className="tiles as-list" style={{ minWidth: 'min(250px, 100%)', alignSelf: 'flex-start' }}>
              <div className="stat plain">
                <div className="stat-k">Files</div>
                <div className="stat-v">{data.fileCount}</div>
                <div className="stat-n">{bytes(data.totalBytes)}</div>
              </div>
              <div className="stat plain">
                <div className="stat-k">Folders</div>
                <div className="stat-v">{data.folderCount}</div>
                <div className="stat-n">tagged or named for it</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="stack-3">
        <div className="search-row">
          <div className="searchbar">
            <Search size={17} color="var(--ink-3)" />
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={`Search within ${data.name}…`}
              aria-label={`Search within ${data.name}`}
            />
            {text && (
              <button className="btn btn-ghost btn-icon" onClick={() => setText('')} aria-label="Clear"><X size={15} /></button>
            )}
          </div>
          <div className="search-row-actions">
            <SearchActions search={search} />
            <FiltersButton search={search} onOpen={() => setFiltersOpen(true)} />
          </div>
        </div>

        <SearchStatus search={search} />
        <SearchInventory search={search} />
        <SearchResults
          search={search}
          openAsset={openAsset}
          onOpen={(a) => setOpenAsset(a.assetId)}
          emptyBody={`No files about ${data.name} yet. Tag a file or a folder with it, and it shows up here.`}
          paginated={!search.grouped}
        />
        {!search.grouped && (
          <Pagination
            page={search.page}
            pageSize={search.pageSize}
            total={search.total}
            onPage={search.setPage}
            onPageSize={search.setPageSize}
            noun="file"
          />
        )}
      </div>

      {filtersOpen && (
        <FiltersDialog search={search} onClose={() => setFiltersOpen(false)} resetKey={params.toString()} />
      )}
      {openAsset && <AssetDrawer assetId={openAsset} onClose={() => setOpenAsset(null)} />}
    </div>
  );
}
