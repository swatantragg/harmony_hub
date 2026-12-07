import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { Select } from './Select';

export const PAGE_SIZES = [50, 100, 200, 250, 0] as const;
/** For lists of cards or fat rows, where fifty is already a long scroll. */
export const LIST_PAGE_SIZES = [12, 24, 48, 96, 0] as const;
export const ALL_ROWS = 0;

const sizeLabel = (n: number) => (n === ALL_ROWS ? 'All rows' : `${n} rows`);

/**
 * Paging for a set the client already holds in full.
 *
 * Screens that fetch everything in one request — folders, songs, links, people,
 * duplicate groups — only need slicing, not another round trip. Anything
 * fetched page by page (search) keeps doing that and uses <Pagination/> on its
 * own state instead.
 *
 * `resetKey` is whatever identifies the current filter or tab: when it changes
 * the view jumps back to page one, because page seven of a different list is
 * meaningless. When the set merely shrinks, the page is clamped instead.
 */
export function usePaged<T>(
  rows: T[],
  { initialSize = 24, resetKey = '' }: { initialSize?: number; resetKey?: string } = {},
) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(initialSize);

  const total = rows.length;
  const pages = pageSize === ALL_ROWS ? 1 : Math.max(1, Math.ceil(total / pageSize));

  useEffect(() => { setPage(1); }, [resetKey]);
  useEffect(() => { if (page > pages) setPage(pages); }, [page, pages]);

  const view = useMemo(
    () => (pageSize === ALL_ROWS ? rows : rows.slice((page - 1) * pageSize, page * pageSize)),
    [rows, page, pageSize],
  );

  const changeSize = (size: number) => { setPageSize(size); setPage(1); };

  return {
    /** The rows for the current page. */
    rows: view,
    page,
    pageSize,
    total,
    pages,
    setPage,
    setPageSize: changeSize,
    /** Spread straight into <Pagination/>. */
    bind: { page, pageSize, total, onPage: setPage, onPageSize: changeSize },
  };
}

function pageNumbers(page: number, pages: number): (number | 'gap')[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const out: (number | 'gap')[] = [1];
  const from = Math.max(2, page - 1);
  const to = Math.min(pages - 1, page + 1);
  if (from > 2) out.push('gap');
  for (let i = from; i <= to; i += 1) out.push(i);
  if (to < pages - 1) out.push('gap');
  out.push(pages);
  return out;
}

export function Pagination({
  page, pageSize, total, onPage, onPageSize, noun = 'row', nounPlural,
  sizes = PAGE_SIZES,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
  noun?: string;
  nounPlural?: string;
  sizes?: readonly number[];
}) {
  const plural = nounPlural ?? `${noun}s`;
  const showingAll = pageSize === ALL_ROWS;
  const pages = showingAll ? 1 : Math.max(1, Math.ceil(total / pageSize));
  const first = total === 0 ? 0 : showingAll ? 1 : (page - 1) * pageSize + 1;
  const last = showingAll ? total : Math.min(total, page * pageSize);

  const [jump, setJump] = useState(String(page));
  useEffect(() => { setJump(String(page)); }, [page]);

  const commitJump = () => {
    const n = Number(jump);
    if (!Number.isFinite(n) || n < 1) { setJump(String(page)); return; }
    onPage(Math.min(pages, Math.max(1, Math.round(n))));
  };

  return (
    <div className="pagination">
      <div className="pagination-status">
        <span className="t-small">
          {total === 0
            ? `No ${plural}`
            : <>Showing <b>{first.toLocaleString()}–{last.toLocaleString()}</b> of {total.toLocaleString()} {total === 1 ? noun : plural}</>}
        </span>
        <Select
          style={{ width: 'auto' }}
          value={String(pageSize)}
          onChange={(v) => onPageSize(Number(v))}
          options={sizes.map((n) => ({ value: String(n), label: sizeLabel(n) }))}
          ariaLabel={`How many ${plural} per page`}
          keepOrder
        />
      </div>

      {pages > 1 && (
        <div className="pagination-pages">
          <button className="btn btn-ghost btn-icon" disabled={page === 1} onClick={() => onPage(1)} aria-label="First page">
            <ChevronsLeft size={16} />
          </button>
          <button className="btn btn-ghost btn-icon" disabled={page === 1} onClick={() => onPage(page - 1)} aria-label="Previous page">
            <ChevronLeft size={16} />
          </button>

          {pageNumbers(page, pages).map((n, i) =>
            n === 'gap' ? (
              <span key={`gap${i}`} className="pagination-gap" aria-hidden>…</span>
            ) : (
              <button
                key={n}
                className={`pagination-page ${n === page ? 'on' : ''}`}
                onClick={() => onPage(n)}
                aria-label={`Page ${n}`}
                aria-current={n === page ? 'page' : undefined}
              >
                {n}
              </button>
            ),
          )}

          <button className="btn btn-ghost btn-icon" disabled={page === pages} onClick={() => onPage(page + 1)} aria-label="Next page">
            <ChevronRight size={16} />
          </button>
          <button className="btn btn-ghost btn-icon" disabled={page === pages} onClick={() => onPage(pages)} aria-label="Last page">
            <ChevronsRight size={16} />
          </button>

          <label className="pagination-jump">
            <span className="t-small">Go to</span>
            <input
              className="input"
              value={jump}
              onChange={(e) => setJump(e.target.value.replace(/[^\d]/g, ''))}
              onBlur={commitJump}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitJump(); } }}
              inputMode="numeric"
              aria-label={`Go to page, 1 to ${pages}`}
            />
            <span className="t-small">of {pages}</span>
          </label>
        </div>
      )}
    </div>
  );
}
