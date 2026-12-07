// A to Z, or Z to A: the order tags are listed in, in the tag picker and on
// Manage tags. One choice for both, kept between visits.

import { useEffect, useState } from 'react';

export type TagOrder = 'az' | 'za';

const KEY = 'gcloud.tags.order';
const EVENT = 'gcloud:tag-order';

const read = (): TagOrder => {
  try { return localStorage.getItem(KEY) === 'za' ? 'za' : 'az'; } catch { return 'az'; }
};

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Names in the chosen order: numbers in number order, case and accents aside. */
export function orderTags<T>(list: readonly T[], order: TagOrder, name: (item: T) => string): T[];
export function orderTags(list: readonly string[], order: TagOrder): string[];
export function orderTags<T>(list: readonly T[], order: TagOrder, name: (item: T) => string = String) {
  const sorted = [...list].sort((a, b) => collator.compare(name(a), name(b)));
  return order === 'za' ? sorted.reverse() : sorted;
}

/** The order, shared by every picker on the page and remembered. */
export function useTagOrder(): [TagOrder, (next: TagOrder) => void] {
  const [order, setOrder] = useState<TagOrder>(read);
  useEffect(() => {
    const sync = () => setOrder(read());
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, []);
  const set = (next: TagOrder) => {
    try { localStorage.setItem(KEY, next); } catch { /* private mode */ }
    setOrder(next);
    window.dispatchEvent(new Event(EVENT));
  };
  return [order, set];
}

export function TagOrderToggle({ order, onChange }: { order: TagOrder; onChange: (next: TagOrder) => void }) {
  return (
    <div className="seg tag-order" role="radiogroup" aria-label="Tag order">
      {([['az', 'A–Z'], ['za', 'Z–A']] as const).map(([value, label]) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={order === value}
          className={order === value ? 'on' : ''}
          onClick={() => onChange(value)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
