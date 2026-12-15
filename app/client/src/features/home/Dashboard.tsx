import { useEffect, useLayoutEffect, useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight, ExternalLink, Users as UsersIcon, Disc3, Share2, Clock,
  AlertTriangle, X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { Skeleton, useDebounced } from '../../components/ui';
import { Pagination } from '../../components/Pagination';
import { PageTitle } from '../../components/InfoTip';
import { AssetList } from '../assets/AssetCard';
import { AssetDrawer } from '../assets/AssetDrawer';
import { bytes, pluralise, relative } from '../../lib/format';
import { ACTION_COPY } from '../../lib/assetTypes';
import type { Dashboard as DashboardData } from '../../lib/types';
import { useSession } from '../../app/session';
import {
  FiltersButton, FiltersDialog, SearchActions, SearchResults, SearchStatus, useAssetSearch,
} from '../search/searchControls';
import { SearchInventory } from '../search/SearchInventory';
import { SEARCH_HINT, SuggestingSearchBox } from '../search/SearchSuggest';
import { useHomeSearch } from '../search/TopSearch';
import { SearchAnswers } from '../help/Answers';
import { ShareSelection } from '../shares/ShareSelection';

const ARTISTS_ON_HOME = 5;

export function Dashboard() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [openAsset, setOpenAsset] = useState<string | null>(params.get('asset'));
  // A link to a file — from the box at the top or the sync history — opens its
  // drawer even when Home is already the page on screen.
  const linkedAsset = params.get('asset');
  useEffect(() => { if (linkedAsset) setOpenAsset(linkedAsset); }, [linkedAsset]);
  const { user, can } = useSession();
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

  // The box at the top of the page is this same search while Home is open.
  useLayoutEffect(() => { useHomeSearch.setState({ box: { text, setText } }); }, [text]);
  useLayoutEffect(() => () => useHomeSearch.setState({ box: null }), []);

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
                  Search returns individual files, not folders — by name, tag, song, artist, folder, event or ISRC.
                </p>
                <p><b>Several things at once</b></p>
                <ul>
                  <li><b>and</b>, <b>+</b>, a comma <b>( , )</b> or <b>&amp;</b> — files with all of them: <i>Raju Singh and Sonu Nigam</i>, or <i>Raju Singh + Sonu Nigam + NMACC</i> for the two of them at that event.</li>
                  <li><b>or</b> or <b>|</b> — files with any of them: <i>Raju Singh | Sonu Nigam</i>.</li>
                  <li><b>"quotes"</b> — exactly that phrase: <i>"rock and roll"</i>.</li>
                  <li>They combine: <i>Raju Singh + reel or teaser</i> is Raju Singh’s reels, and every teaser. “And” is read first.</li>
                </ul>
                <p><b>Or ask</b> — <i>how do I export a timeline from Premiere?</i> The answer comes first, then any files.</p>
                <p>Plain words still work as before: <i>dil se reels</i> finds whatever matches any of them, best first. The line under the box says how a search was read.</p>
                <p>
                  Every file carries a badge saying whether it is genuinely in Google Drive right now. That
                  badge is the heart of GCloud.
                </p>
                <p>Signed in as {user?.role}. <Link to="/help">How GCloud works</Link> has a five-minute walkthrough.</p>
              </>
            )}
          />
        </div>

        {/* One line, the width of the page: the box, then what to do with what
            it finds — group, check against Drive, sort — and Filters last.
            Quick shortcuts used to sit under it; every one of them is a filter,
            so they live in Filters now. */}
        <div className="home-search">
          <form className="search-row" onSubmit={(e) => e.preventDefault()} data-tour="search">
            <SuggestingSearchBox
              text={text}
              setText={setText}
              placeholder={SEARCH_HINT}
              ariaLabel="Search the library"
              library="live"
              trailing={(text || search.isSearching) && (
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  onClick={clearSearch}
                  aria-label="Clear the search"
                >
                  <X size={16} />
                </button>
              )}
            />
            <div className="search-row-actions">
              <SearchActions search={search} size="md" />
              {search.isSearching && can('share:create') && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setSharing(true)}
                  disabled={search.total === 0 && !search.isLoading}
                  title="Pick folders and files from these results and send one link to all of them"
                >
                  <Share2 size={15} /> Share
                </button>
              )}
              <FiltersButton search={search} onOpen={() => setFiltersOpen(true)} />
            </div>
          </form>

          <SearchStatus search={search} showCount={search.isSearching} />
        </div>

      </section>

      {search.isSearching ? (
        <section className="stack-4">
          <SearchAnswers q={search.q} />
          {/* The shape of what was found — folders, kinds of file, what is
              missing — and then the files, a section per kind. */}
          {(search.q.trim() || search.activeCount > 0) && <SearchInventory search={search} />}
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
              <div className="stat-n"><UsersIcon size={11} style={{ verticalAlign: -1 }} /> artist tags and releases</div>
            </button>
            <button className="stat" onClick={() => navigate('/songs')}>
              <div className="stat-k">Songs</div>
              <div className="stat-v">{data?.counts.songs ?? '—'}</div>
              <div className="stat-n"><Disc3 size={11} style={{ verticalAlign: -1 }} /> song tags and releases</div>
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

      {sharing && <ShareSelection search={search} onClose={() => setSharing(false)} />}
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
