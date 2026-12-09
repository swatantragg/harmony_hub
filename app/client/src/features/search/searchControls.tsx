import { useEffect, useMemo, useState } from 'react';
import type { SetURLSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  X, SlidersHorizontal, ShieldCheck, Loader2, FileQuestion, ChevronDown, ArrowRight, Search,
  Music2, Film, Image as ImageIcon, FileText, Files, LayoutList, Rows3,
} from 'lucide-react';
import { api, qs } from '../../lib/api';
import { AssetList } from '../assets/AssetCard';
import {
  AvailabilityBadge, CardSkeletons, EmptyState, HelpTip, Modal, useToast,
} from '../../components/ui';
import { Select, pairs } from '../../components/Select';
import { DateField, fromISO, toISO } from '../../components/DateField';
import { pluralise } from '../../lib/format';
import { normaliseTag, useTagSections } from '../../lib/vocabulary';
import type {
  Asset, Availability, FacetValue, GroupedSearchResponse, ParsedQuery, SearchGroup, SearchResponse,
} from '../../lib/types';

export const FACETS: { key: string; label: string; hint?: string }[] = [
  { key: 'availability', label: 'Availability', hint: 'Whether the file is genuinely in storage right now' },
  { key: 'tags', label: 'Tags', hint: 'Typing a tag in the box above searches it too — this narrows to an exact tag' },
  { key: 'folder', label: 'Folder', hint: 'Folders group files in the catalogue; storage keeps each file separately' },
  { key: 'family', label: 'Family' },
  { key: 'type', label: 'Asset type' },
  {
    key: 'artistTag',
    label: 'Artist',
    hint: 'The artists the files are tagged with, and the artist of their release. Pick two and set “Several picked” to All of them to find files with both.',
  },
  { key: 'artist', label: 'Release artist' },
  { key: 'language', label: 'Language' },
  { key: 'mood', label: 'Mood' },
  { key: 'contentStage', label: 'Content stage', hint: 'Raw uploaded, cleaned / sorted, in editing, edited, final approved or published / used. “Not set” is the files nobody has given a stage yet.' },
  { key: 'year', label: 'Release year' },
  { key: 'review', label: 'New from Drive', hint: 'Added straight to Google Drive and not reviewed by anybody yet' },
];

const REVIEW_LABEL: Record<string, string> = { pending: 'New — needs review' };

const FILTER_TABS: { id: string; label: string; facets: string[] }[] = [
  { id: 'assets', label: 'Assets', facets: ['family', 'type', 'contentStage'] },
  // Not a list of values: a range of days, picked on a calendar.
  { id: 'shoot', label: 'Shoot date', facets: [] },
  { id: 'tags', label: 'Tags', facets: ['tags'] },
  { id: 'availability', label: 'Availability', facets: ['availability', 'review'] },
  { id: 'folders', label: 'Folders', facets: ['folder'] },
  { id: 'people', label: 'Artists', facets: ['artistTag'] },
  { id: 'release', label: 'Release', facets: ['language', 'mood', 'year'] },
];

const SORTS = [
  ['relevance', 'Best match'],
  ['newest', 'Date added — newest first'],
  ['oldest', 'Date added — oldest first'],
  ['updated', 'Last updated — newest first'],
  ['updatedOldest', 'Last updated — oldest first'],
  ['name', 'Name — A to Z'],
  ['nameDesc', 'Name — Z to A'],
  ['largest', 'Size — largest first'],
  ['smallest', 'Size — smallest first'],
] as const;

const PARAM: Record<string, string> = { artist: 'artistId', folder: 'folderId' };
const paramFor = (key: string) => PARAM[key] ?? key;

const COLLAPSED = 8;

/** How the values of every filter field are arranged. */
export type FacetOrder = 'count' | 'az' | 'za';
const FACET_ORDERS: { value: FacetOrder; label: string; title: string }[] = [
  { value: 'count', label: 'Most files', title: 'The values on the most files first' },
  { value: 'az', label: 'A–Z', title: 'Alphabetical, A to Z' },
  { value: 'za', label: 'Z–A', title: 'Alphabetical, Z to A' },
];
const ORDER_KEY = 'gcloud.facet-order';
/** The fields where a file can have several values, so "all of them" means something. */
const MULTI_MATCH = ['tags', 'artistTag'];
const readOrder = (): FacetOrder => {
  try {
    const raw = localStorage.getItem(ORDER_KEY);
    return raw === 'az' || raw === 'za' || raw === 'count' ? raw : 'count';
  } catch { return 'count'; }
};
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Remembered on this device, like the folder arrangement. */
export function useFacetOrder(): [FacetOrder, (o: FacetOrder) => void] {
  const [order, setOrder] = useState<FacetOrder>(readOrder);
  const set = (o: FacetOrder) => {
    setOrder(o);
    try { localStorage.setItem(ORDER_KEY, o); } catch { /* private mode */ }
  };
  return [order, set];
}

/** The values of one field in the chosen order. The server sends them most files first. */
export function arrangeFacet(values: FacetValue[], order: FacetOrder, label: (v: string) => string = (v) => v) {
  if (order === 'count') return values;
  const sorted = [...values].sort((a, b) => collator.compare(label(String(a.value)), label(String(b.value))));
  return order === 'za' ? sorted.reverse() : sorted;
}

/** How many files each category shows before it offers to open in full. */
const PER_SECTION = 12;

const SECTION_ICON: Record<string, typeof Music2> = {
  Audio: Music2, Video: Film, Image: ImageIcon, Document: FileText, Other: Files,
};


export interface AssetSearch {
  data: SearchResponse | undefined;
  /** Only fetched while `grouped` is on. */
  groups: GroupedSearchResponse | undefined;
  groupsLoading: boolean;
  /** Whether grouping by category is possible here at all. */
  canGroup: boolean;
  /** Whether it is on right now. */
  grouped: boolean;
  setGrouped: (on: boolean) => void;
  /** Facet counts for whichever view is on screen. */
  facets: Record<string, FacetValue[]>;
  /** The files on screen right now, flat, whichever view produced them. */
  visible: Asset[];
  isLoading: boolean;
  isFetching: boolean;
  selected: Record<string, string[]>;
  activeCount: number;
  isSearching: boolean;
  q: string;
  sort: string;
  page: number;
  pageSize: number;
  total: number;
  toggle: (key: string, value: string) => void;
  clearAll: () => void;
  setSort: (value: string) => void;
  setPage: (page: number) => void;
  setPageSize: (size: number) => void;
  nextPage: () => void;
  resolve: (key: string, name: string) => string;
  /** Several picked in one of tags or artists: files with all of them, not any. */
  matchAll: boolean;
  setMatchAll: (on: boolean) => void;
  /** How a search with operators was read; null for plain words. */
  parsed: ParsedQuery | null;
  /** The shoot-date range, as YYYY-MM-DD days; '' for an open end. */
  shotFrom: string;
  shotTo: string;
  setShootRange: (from: string, to: string) => void;
  /** Fixed by the page, not by the person: an artist's name on their page, say. */
  pinned: Record<string, string>;
}

/**
 * What a search finds by, without paging or sorting: the words, the filters
 * and whatever the page pins. The content inventory and the share picker ask
 * with it, so they cover exactly what the results do.
 */
export function searchScope(search: Pick<AssetSearch, 'q' | 'selected' | 'matchAll' | 'shotFrom' | 'shotTo' | 'pinned'>) {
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
}

/** A YYYY-MM-DD day from the address, or '' when it is not one. */
const validDay = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && fromISO(v) ? v : '');

export function useAssetSearch(
  params: URLSearchParams,
  setParams: SetURLSearchParams,
  {
    pinned = {}, defaultPageSize = 48,
  }: { pinned?: Record<string, string>; defaultPageSize?: number } = {},
): AssetSearch {
  const pinnedKeys = Object.keys(pinned);

  const selected = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const { key } of FACETS) {
      const raw = params.get(paramFor(key));
      out[key] = raw ? raw.split(',') : [];
    }
    return out;
  }, [params]);

  // The shoot-date range counts as one filter, whether one end is set or both.
  const shotFrom = validDay(params.get('shotFrom'));
  const shotTo = validDay(params.get('shotTo'));
  const activeCount = FACETS
    .filter(({ key }) => !pinnedKeys.includes(paramFor(key)))
    .reduce((n, { key }) => n + selected[key].length, 0)
    + (shotFrom || shotTo ? 1 : 0);

  const q = params.get('q') ?? '';
  const sort = params.get('sort') ?? (q ? 'relevance' : 'newest');

  const page = Math.max(1, Number(params.get('page')) || 1);
  const rawSize = params.get('size');
  const pageSize = rawSize == null ? defaultPageSize : Math.max(0, Number(rawSize) || 0);

  const query = useMemo(() => ({
    q,
    availability: selected.availability, family: selected.family, type: selected.type,
    artistId: selected.artist, artistTag: selected.artistTag, language: selected.language, mood: selected.mood,
    tags: selected.tags, contentStage: selected.contentStage, year: selected.year,
    shotFrom: shotFrom || undefined, shotTo: shotTo || undefined,
    folderId: selected.folder,
    review: selected.review,
    match: params.get('match') === 'all' ? 'all' : undefined,
    sort,
    page,
    limit: pageSize === 0 ? 5000 : pageSize,
    ...pinned,
  }), [params, selected, q, sort, page, pageSize, JSON.stringify(pinned)]);

  // Grouping only earns its place when there is a term to group and no family
  // has already been picked — a single-family search would be one section.
  // An artist's, song's or event's page (`about`) is grouped like a search for it.
  const canGroup = (Boolean(q.trim()) || Boolean(pinned.about)) && selected.family.length === 0 && !('family' in pinned);
  const grouped = canGroup && params.get('view') !== 'list';

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['search', query],
    queryFn: () => api<SearchResponse>(`/search${qs(query as Record<string, unknown>)}`),
    placeholderData: (prev) => prev,
    // The flat list is what the grouped view's "see all" falls back to, so it
    // is still worth having warm — but not worth fetching twice over.
    enabled: !grouped,
  });

  const groupQuery = useMemo(() => {
    const { page: _page, limit: _limit, ...rest } = query;
    return { ...rest, perSection: PER_SECTION };
  }, [query]);

  const { data: groups, isLoading: groupsLoading } = useQuery({
    queryKey: ['search-grouped', groupQuery],
    queryFn: () => api<GroupedSearchResponse>(`/search/grouped${qs(groupQuery as Record<string, unknown>)}`),
    placeholderData: (prev) => prev,
    enabled: grouped,
  });

  const setGrouped = (on: boolean) => {
    const next = new URLSearchParams(params);
    if (on) next.delete('view');
    else next.set('view', 'list');
    next.delete('page');
    setParams(next);
  };

  // Names come back in whichever shape is on screen, so both are read.
  const onScreen = useMemo(
    () => (grouped ? (groups?.groups ?? []).flatMap((g) => g.data) : data?.data ?? []),
    [grouped, groups, data],
  );

  const artistIdByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of onScreen) if (a.artistName && a.artistId) map.set(a.artistName, a.artistId);
    return map;
  }, [onScreen]);

  const folderIdByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of onScreen) if (a.folderName && a.folderId) map.set(a.folderName, a.folderId);
    return map;
  }, [onScreen]);

  const resolve = (key: string, name: string) =>
    key === 'artist' ? artistIdByName.get(name) ?? name
      : key === 'folder' ? folderIdByName.get(name) ?? name
        : name;

  const toggle = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    const current = selected[key];
    const updated = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
    if (updated.length) next.set(paramFor(key), updated.join(','));
    else next.delete(paramFor(key));
    next.delete('page');
    setParams(next);
  };

  const matchAll = params.get('match') === 'all';
  const setMatchAll = (on: boolean) => {
    const next = new URLSearchParams(params);
    if (on) next.set('match', 'all');
    else next.delete('match');
    next.delete('page');
    setParams(next);
  };

  // The filters go; how several in one field combine is a way of working, so it stays.
  const clearAll = () => {
    const next = new URLSearchParams();
    if (q) next.set('q', q);
    if (matchAll) next.set('match', 'all');
    if (rawSize != null) next.set('size', rawSize);
    for (const [key, value] of Object.entries(pinned)) next.set(key, value);
    setParams(next);
  };

  const setSort = (value: string) => {
    const next = new URLSearchParams(params);
    next.set('sort', value);
    next.delete('page');
    setParams(next);
  };

  const setPage = (n: number) => {
    const next = new URLSearchParams(params);
    if (n <= 1) next.delete('page');
    else next.set('page', String(n));
    setParams(next);
  };

  const setPageSize = (size: number) => {
    const next = new URLSearchParams(params);
    next.set('size', String(size));
    next.delete('page');
    setParams(next);
  };

  const nextPage = () => setPage(page + 1);

  const setShootRange = (from: string, to: string) => {
    const next = new URLSearchParams(params);
    // Picked the wrong way round is still the range somebody meant.
    const [a, b] = from && to && from > to ? [to, from] : [from, to];
    if (a) next.set('shotFrom', a); else next.delete('shotFrom');
    if (b) next.set('shotTo', b); else next.delete('shotTo');
    next.delete('page');
    setParams(next);
  };

  return {
    data,
    groups,
    groupsLoading,
    canGroup,
    grouped,
    setGrouped,
    facets: (grouped ? groups?.facets : data?.facets) ?? {},
    visible: onScreen,
    isLoading: grouped ? groupsLoading : isLoading,
    isFetching,
    selected,
    activeCount,
    isSearching: Boolean(q.trim()) || activeCount > 0 || params.has('sort') || params.has('page'),
    q,
    sort,
    page,
    pageSize,
    total: (grouped ? groups?.total : data?.total) ?? 0,
    setPage,
    setPageSize,
    toggle,
    clearAll,
    setSort,
    nextPage,
    resolve,
    matchAll,
    setMatchAll,
    parsed: (grouped ? groups?.parsed : data?.parsed) ?? null,
    shotFrom,
    shotTo,
    setShootRange,
    pinned,
  };
}


/**
 * Filters, beside the search box it narrows. It sits at the right-hand end of
 * the search bar's row rather than in the toolbar below, so the box and what
 * refines it read as one control.
 */
export function FiltersButton({
  search, onOpen, className = '',
}: { search: AssetSearch; onOpen: () => void; className?: string }) {
  const { activeCount } = search;
  return (
    <button
      type="button"
      className={`btn ${activeCount > 0 ? 'btn-primary' : 'btn-secondary'} filters-btn ${className}`}
      onClick={onOpen}
      aria-label={activeCount > 0 ? `Filters, ${activeCount} on` : 'Filters'}
    >
      <SlidersHorizontal size={15} />
      <span>Filters</span>
      {activeCount > 0 && <span className="filters-btn-count">{activeCount}</span>}
    </button>
  );
}

/**
 * Count of what matched, and the way to clear the filters — the left-hand end
 * of the line under a search box.
 */
export function SearchStatus({
  search, showCount = true, countNoun = 'file',
}: { search: AssetSearch; showCount?: boolean; countNoun?: string }) {
  const { isLoading, isFetching, activeCount, clearAll, total } = search;
  if (!(showCount || activeCount > 0 || search.parsed || (isFetching && !isLoading))) return null;
  return (
    <div className="row-tight search-status" style={{ flexWrap: 'wrap' }}>
      {showCount && (
        <span className="t-h3">
          {isLoading ? 'Searching…' : `${total} ${total === 1 ? countNoun : `${countNoun}s`}`}
        </span>
      )}
      {activeCount > 0 && (
        <button className="btn btn-ghost btn-sm" onClick={clearAll}>
          <X size={13} /> Clear {activeCount} filter{activeCount > 1 ? 's' : ''}
        </button>
      )}
      {(search.shotFrom || search.shotTo) && (
        <span className="query-part" title="Shoot-date range — change it in Filters">
          {describeShootRange(search.shotFrom, search.shotTo)}
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            style={{ minWidth: 18, minHeight: 18, padding: 0, marginLeft: 4 }}
            onClick={() => search.setShootRange('', '')}
            aria-label="Clear the shoot-date range"
          >
            <X size={11} />
          </button>
        </span>
      )}
      {search.parsed && <QueryReadBack parsed={search.parsed} />}
      {isFetching && !isLoading && <Loader2 size={14} color="var(--ink-3)" />}
    </div>
  );
}

/**
 * Says back how a search with "and", "or" or quotes was read, so
 * "raju singh + sonu nigam | event" is seen to mean what was meant.
 */
function QueryReadBack({ parsed }: { parsed: ParsedQuery }) {
  return (
    <span className="query-read" aria-label="How the search was read">
      <span className="t-small">with</span>
      {parsed.groups.map((group, g) => (
        <span key={g} className="query-group">
          {g > 0 && <span className="query-op or">or</span>}
          {group.map((part, i) => (
            <span key={`${g}-${i}`} className="query-part-wrap">
              {i > 0 && <span className="query-op">and</span>}
              <span className="query-part">{part}</span>
            </span>
          ))}
        </span>
      ))}
    </span>
  );
}

/**
 * What can be done with the results: group them, check them against Drive,
 * sort them. Sits beside the search box on Home, in the toolbar elsewhere.
 */
export function SearchActions({
  search, size = 'sm',
}: { search: AssetSearch; size?: 'sm' | 'md' }) {
  const { sort, setSort, visible, canGroup, grouped, setGrouped } = search;
  const qc = useQueryClient();
  const toast = useToast();
  const btn = size === 'sm' ? 'btn btn-secondary btn-sm' : 'btn btn-secondary';
  const icon = size === 'sm' ? 13 : 15;

  // A live check, against Google Drive itself, of every file on screen: is it
  // still there, out of the bin, the same size and contents the catalogue
  // says? The answer is what each file's availability badge shows. Drive is
  // edited by hand, so a badge can be out of date until somebody asks.
  const verifyPage = useMutation({
    mutationFn: () =>
      api<{ summary: Record<string, number> }>('/assets/verify-batch', {
        method: 'POST',
        body: { assetIds: visible.map((a) => a.assetId) },
      }),
    onSuccess: (r) => {
      qc.invalidateQueries();
      const bad = (r.summary.missing ?? 0) + (r.summary.mismatch ?? 0);
      toast({
        kind: bad ? 'warn' : 'ok',
        title: bad ? `${pluralise(bad, 'file needs', 'files need')} attention` : 'All checked — everything is where it should be',
        body: `${r.summary.available ?? 0} available · ${r.summary.archived ?? 0} archived · ${r.summary.missing ?? 0} missing · ${r.summary.mismatch ?? 0} mismatched`,
      });
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not check these files', body: e.message }),
  });

  return (
    <>
      {canGroup && (
        <button
          className={btn}
          onClick={() => setGrouped(!grouped)}
          title={grouped
            ? 'Show one ranked list instead of a section per category'
            : 'Group the results into songs, videos, images and documents'}
          aria-pressed={grouped}
        >
          {grouped ? <LayoutList size={icon} /> : <Rows3 size={icon} />}
          {grouped ? 'One list' : 'By category'}
        </button>
      )}

      <button
        className={btn}
        disabled={verifyPage.isPending || visible.length === 0}
        onClick={() => verifyPage.mutate()}
        title={`Checks each of the ${visible.length} files on screen in Google Drive right now — still there, not in the bin, same size and contents — and updates its availability badge. Reads details only; nothing is downloaded or changed.`}
      >
        {verifyPage.isPending ? <Loader2 size={icon} className="spin" /> : <ShieldCheck size={icon} />}
        Verify {visible.length} in Drive
      </button>

      <Select
        style={{ width: 'auto' }}
        className={size === 'md' ? 'select-md' : ''}
        value={sort}
        onChange={setSort}
        options={pairs(SORTS)}
        ariaLabel="Sort results"
        keepOrder
      />
    </>
  );
}

export function SearchToolbar({
  search, onOpenFilters, showCount = true, countNoun = 'file', showFilters = true,
}: {
  search: AssetSearch;
  onOpenFilters?: () => void;
  showCount?: boolean;
  countNoun?: string;
  /** Off where the Filters button already sits beside the search box. */
  showFilters?: boolean;
}) {
  const { activeCount } = search;
  return (
    <div className="spread search-toolbar" style={{ flexWrap: 'wrap', gap: 10 }}>
      <SearchStatus search={search} showCount={showCount} countNoun={countNoun} />

      <div className="toolbar">
        <SearchActions search={search} />
        {showFilters && onOpenFilters && (
          <button
            className={activeCount > 0 ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}
            onClick={onOpenFilters}
          >
            <SlidersHorizontal size={13} /> Filters{activeCount > 0 ? ` · ${activeCount}` : ''}
          </button>
        )}
      </div>
    </div>
  );
}


/**
 * One category of a grouped search.
 *
 * The count in the header is the real total, not what is shown: the point of
 * the section is to answer "how much audio is there for this name" before you
 * decide to look at it. Opening the section in full is the family filter,
 * which is also what a page refresh will restore.
 */
function SearchSection({
  group, openAsset, onOpen, onOpenFull,
}: {
  group: SearchGroup;
  openAsset: string | null;
  onOpen: (asset: Asset) => void;
  onOpenFull: (group: SearchGroup) => void;
}) {
  const Icon = SECTION_ICON[group.key] ?? Files;
  const hidden = group.total - group.data.length;

  return (
    <section className="search-section">
      <div className="spread" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
        <h2 className="t-h2 row-tight">
          <span
            data-family={group.key}
            className="search-section-icon"
            aria-hidden
          >
            <Icon size={14} />
          </span>
          {group.label}
          <span className="badge-count" style={{ marginLeft: 2 }}>{group.total}</span>
        </h2>
        {hidden > 0 && group.filterable && (
          <button className="btn btn-ghost btn-sm" onClick={() => onOpenFull(group)}>
            See all {group.total} <ArrowRight size={13} />
          </button>
        )}
      </div>

      <AssetList assets={group.data} selectedId={openAsset} onOpen={onOpen} />

      {hidden > 0 && (
        <div className="t-small" style={{ marginTop: 8 }}>
          {group.filterable
            ? <>{hidden} more in this category.</>
            : <>{hidden} more here — narrow the search to see them.</>}
        </div>
      )}
    </section>
  );
}

export function SearchResults({
  search, openAsset, onOpen, emptyBody, paginated = false,
}: {
  search: AssetSearch;
  openAsset: string | null;
  onOpen: (asset: Asset) => void;
  emptyBody?: string;
  paginated?: boolean;
}) {
  const {
    data, isLoading, activeCount, clearAll, nextPage, grouped, groups, toggle,
  } = search;

  if (isLoading) return <CardSkeletons n={12} />;

  if (grouped) {
    const sections = groups?.groups ?? [];
    if (sections.length === 0) {
      return (
        <EmptyState
          icon={<FileQuestion size={26} />}
          title="Nothing matched"
          body={
            activeCount > 0
              ? 'Try removing a filter — the counts beside each option show how many files would remain.'
              : emptyBody ?? 'Search by filename, song, artist, tag or ISRC. Partial words work too.'
          }
          action={activeCount > 0 ? <button className="btn btn-primary" onClick={clearAll}>Clear filters</button> : undefined}
        />
      );
    }
    return (
      <div className="stack-5">
        {sections.map((group) => (
          <SearchSection
            key={group.key}
            group={group}
            openAsset={openAsset}
            onOpen={onOpen}
            onOpenFull={(g) => toggle('family', g.key)}
          />
        ))}
      </div>
    );
  }

  if ((data?.data.length ?? 0) === 0) {
    return (
      <EmptyState
        icon={<FileQuestion size={26} />}
        title="Nothing matched"
        body={
          activeCount > 0
            ? 'Try removing a filter — the counts beside each option show how many files would remain.'
            : emptyBody ?? 'Search by filename, song, artist, tag or ISRC. Partial words work too.'
        }
        action={activeCount > 0 ? <button className="btn btn-primary" onClick={clearAll}>Clear filters</button> : undefined}
      />
    );
  }

  return (
    <>
      <AssetList assets={data!.data} selectedId={openAsset} onOpen={onOpen} />

      {!paginated && data && data.hasMore && (
        <div style={{ textAlign: 'center', marginTop: 22 }}>
          <button className="btn btn-secondary" onClick={nextPage}>
            Show more — {data.total - data.page * data.limit} remaining
          </button>
        </div>
      )}
    </>
  );
}


function FacetGroup({
  facetKey, label, hint, values: raw, selected, resolve, onToggle, resetKey, order,
}: {
  facetKey: string;
  label: string;
  hint?: string;
  values: FacetValue[];
  selected: string[];
  resolve: (name: string) => string;
  onToggle: (value: string) => void;
  resetKey: string;
  order: FacetOrder;
}) {
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState('');

  useEffect(() => { setFilter(''); }, [resetKey]);

  const display = (name: string) => (facetKey === 'review' ? REVIEW_LABEL[name] ?? name : name);
  const values = useMemo(() => arrangeFacet(raw, order, display), [raw, order, facetKey]);

  const isOn = (f: FacetValue) => selected.includes(resolve(String(f.value)));

  const matching = filter.trim()
    ? values.filter((f) => String(f.value).toLowerCase().includes(filter.trim().toLowerCase()))
    : values;

  const show = new Set<string>();
  for (const f of (expanded || filter.trim() ? matching : matching.slice(0, COLLAPSED))) {
    show.add(String(f.value));
  }
  for (const f of values) if (isOn(f)) show.add(String(f.value));
  const visible = values.filter((f) => show.has(String(f.value)));

  if (values.length === 0) return null;

  const hiddenCount = matching.filter((f) => !show.has(String(f.value))).length;

  return (
    <div>
      <div className="row-tight" style={{ marginBottom: 8 }}>
        <span className="eyebrow">{label}</span>
        {hint && <HelpTip text={hint} />}
      </div>

      {/* There whenever some values are out of sight: a tag put on one file
          has a count of one and sorts behind the first eight. */}
      {values.length > COLLAPSED && (
        <div className="facet-search">
          <Search size={14} color="var(--ink-3)" aria-hidden />
          <input
            className="input"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={`Search ${label.toLowerCase()}…`}
            aria-label={`Search ${label}`}
          />
          {filter && (
            <button type="button" className="btn btn-ghost btn-icon" onClick={() => setFilter('')} aria-label={`Clear the ${label} search`}>
              <X size={13} />
            </button>
          )}
        </div>
      )}

      <div className="facet-chips">
        {visible.map((f) => {
          const name = String(f.value);
          const value = resolve(name);
          const on = selected.includes(value);
          return (
            <button
              key={name}
              className={`facet-chip ${on ? 'on' : ''}`}
              onClick={() => onToggle(value)}
              aria-pressed={on}
              title={name}
            >
              {facetKey === 'availability' ? (
                <AvailabilityBadge status={name as Availability} />
              ) : (
                <span className="facet-chip-name">{display(name)}</span>
              )}
              <span className="facet-chip-count">{f.count}</span>
            </button>
          );
        })}

        {filter.trim() && matching.length === 0 && (
          <div className="t-small">
            Nothing matches “{filter.trim()}”.{visible.length > 0 && ' Selected values stay listed.'}
          </div>
        )}
      </div>

      {(hiddenCount > 0 || expanded) && (
        <button
          className="btn btn-ghost btn-sm"
          style={{ padding: '4px 8px', marginTop: 4 }}
          onClick={() => { setExpanded((v) => !v); setFilter(''); }}
        >
          {expanded
            ? 'Show fewer'
            : <>Show all {values.length} <ChevronDown size={12} /></>}
        </button>
      )}
    </div>
  );
}

/** Days as "4 Dec 2026". */
const readableDay = (iso: string) => fromISO(iso)?.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) ?? iso;

/** "Shot 1 Nov 2026 – 30 Nov 2026", "Shot on or after 1 Nov 2026"… */
export function describeShootRange(from: string, to: string) {
  if (from && to) return from === to ? `Shot on ${readableDay(from)}` : `Shot ${readableDay(from)} – ${readableDay(to)}`;
  if (from) return `Shot on or after ${readableDay(from)}`;
  if (to) return `Shot on or before ${readableDay(to)}`;
  return '';
}

/**
 * The shoot-date tab of Filters: a range of days, each end picked on a
 * calendar and either one left open. Only files with a shoot date in the
 * range are shown — set one in a file's Edit details.
 */
function ShootRange({ search }: { search: AssetSearch }) {
  const { shotFrom, shotTo, setShootRange } = search;
  const today = new Date();
  const presets: { label: string; from: string; to: string }[] = [
    { label: 'Last 7 days', from: toISO(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6)), to: toISO(today) },
    { label: 'Last 30 days', from: toISO(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29)), to: toISO(today) },
    { label: 'This month', from: toISO(new Date(today.getFullYear(), today.getMonth(), 1)), to: toISO(today) },
    { label: 'Last month', from: toISO(new Date(today.getFullYear(), today.getMonth() - 1, 1)), to: toISO(new Date(today.getFullYear(), today.getMonth(), 0)) },
    { label: 'This year', from: `${today.getFullYear()}-01-01`, to: toISO(today) },
  ];
  return (
    <div className="stack-3">
      <div className="row-tight">
        <span className="eyebrow">Shoot date</span>
        <HelpTip text="Files whose shoot date falls in this range, both days included. Leave an end open for “on or after” or “on or before”. A file with no shoot date is left out while a range is set." />
      </div>
      <div className="date-range">
        <DateField
          value={shotFrom}
          onChange={(v) => setShootRange(v, shotTo)}
          max={shotTo || undefined}
          ariaLabel="Shot from"
          placeholder="From — any day"
        />
        <span className="t-small">to</span>
        <DateField
          value={shotTo}
          onChange={(v) => setShootRange(shotFrom, v)}
          min={shotFrom || undefined}
          ariaLabel="Shot until"
          placeholder="To — any day"
        />
        {(shotFrom || shotTo) && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShootRange('', '')}>
            <X size={13} /> Clear dates
          </button>
        )}
      </div>
      <div className="date-presets" role="group" aria-label="Quick ranges">
        {presets.map((p) => {
          const on = shotFrom === p.from && shotTo === p.to;
          return (
            <button
              key={p.label}
              type="button"
              className={`facet-chip ${on ? 'on' : ''}`}
              aria-pressed={on}
              onClick={() => (on ? setShootRange('', '') : setShootRange(p.from, p.to))}
            >
              <span className="facet-chip-name">{p.label}</span>
            </button>
          );
        })}
      </div>
      {(shotFrom || shotTo) && <div className="t-small">{describeShootRange(shotFrom, shotTo)} · {search.total} {search.total === 1 ? 'file' : 'files'}</div>}
    </div>
  );
}

export function FiltersDialog({
  search, onClose, hide = [], resetKey,
}: {
  search: AssetSearch;
  onClose: () => void;
  hide?: string[];
  resetKey: string;
}) {
  const {
    facets, total, selected, activeCount, toggle, clearAll, resolve, matchAll, setMatchAll,
  } = search;
  const [order, setOrder] = useFacetOrder();

  // Tags, one field per category — Song, Artist, Event, Mood and the rest —
  // rather than one list of hundreds mixing all of them. The categories are
  // the ones the tag picker files tags into; anything else is Custom.
  const { data: sections } = useTagSections();
  const tagGroups = useMemo(() => {
    const values = facets.tags ?? [];
    if (!sections?.length) return [{ group: 'Tags', values }];
    const groupOf = new Map<string, string>();
    for (const sec of sections) for (const name of sec.names) {
      const key = normaliseTag(name);
      if (!groupOf.has(key)) groupOf.set(key, sec.group);
    }
    // Artist tags are the Artist field, on the Artists tab.
    const groupOrder = [...sections.map((sec) => sec.group).filter((g) => g !== 'Custom' && g !== 'Artist'), 'Custom'];
    const buckets = new Map<string, FacetValue[]>(groupOrder.map((g) => [g, []]));
    for (const v of values) {
      const group = groupOf.get(normaliseTag(String(v.value))) ?? 'Custom';
      if (group === 'Artist') continue;
      (buckets.get(group) ?? buckets.get('Custom')!).push(v);
    }
    return groupOrder.map((group) => ({ group: `${group} tags`, values: buckets.get(group) ?? [] }))
      .filter((g) => g.values.length > 0);
  }, [facets.tags, sections]);

  const tabs = FILTER_TABS
    .map((tab) => ({ ...tab, facets: tab.facets.filter((f) => !hide.includes(f)) }))
    .filter((tab) => tab.facets.length > 0 || (tab.id === 'shoot' && !hide.includes('shoot')));
  const [tab, setTab] = useState(tabs[0]?.id ?? '');

  const active = tabs.find((t) => t.id === tab) ?? tabs[0];

  return (
    <Modal
      title="Filters"
      subtitle={activeCount > 0 ? `${pluralise(activeCount, 'filter')} on · ${total} files match` : `${total} files`}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" disabled={activeCount === 0} onClick={clearAll}>
            <X size={14} /> Clear all
          </button>
          <button className="btn btn-primary" onClick={onClose}>
            Show {total} {total === 1 ? 'file' : 'files'}
          </button>
        </>
      }
    >
      <div className="tabs" style={{ marginBottom: 14 }}>
        {tabs.map((t) => {
          const count = t.id === 'shoot'
            ? (search.shotFrom || search.shotTo ? 1 : 0)
            : t.facets.reduce((n, key) => n + (selected[key]?.length ?? 0), 0);
          return (
            <button key={t.id} className={`tab ${active?.id === t.id ? 'on' : ''}`} onClick={() => setTab(t.id)}>
              {t.label}
              {count > 0 && <span className="badge-count" style={{ marginLeft: 7 }}>{count}</span>}
            </button>
          );
        })}
      </div>

      {active?.id === 'shoot' && <ShootRange search={search} />}

      {active?.id !== 'shoot' && (<>
      <div className="facet-arrange">
        <span className="eyebrow">Arrange</span>
        <div className="seg" role="radiogroup" aria-label="Arrange every field">
          {FACET_ORDERS.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={order === o.value}
              className={order === o.value ? 'on' : ''}
              title={o.title}
              onClick={() => setOrder(o.value)}
            >
              {o.label}
            </button>
          ))}
        </div>
        {(active?.facets ?? []).some((k) => MULTI_MATCH.includes(k)) && (
          <>
            <span className="eyebrow facet-arrange-gap">Several picked</span>
            <div className="seg" role="radiogroup" aria-label="When several are picked in one field">
              <button
                type="button"
                role="radio"
                aria-checked={!matchAll}
                className={!matchAll ? 'on' : ''}
                onClick={() => setMatchAll(false)}
                title="Files with any of the picked values"
              >
                Any of them
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={matchAll}
                className={matchAll ? 'on' : ''}
                onClick={() => setMatchAll(true)}
                title="Only files with every picked value — two artists together, say"
              >
                All of them
              </button>
            </div>
          </>
        )}
      </div>

      <div className="facet-grid">
        {(active?.facets ?? []).flatMap((key) => {
          const facet = FACETS.find((f) => f.key === key)!;
          const groups = key === 'tags' ? tagGroups : [{ group: facet.label, values: facets[key] ?? [] }];
          return groups.map((g) => (
            <FacetGroup
              key={`${key}:${g.group}`}
              facetKey={key}
              label={g.group}
              hint={key === 'tags' && groups.length > 1 ? undefined : facet.hint}
              values={g.values}
              selected={selected[key] ?? []}
              resolve={(name) => resolve(key, name)}
              onToggle={(value) => toggle(key, value)}
              resetKey={resetKey}
              order={order}
            />
          ));
        })}
        {(active?.facets ?? []).every((key) => (facets[key] ?? []).length === 0) && (
          <div className="t-small">Nothing here to filter on for the current results.</div>
        )}
      </div>
      </>)}
    </Modal>
  );
}
