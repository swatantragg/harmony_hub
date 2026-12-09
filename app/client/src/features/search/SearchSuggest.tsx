import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, Disc3, Mic2, Search, Tag } from 'lucide-react';
import { api, qs } from '../../lib/api';
import { useDebounced } from '../../components/ui';
import { pluralise } from '../../lib/format';
import type { SearchSuggestion, SearchSuggestResponse } from '../../lib/types';

// The operators the search reads (server/src/services/search-query.js). A word
// operator needs a space before it: "android" is a word, "raju singh and" is
// about to name somebody else.
const OPERATOR = /\s+(and|or)(?=\s|$)\s*|\s*([+,&|])\s*/gi;

/**
 * The search split at its last operator, outside quotes: what comes before
 * the part being typed (operator included), and that part. The server splits
 * the same way; this copy is what a pick is applied to, so it always matches
 * the text in the box rather than the text the last answer was for.
 */
export function lastClause(raw: string): { prefix: string; partial: string; op: 'and' | 'or' | null } {
  const masked = raw.replace(/"[^"]*"?/g, (m) => 'x'.repeat(m.length));
  let last: RegExpMatchArray | null = null;
  for (const m of masked.matchAll(OPERATOR)) {
    if (m.index === 0 && m[1]) continue;
    last = m;
  }
  if (!last || last.index == null) return { prefix: '', partial: raw.trim(), op: null };
  const end = last.index + last[0].length;
  const symbol = (last[1] ?? last[2]).toLowerCase();
  return { prefix: raw.slice(0, end), partial: raw.slice(end).trim(), op: symbol === 'or' || symbol === '|' ? 'or' : 'and' };
}

/** A name with an operator in it is quoted, so "Rock and Roll" stays one name. */
const asClause = (name: string) => (/[+,&|]|\s(and|or)\s/i.test(name) && !name.includes('"') ? `"${name}"` : name);

/** The search with its last part replaced by a picked name. */
export function withPicked(text: string, name: string) {
  const { prefix } = lastClause(text);
  if (!prefix) return asClause(name);
  return `${prefix}${/\s$/.test(prefix) ? '' : ' '}${asClause(name)}`;
}

const KIND: Record<SearchSuggestion['kind'], { icon: typeof Tag; label: string }> = {
  artist: { icon: Mic2, label: 'Artist' },
  song: { icon: Disc3, label: 'Song' },
  event: { icon: CalendarDays, label: 'Event' },
  tag: { icon: Tag, label: 'Tag' },
};

/** The part of a name that was typed, in bold. */
function Highlight({ name, typed }: { name: string; typed: string }) {
  const t = typed.trim().toLowerCase();
  const at = t ? name.toLowerCase().indexOf(t) : -1;
  if (at < 0) return <>{name}</>;
  return (
    <>
      {name.slice(0, at)}
      <mark>{name.slice(at, at + t.length)}</mark>
      {name.slice(at + t.length)}
    </>
  );
}

/**
 * The search box on Home, with names offered under it as they are typed.
 *
 * "raju sing" offers Raju Singh — an artist, a song, an event or any tag.
 * After "and" (or + , &) it offers the names on the files that match so far,
 * with how many have both; after "or" (or |), more of the same kind. Picking
 * one finishes the part being typed, and offers "and" and "or" to go on.
 */
export function SuggestingSearchBox({
  text, setText, placeholder, ariaLabel, trailing,
}: {
  text: string;
  setText: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  /** After the input, inside the box: the clear button. */
  trailing?: ReactNode;
}) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const typed = useDebounced(text, 140);

  const { op, partial } = lastClause(text);
  const worthAsking = typed.trim().length >= 2;
  const { data } = useQuery({
    queryKey: ['search-suggest', typed],
    queryFn: () => api<SearchSuggestResponse>(`/search/suggest${qs({ q: typed })}`),
    enabled: focused && worthAsking,
    staleTime: 15_000,
    placeholderData: (prev) => prev,
  });

  // An answer for different text than is in the box is not shown: the list
  // would offer to finish something that is no longer being typed.
  const current = data && typed === text ? data : null;
  const items = current?.suggestions ?? [];
  const justPicked = picked != null && picked === text;
  const open = focused && dismissed !== text && text.trim().length > 0 && (justPicked || items.length > 0);

  useEffect(() => { setActive(-1); }, [text, data]);

  const pick = (s: SearchSuggestion) => {
    const next = withPicked(text, s.name);
    setText(next);
    setPicked(next);
    setActive(-1);
    requestAnimationFrame(() => {
      const el = input.current;
      if (el) { el.focus(); el.setSelectionRange(next.length, next.length); }
    });
  };

  const goOn = (word: 'and' | 'or') => {
    const next = `${text.replace(/\s+$/, '')} ${word} `;
    setText(next);
    setPicked(null);
    requestAnimationFrame(() => {
      const el = input.current;
      if (el) { el.focus(); el.setSelectionRange(next.length, next.length); }
    });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setDismissed(text);
      return;
    }
    if (!items.length || justPicked) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (dismissed === text) setDismissed(null);
      setActive((i) => (i + 1) % items.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (i <= 0 ? items.length - 1 : i - 1));
    } else if ((e.key === 'Enter' || e.key === 'Tab') && open && active >= 0) {
      e.preventDefault();
      pick(items[active]);
    }
  };

  const joined = current?.with ?? [];
  const heading = op === 'and' && joined.length
    ? <>Often with <b>{joined.join(' + ')}</b></>
    : op === 'or' && joined.length
      ? <>Or instead of <b>{joined[joined.length - 1]}</b></>
      : <>Suggestions</>;

  return (
    <div className="suggest-wrap">
      <div className="searchbar lg">
        <Search size={20} color="var(--ink-3)" />
        <input
          ref={input}
          value={text}
          onChange={(e) => { setText(e.target.value); setDismissed(null); }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          aria-label={ariaLabel}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
        />
        {trailing}
      </div>

      {open && (
        // Pressing anywhere in the list keeps the focus in the box, so the
        // list is still there for the click to land on.
        <div className="suggest-list" onMouseDown={(e) => e.preventDefault()}>
          {justPicked ? (
            <div className="suggest-next">
              <span className="t-small">Add another name:</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => goOn('and')} title="Files with both">
                and…
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => goOn('or')} title="Files with either">
                or…
              </button>
            </div>
          ) : (
            <>
              <div className="suggest-head eyebrow">{heading}</div>
              <ul id={listId} role="listbox" aria-label="Suggestions" className="suggest-items">
                {items.map((s, i) => {
                  const { icon: Icon, label } = KIND[s.kind] ?? KIND.tag;
                  const kindLabel = s.kind === 'tag' ? s.section : label;
                  return (
                    <li
                      key={`${s.kind}:${s.name}`}
                      id={`${listId}-${i}`}
                      role="option"
                      aria-selected={i === active}
                      className={`suggest-item ${i === active ? 'active' : ''}`}
                      onMouseEnter={() => setActive(i)}
                      onClick={() => pick(s)}
                    >
                      <span className="suggest-icon" data-kind={s.kind} aria-hidden><Icon size={15} /></span>
                      <span className="suggest-name truncate"><Highlight name={s.name} typed={partial} /></span>
                      <span className="suggest-kind">{kindLabel}</span>
                      <span
                        className="suggest-count"
                        title={s.together != null
                          ? `${pluralise(s.together, 'file has', 'files have')} ${s.name} and ${joined.join(' and ')}`
                          : `${pluralise(s.fileCount, 'file')} about ${s.name}`}
                      >
                        {s.together != null ? `${s.together} together` : pluralise(s.fileCount, 'file')}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <div className="suggest-foot t-small">
                <span><kbd>↑</kbd><kbd>↓</kbd> move · <kbd>Enter</kbd> pick · <kbd>Esc</kbd> close</span>
                <span>Then type <b>and</b> or <b>or</b> for more</span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
