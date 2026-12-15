import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocation, useNavigate } from 'react-router';
import { create } from 'zustand';
import { Command, Search, X } from 'lucide-react';
import { SEARCH_HINT, SuggestingSearchBox } from './SearchSuggest';

/**
 * Home's own search box, while Home is on screen: the box at the top of the
 * page then shows and changes the same search, so either can be typed in.
 */
export const useHomeSearch = create<{ box: { text: string; setText: (value: string) => void } | null }>(() => ({ box: null }));

/**
 * Home's search box at the top of every page. On Home the two are one search.
 * Anywhere else Enter, or picking a name, shows the results on Home; a file, a
 * folder, a screen or the answer to a question opens straight from the list.
 *
 * ⌘K, Ctrl-K and / put the cursor in it. On a phone it is a button until it is
 * wanted, and then the width of the bar.
 */
export function TopSearch() {
  const navigate = useNavigate();
  const home = useHomeSearch((s) => s.box);
  const [text, setOwn] = useState('');
  const [expanded, setExpanded] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const wrap = useRef<HTMLDivElement>(null);

  // A search that was left behind for another page is over.
  const { pathname } = useLocation();
  useEffect(() => { setOwn(''); }, [pathname]);
  // What this box shows is its own, so the cursor never jumps; Home's follows it and leads it.
  const homeText = home ? home.text : null;
  useEffect(() => { setOwn(homeText ?? ''); }, [homeText]);
  const setText = (value: string) => { setOwn(value); home?.setText(value); };

  const open = () => {
    flushSync(() => setExpanded(true));
    input.current?.focus();
    input.current?.select();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = Boolean(el) && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el!.tagName) || el!.isContentEditable);
      const wanted = ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing);
      if (!wanted) return;
      e.preventDefault();
      // Under a dialog the box cannot be seen, let alone typed in.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      open();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const toResults = (q: string) => {
    if (!home) navigate(`/?q=${encodeURIComponent(q)}`);
    window.scrollTo(0, 0);
  };

  return (
    <div
      ref={wrap}
      className={`topbar-search ${expanded ? 'open' : ''}`}
      data-tour="search"
      onBlur={(e) => { if (!wrap.current?.contains(e.relatedTarget as Node | null)) setExpanded(false); }}
    >
      <button type="button" className="btn btn-ghost btn-icon topbar-search-open" onClick={open} aria-label="Search, or ask a question">
        <Search size={18} />
      </button>
      <SuggestingSearchBox
        text={text}
        setText={setText}
        placeholder={SEARCH_HINT}
        ariaLabel="Search files, or ask a question"
        library={home ? 'live' : 'jump'}
        compact
        inputRef={input}
        onSubmit={(q) => { toResults(q); input.current?.blur(); }}
        onPicked={toResults}
        onLeave={() => { setExpanded(false); setOwn(''); }}
        trailing={text ? (
          <button
            type="button"
            className="btn btn-ghost btn-icon topbar-search-clear"
            onClick={() => { setText(''); input.current?.focus(); }}
            aria-label="Clear this search"
          >
            <X size={15} />
          </button>
        ) : <span className="kbd"><Command size={9} style={{ verticalAlign: -1 }} /> K</span>}
      />
    </div>
  );
}
