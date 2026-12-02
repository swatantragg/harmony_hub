import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  Search, ArrowRight, ExternalLink, Users as UsersIcon, Disc3, Share2, Clock,
  AlertTriangle, X, Inbox,
} from 'lucide-react';
import { api } from '../../lib/api';
import { Skeleton, useDebounced } from '../../components/ui';
import { Pagination } from '../../components/Pagination';
import { InfoTip, PageTitle } from '../../components/InfoTip';
import { AssetList } from '../assets/AssetCard';
import { AssetDrawer } from '../assets/AssetDrawer';
import { bytes, pluralise, relative } from '../../lib/format';
import { ACTION_COPY } from '../../lib/assetTypes';
import type { Dashboard as DashboardData } from '../../lib/types';
import { useSession } from '../../app/session';
import {
  FiltersDialog, SearchResults, SearchToolbar, useAssetSearch,
} from '../search/searchControls';

const QUICK_FILTERS = [
  { label: 'Master audio', to: '/?type=Master+Audio' },
  { label: 'Reels', to: '/?type=Reel+-+BTS%2FMV' },
  { label: 'Cover art', to: '/?family=Image' },
  { label: 'Added this month', to: '/?sort=newest' },
  { label: 'Needs checking', to: '/?availability=UNVERIFIED' },
  { label: 'Needs review', to: '/?review=pending' },
];

const ARTISTS_ON_HOME = 5;

export function Dashboard() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [openAsset, setOpenAsset] = useState<string | null>(params.get('asset'));
  // A link to a file — from the command bar or the sync history — opens its
  // drawer even when Home is already the page on screen.
  const linkedAsset = params.get('asset');
  useEffect(() => { if (linkedAsset) setOpenAsset(linkedAsset); }, [linkedAsset]);
  const { user } = useSession();
  const debounced = useDebounced(text, 300);

  const search = useAssetSearch(params, setParams);

  useEffect(() => {
    const next = new URLSearchParams(params);
    if (debounced.trim()) next.set('q', debounced.trim());
    else next.delete('q');
    next.delete('page');
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [debounced]);

  useEffect(() => {
    const fromUrl = params.get('q') ?? '';
    if (fromUrl !== debounced.trim()) setText(fromUrl);
  }, [params.get('q')]);

  const { data, isLoading } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api<DashboardData>('/dashboard'),
  });

  const clearSearch = () => {
    setText('');
    setParams(new URLSearchParams(), { replace: true });
  };

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const needsReview = data?.counts.needsReview ?? 0;
  const fromDrive = data?.counts.fromDrive;
  const fromDriveNew = (fromDrive?.newFiles ?? 0) + (fromDrive?.newFolders ?? 0);
  const fromDriveChanged = (fromDrive?.changedFiles ?? 0) + (fromDrive?.changedFolders ?? 0);
  const fromDriveTotal = fromDriveNew + fromDriveChanged;

  return (
    <div className="page stack-5">
      <section>
        <div className="eyebrow" style={{ marginBottom: 10 }}>
          {greeting}, {data?.greetingName ?? user?.name.split(' ')[0]}
        </div>
        <div style={{ marginBottom: 16 }}>
          <PageTitle
            title="What are you looking for?"
            label="About search"
            className="t-display"
            style={{ fontSize: 'clamp(30px, 4vw, 46px)' }}
            info={(
              <>
                <p>
                  Search returns individual files, not folders — by name, tag, song, artist, folder or ISRC.
                </p>
                <p>
                  Every file carries a badge saying whether it is genuinely in Google Drive right now. That
                  badge is the heart of GCloud.
                </p>
                <p>Signed in as {user?.role}. <Link to="/help">How GCloud works</Link> has a five-minute walkthrough.</p>
              </>
            )}
          />
        </div>

        <form onSubmit={(e) => e.preventDefault()} data-tour="search" style={{ maxWidth: 680 }}>
          <div className="searchbar lg">
            <Search size={20} color="var(--ink-3)" />
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Try “dil se reels”, a filename, an artist, or an ISRC"
              aria-label="Search the library"
            />
            {(text || search.isSearching) && (
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={clearSearch}
                aria-label="Clear the search"
              >
                <X size={16} />
              </button>
            )}
          </div>
        </form>

        <div style={{ marginTop: 12, maxWidth: search.isSearching ? undefined : 680 }}>
          <SearchToolbar
            search={search}
            onOpenFilters={() => setFiltersOpen(true)}
            showCount={search.isSearching}
          />
        </div>

        {!search.isSearching && (
          <div className="wrap-gap" style={{ marginTop: 14 }}>
            {QUICK_FILTERS.map((f) => (
              <Link key={f.label} className="chip" to={f.to}>{f.label}</Link>
            ))}
          </div>
        )}

      </section>

      {search.isSearching ? (
        <section className="stack-4">
          <SearchResults
            search={search}
            openAsset={openAsset}
            onOpen={(a) => setOpenAsset(a.assetId)}
            paginated={!search.grouped}
          />
          {/* Grouped results page inside each category, so there is nothing
              global to page through. */}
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
        </section>
      ) : (
        <>
          <section className="tiles as-list">
            <button className="stat" onClick={() => navigate('/?sort=newest')}>
              <div className="stat-k">Files</div>
              <div className="stat-v">{data?.counts.assets ?? '—'}</div>
              <div className="stat-n">{bytes(data?.health.totalBytes ?? 0)} in Google Drive</div>
            </button>
            <button className="stat" onClick={() => navigate('/artists')}>
              <div className="stat-k">Artists</div>
              <div className="stat-v">{data?.counts.artists ?? '—'}</div>
              <div className="stat-n"><UsersIcon size={11} style={{ verticalAlign: -1 }} /> across the roster</div>
            </button>
            <button className="stat" onClick={() => navigate('/songs')}>
              <div className="stat-k">Songs</div>
              <div className="stat-v">{data?.counts.songs ?? '—'}</div>
              <div className="stat-n"><Disc3 size={11} style={{ verticalAlign: -1 }} /> releases catalogued</div>
            </button>
            {data && data.counts.activeShares > 0 && (
              <button className="stat" onClick={() => navigate('/shares')}>
                <div className="stat-k">Live share links</div>
                <div className="stat-v indigo">{data.counts.activeShares}</div>
                <div className="stat-n"><Share2 size={11} style={{ verticalAlign: -1 }} /> out with partners</div>
              </button>
            )}
          </section>

          {needsReview > 0 && data?.canSeeStorage && (
            <section>
              <div className="note danger">
                <AlertTriangle size={15} />
                <div className="grow">
                  <b>{needsReview} {needsReview === 1 ? 'file needs' : 'files need'} review</b>
                </div>
                <Link className="btn btn-secondary btn-sm" to="/admin/storage?focus=review">Review</Link>
              </div>
            </section>
          )}

          {fromDriveTotal > 0 && (
            <section>
              <div className="note indigo">
                <Inbox size={15} />
                <div className="grow">
                  <b>
                    Google Drive:{' '}
                    {[
                      fromDriveNew ? `${pluralise(fromDriveNew, 'new item')} added` : null,
                      fromDriveChanged ? `${pluralise(fromDriveChanged, 'item')} renamed, moved or replaced` : null,
                    ].filter(Boolean).join(' and ')}.
                  </b>{' '}
                  <InfoTip label="Why review these" className="sm" size={12}>
                    <p>
                      The library has followed. What it cannot do is choose a type and tags — check them so
                      search keeps finding these. Each one is marked until somebody does.
                    </p>
                  </InfoTip>
                </div>
                <div className="row-tight" style={{ flexWrap: 'wrap' }}>
                  <Link className="btn btn-primary btn-sm" to="/review">Review {fromDriveTotal}</Link>
                </div>
              </div>
            </section>
          )}

          <section>
            <div className="spread" style={{ marginBottom: 14 }}>
              <h2 className="t-h2 row-tight"><Clock size={16} color="var(--ink-3)" /> Added recently</h2>
              <Link className="btn btn-ghost btn-sm" to="/?sort=newest">See all <ArrowRight size={13} /></Link>
            </div>
            {isLoading ? <Skeleton h={260} /> : (
              <AssetList
                assets={data?.recent ?? []}
                selectedId={openAsset}
                onOpen={(a) => setOpenAsset(a.assetId)}
              />
            )}
          </section>

          <section className="home-split">
            <div className="panel">
              <div className="panel-head">
                <span className="t-h3">Artists</span>
                <Link className="btn btn-ghost btn-sm" to="/artists">View all <ArrowRight size={13} /></Link>
              </div>
              <div>
                {data?.artists.slice(0, ARTISTS_ON_HOME).map((a) => (
                  <Link
                    key={a._id}
                    to={`/artists/${a._id}`}
                    className="nav-item"
                    style={{ borderRadius: 0, padding: '12px 18px', borderBottom: '1px solid var(--line)' }}
                  >
                    <span
                      style={{
                        width: 34, height: 34, borderRadius: 10, flex: 'none',
                        background: 'linear-gradient(135deg, var(--indigo-soft), var(--indigo-wash))',
                        color: 'var(--indigo-deep)', display: 'flex', alignItems: 'center',
                        justifyContent: 'center', fontWeight: 700, fontSize: 14.5,
                      }}
                    >
                      {a.name.slice(0, 2).toUpperCase()}
                    </span>
                    <span className="grow truncate" style={{ fontWeight: 600, color: 'var(--ink)', fontSize: 15.5 }}>
                      {a.name}
                    </span>
                    <span className="t-small" style={{ fontFamily: 'var(--mono)', fontSize: 14, flex: 'none' }}>
                      {pluralise(a.assetCount, 'file')}
                    </span>
                  </Link>
                ))}
              </div>
            </div>

            <div className="panel">
              <div className="panel-head"><span className="t-h3">Latest activity</span></div>
              <div className="panel-body stack-3">
                {data?.activity.map((e) => (
                  <div key={e._id} style={{ fontSize: 15 }}>
                    <b>{e.userName}</b> <span className="muted">{ACTION_COPY[e.action] ?? e.action.toLowerCase()}</span>
                    <div className="t-small truncate" title={e.label}>{e.label}</div>
                    <div className="t-small" style={{ fontSize: 13.5 }}>{relative(e.timestamp)}</div>
                  </div>
                ))}
                {data?.driveUrl && (
                  <a className="btn btn-secondary btn-sm btn-block" href={data.driveUrl} target="_blank" rel="noreferrer">
                    <ExternalLink size={14} /> Add files in Google Drive
                  </a>
                )}
              </div>
            </div>
          </section>
        </>
      )}

      {filtersOpen && (
        <FiltersDialog search={search} onClose={() => setFiltersOpen(false)} resetKey={params.toString()} />
      )}
      {openAsset && (
        <AssetDrawer
          assetId={openAsset}
          onClose={() => {
            setOpenAsset(null);
            if (params.has('asset')) {
              const next = new URLSearchParams(params);
              next.delete('asset');
              setParams(next, { replace: true });
            }
          }}
        />
      )}
    </div>
  );
}
