import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Search, X } from 'lucide-react';
import { api, qs } from '../../lib/api';
import { useDebounced } from '../../components/ui';
import { duration } from '../../lib/format';
import type { Asset, Family } from '../../lib/types';

const SHOWN = 8;

/**
 * Finds one file in the library by name and hands it back: the finished video
 * of a timeline, or the file a timeline means when the library could not tell.
 */
export function FilePicker({
  label, family, startWith = '', busy = false, onPick, onCancel,
}: {
  label: string;
  /** Only this kind of file. */
  family?: Family;
  startWith?: string;
  busy?: boolean;
  onPick: (asset: Asset) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(startWith);
  const q = useDebounced(text, 250).trim();
  const { data, isFetching } = useQuery({
    queryKey: ['file-picker', family ?? 'any', q],
    queryFn: () => api<{ data: Asset[]; total: number }>(`/search${qs({ q, family, limit: SHOWN + 4 })}`),
    enabled: q.length >= 2,
    staleTime: 15_000,
  });
  // A timeline is never the video, nor the source, of another.
  const found = q.length >= 2 ? (data?.data ?? []).filter((a) => !a.timeline).slice(0, SHOWN) : [];

  // Opened near the foot of a window, what it finds would be below the fold.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [found.length]);

  return (
    <div ref={box} className="file-picker" role="group" aria-label={label}>
      <div className="row-tight">
        <div className="searchbar grow">
          <Search size={15} color="var(--ink-3)" />
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={label} aria-label={label} />
          {isFetching && <Loader2 size={14} className="spin" />}
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}><X size={13} /> Cancel</button>
      </div>
      {q.length < 2 ? <span className="t-small muted">Type part of its name.</span>
        : found.length === 0 && !isFetching ? <span className="t-small muted">No {family ? family.toLowerCase() : 'file'} matches.</span>
          : (
            <ul className="file-picker-list">
              {found.map((a) => (
                <li key={a.assetId}>
                  <button type="button" disabled={busy} onClick={() => onPick(a)}>
                    <b>{a.displayName}</b>
                    <span className="t-small muted">
                      {[a.folderName ? `in ${a.folderName}` : null, a.durationSec ? duration(a.durationSec) : null].filter(Boolean).join(' · ')}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
    </div>
  );
}
