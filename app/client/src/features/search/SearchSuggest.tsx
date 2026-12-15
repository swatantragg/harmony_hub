import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  CalendarDays, Disc3, FileText, Film, Folder, HelpCircle, Image as ImageIcon, Mic2, Music2, Search, Tag,
} from 'lucide-react';
import { api, qs } from '../../lib/api';
import { useDebounced } from '../../components/ui';
import { useSession } from '../../app/session';
import { pluralise } from '../../lib/format';
import { findAnswers, looksLikeQuestion } from '../../lib/faq';
import type { SearchSuggestion, SearchSuggestResponse } from '../../lib/types';
import { screensFor } from './destinations';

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

/** What the library's search boxes say they take: the same on Home and at the top of every page. */
export const SEARCH_HINT = 'Try “Raju Singh + Sonu Nigam”, or ask a question';

interface QuickFiles {
  assets: { assetId: string; displayName: string; family: string; songTitle: string }[];
  folders: { _id: string; name: string; assetCount: number }[];
}
const FAMILY_ICON: Record<string, typeof Tag> = { Audio: Music2, Video: Film, Image: ImageIcon };

/** One line under the box, whatever it is: a name to finish the search with, an answer, a file, a folder or a screen. */
interface Row {
  key: string;
  group: 'names' | 'answers' | 'files' | 'folders' | 'screens';
  icon: typeof Tag;
  kind: string;
  name: ReactNode;
  side?: string;
  count?: string;
  countTitle?: string;
  run: () => void;
}
const GROUP_LABEL: Record<Exclude<Row['group'], 'names'>, string> = {
  answers: 'Answers', files: 'Files', folders: 'Folders', screens: 'Go to',
};

/**
 * The search box on Home, at the top of every page, and in the share picker,
 * with names offered under it as they are typed.
 *
 * "raju sing" offers Raju Singh — an artist, a song, an event or any tag.
 * After "and" (or + , &) it offers the names on the files that match so far,
 * with how many have both; after "or" (or |), more of the same kind. Picking
 * one finishes the part being typed, and offers "and" and "or" to go on.
 *
 * `library` is for the two boxes that search the library from anywhere. They
 * also answer questions, from the ones on How GCloud works, and offer the
 * screens. With `library="jump"` — a page that shows no results of its own —
 * files and folders are offered too.
 */
export function SuggestingSearchBox({
  text, setText, placeholder, ariaLabel, trailing, library, compact = false, onSubmit, onPicked, onLeave, inputRef,
}: {
  text: string;
  setText: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  /** After the input, inside the box: the clear button. */
  trailing?: ReactNode;
  library?: 'live' | 'jump';
  /** The height of the bar at the top rather than Home's. */
  compact?: boolean;
  /** Enter with no line chosen. Without it, Enter does nothing here. */
  onSubmit?: (value: string) => void;
  /** A name was picked: the search as it reads now. */
  onPicked?: (value: string) => void;
  /** An answer, file, folder or screen was opened from the list. */
  onLeave?: () => void;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const listId = useId();
  const own = useRef<HTMLInputElement>(null);
  const input = inputRef ?? own;
  const navigate = useNavigate();
  const can = useSession((s) => s.can);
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
  const jump = library === 'jump';
  const { data: quick } = useQuery({
    queryKey: ['search-quick', typed],
    queryFn: () => api<QuickFiles>(`/search/quick${qs({ q: typed })}`),
    enabled: jump && focused && worthAsking,
    staleTime: 15_000,
    placeholderData: (prev) => prev,
  });

  // An answer for different text than is in the box is not shown: the list
  // would offer to finish something that is no longer being typed.
  const settled = typed === text;
  const current = data && settled ? data : null;
  const joined = current?.with ?? [];
  const justPicked = picked != null && picked === text;
  const asking = Boolean(library) && looksLikeQuestion(text);
  const answers = useMemo(() => (library ? findAnswers(text, looksLikeQuestion(text) ? 4 : 2) : []), [library, text]);

  useEffect(() => { setActive(-1); }, [text, data, quick]);

  const caretAt = (value: string) => requestAnimationFrame(() => {
    const el = input.current;
    if (el) { el.focus(); el.setSelectionRange(value.length, value.length); }
  });

  const pick = (s: SearchSuggestion) => {
    const next = withPicked(text, s.name);
    setText(next);
    setPicked(next);
    setActive(-1);
    onPicked?.(next);
    caretAt(next);
  };

  const goOn = (word: 'and' | 'or') => {
    const next = `${text.replace(/\s+$/, '')} ${word} `;
    setText(next);
    setPicked(null);
    caretAt(next);
  };

  /** Somewhere else in the app: the list has done its work. */
  const leaveFor = (to: string) => {
    setDismissed(text);
    input.current?.blur();
    onLeave?.();
    window.scrollTo(0, 0);
    navigate(to);
  };

  const names: Row[] = (current?.suggestions ?? []).map((s) => {
    const { icon, label } = KIND[s.kind] ?? KIND.tag;
    return {
      key: `${s.kind}:${s.name}`,
      group: 'names',
      icon,
      kind: s.kind,
      name: <Highlight name={s.name} typed={partial} />,
      side: s.kind === 'tag' ? s.section ?? undefined : label,
      count: s.together != null ? `${s.together} together` : pluralise(s.fileCount, 'file'),
      countTitle: s.together != null
        ? `${pluralise(s.together, 'file has', 'files have')} ${s.name} and ${joined.join(' and ')}`
        : `${pluralise(s.fileCount, 'file')} about ${s.name}`,
      run: () => pick(s),
    };
  });
  const answerRows: Row[] = answers.map((a) => ({
    key: `faq:${a.id}`, group: 'answers', icon: HelpCircle, kind: 'answer', name: a.q, run: () => leaveFor(`/help?faq=${a.id}`),
  }));
  // Files that merely share a word with a question that has an answer are in the way of it.
  const found = jump && quick && settled && text.trim() && !(asking && answers.length) ? quick : null;
  const fileRows: Row[] = (found?.assets ?? []).slice(0, 4).map((a) => ({
    key: `file:${a.assetId}`,
    group: 'files',
    icon: FAMILY_ICON[a.family] ?? FileText,
    kind: 'file',
    name: <Highlight name={a.displayName} typed={partial} />,
    side: a.songTitle,
    run: () => leaveFor(`/?asset=${encodeURIComponent(a.assetId)}`),
  }));
  const folderRows: Row[] = (found?.folders ?? []).slice(0, 3).map((f) => ({
    key: `folder:${f._id}`,
    group: 'folders',
    icon: Folder,
    kind: 'folder',
    name: <Highlight name={f.name} typed={partial} />,
    count: pluralise(f.assetCount, 'file'),
    run: () => leaveFor(`/folders/${f._id}`),
  }));
  const screenRows: Row[] = library && !op
    ? screensFor(text, can).map((d) => ({ key: `to:${d.to}`, group: 'screens', icon: d.icon, kind: 'screen', name: d.label, run: () => leaveFor(d.to) }))
    : [];
  // A question is answered first; a search is searched first.
  const items: Row[] = asking
    ? [...answerRows, ...names, ...fileRows, ...folderRows, ...screenRows]
    : [...names, ...fileRows, ...folderRows, ...answerRows, ...screenRows];

  const open = focused && dismissed !== text && text.trim().length > 0 && (justPicked || items.length > 0);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setDismissed(text);
      return;
    }
    if (e.key === 'Enter' && !(open && !justPicked && active >= 0)) {
      if (asking && answers.length) {
        e.preventDefault();
        leaveFor(`/help?faq=${answers[0].id}`);
      } else if (onSubmit && text.trim()) {
        e.preventDefault();
        setDismissed(text);
        onSubmit(text.trim());
      }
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
      items[active]?.run();
    }
  };

  const namesHeading = op === 'and' && joined.length
    ? <>Often with <b>{joined.join(' + ')}</b></>
    : op === 'or' && joined.length
      ? <>Or instead of <b>{joined[joined.length - 1]}</b></>
      : <>Suggestions</>;

  return (
    <div className="suggest-wrap">
      <div className={`searchbar ${compact ? '' : 'lg'}`}>
        <Search size={compact ? 17 : 20} color="var(--ink-3)" />
        <input
          ref={input as Ref<HTMLInputElement>}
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
              <ul id={listId} role="listbox" aria-label="Suggestions" className="suggest-items">
                {items.map((row, i) => {
                  const Icon = row.icon;
                  return [
                    items[i - 1]?.group !== row.group && (
                      <li key={`head:${row.group}`} role="presentation" className="suggest-head eyebrow">
                        {row.group === 'names' ? namesHeading : GROUP_LABEL[row.group]}
                      </li>
                    ),
                    <li
                      key={row.key}
                      id={`${listId}-${i}`}
                      role="option"
                      aria-selected={i === active}
                      className={`suggest-item ${i === active ? 'active' : ''}`}
                      data-group={row.group}
                      onMouseEnter={() => setActive(i)}
                      onClick={row.run}
                    >
                      <span className="suggest-icon" data-kind={row.kind} aria-hidden><Icon size={15} /></span>
                      <span className={`suggest-name ${row.group === 'answers' ? '' : 'truncate'}`}>{row.name}</span>
                      {row.side && <span className="suggest-kind">{row.side}</span>}
                      {row.count && <span className="suggest-count" title={row.countTitle}>{row.count}</span>}
                    </li>,
                  ];
                })}
              </ul>
              <div className="suggest-foot t-small">
                <span>
                  <kbd>↑</kbd><kbd>↓</kbd> move · <kbd>Enter</kbd>{' '}
                  {active >= 0 ? (items[active]?.group === 'names' ? 'pick' : 'open') : asking && answers.length ? 'first answer' : onSubmit ? 'search' : 'pick'}
                  {' '}· <kbd>Esc</kbd> close
                </span>
                {names.length > 0 && <span>Then type <b>and</b> or <b>or</b> for more</span>}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
