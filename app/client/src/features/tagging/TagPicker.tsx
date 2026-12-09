import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Plus, Tag as TagIcon, Lightbulb, Check, CornerDownLeft, Search, ChevronDown, ChevronUp, FolderPlus, X, Loader2,
} from 'lucide-react';
import { CONTROLLED_TAGS } from '../../lib/assetTypes';
import {
  createTagSection, fetchSimilarTags, registerTag, isNearTag, isSameTag, nearTagConfidence, useTagSections, normaliseTag,
} from '../../lib/vocabulary';
import { Select } from '../../components/Select';
import { useDebounced } from '../../components/ui';
import type { TagMatch, TagSection } from '../../lib/vocabulary';
import { InfoTip } from '../../components/InfoTip';
import { TagOrderToggle, orderTags, useTagOrder, type TagOrder } from './tagOrder';
import { SectionClashNote, sectionClash, type SectionClash } from './SectionClash';

/** The section dropdown's "+ New section…" entry. Never a real section name. */
const NEW_SECTION = '\u0000new-section';

/** Above this many names a section is searched rather than read. Matches the server. */
const SEARCHABLE_AT = 14;

/** How many chips a searched section shows before it asks to be opened out. */
const PREVIEW = 18;

/**
 * What to show before the server answers, and if it never does.
 *
 * Only Mood and Format are bundled. Song, Artist and Event are served, because
 * they are three figures long, they come from the content sheets, and a name
 * filed into one through the box below has to appear for everybody without a
 * redeploy. The cost is that they are absent until the request lands — so this
 * component says which state it is in rather than quietly showing two sections
 * where there are five.
 */
const FALLBACK_SECTIONS: TagSection[] = Object.entries(CONTROLLED_TAGS).map(([group, names]) => ({
  group, names, searchable: names.length > SEARCHABLE_AT,
}));

/**
 * One group of chips. Short groups list every name, the way they always have.
 * Song and Artist run to three figures, so those get a filter box instead — a
 * wall of 139 chips is not a picker, it is a haystack. Whatever is already on
 * the file stays pinned at the front either way, so nothing a person chose can
 * scroll out of sight or be hidden behind a search term.
 */
function Section({
  section, value, onToggle, order, everywhere, required = false, flagMissing = false,
}: {
  section: TagSection;
  value: string[];
  onToggle: (tag: string) => void;
  order: TagOrder;
  /** What is typed in the search over every section; this one's own box narrows further. */
  everywhere: string;
  /** At least one tag of this section has to be picked. */
  required?: boolean;
  /** Say so now: somebody tried to save without one. */
  flagMissing?: boolean;
}) {
  const [term, setTerm] = useState('');
  const [openedOut, setOpenedOut] = useState(false);
  const searchable = section.searchable || section.names.length > SEARCHABLE_AT;

  const names = useMemo(() => orderTags(section.names, order), [section.names, order]);

  const selected = useMemo(
    () => names.filter((n) => value.some((v) => isSameTag(v, n))),
    [names, value],
  );

  const all = everywhere.trim().toLowerCase();
  const own = term.trim().toLowerCase();
  const narrowed = Boolean(all || own);

  const rest = useMemo(() => {
    const chosen = new Set(selected.map((s) => s.toLowerCase()));
    return names.filter((n) => {
      const low = n.toLowerCase();
      return !chosen.has(low) && (!all || low.includes(all)) && (!own || low.includes(own));
    });
  }, [names, selected, all, own]);

  // Searching every section, one with nothing to show steps out of the way —
  // unless it is required and still empty.
  if (all && rest.length === 0 && selected.length === 0 && !own && !required) return null;
  const missing = required && selected.length === 0;

  const truncated = searchable && !openedOut && !narrowed && rest.length > PREVIEW;
  const shown = truncated ? rest.slice(0, PREVIEW) : rest;

  const chip = (t: string) => (
    <button
      key={t}
      type="button"
      className={`chip ${value.some((v) => isSameTag(v, t)) ? 'on' : ''}`}
      onClick={() => onToggle(t)}
      aria-pressed={value.some((v) => isSameTag(v, t))}
    >
      {t}
    </button>
  );

  return (
    <div
      className={missing && flagMissing ? 'tag-section-missing' : undefined}
      data-tag-section={section.group}
      aria-invalid={missing && flagMissing ? true : undefined}
    >
      <div className="row" style={{ justifyContent: 'space-between', gap: 10, marginBottom: 7 }}>
        <div className="eyebrow row-tight">
          <span>
            {section.group}
            {required && <span className="req-mark" aria-hidden>*</span>}
            {searchable && <span style={{ opacity: 0.7 }}> · {section.names.length}</span>}
          </span>
          {required && (
            <span className={`req-chip ${missing ? '' : 'done'}`}>{missing ? 'Required' : 'Done'}</span>
          )}
        </div>
        {searchable && (
          <div className="row-tight">
            <Search size={13} color="var(--ink-3)" />
            <input
              className="input"
              style={{ maxWidth: 190, padding: '6px 9px' }}
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder={`Search ${section.group.toLowerCase()}…`}
              aria-label={`Search ${section.group} tags`}
            />
          </div>
        )}
      </div>

      <div className="wrap-gap">
        {selected.map(chip)}
        {shown.map(chip)}
        {/* Styled as an action, not a tag — it used to read as one more chip to pick. */}
        {truncated && (
          <button type="button" className="chip chip-more" onClick={() => setOpenedOut(true)}>
            Show all {rest.length} <ChevronDown size={13} aria-hidden />
          </button>
        )}
        {openedOut && !narrowed && (
          <button type="button" className="chip chip-more" onClick={() => setOpenedOut(false)}>
            Show fewer <ChevronUp size={13} aria-hidden />
          </button>
        )}
      </div>

      {missing && flagMissing && (
        <div className="field-problem" role="alert">Pick at least one {section.group} tag.</div>
      )}

      {searchable && own && rest.length === 0 && selected.length === 0 && (
        <div className="hint" style={{ marginTop: 7 }}>
          Nothing in {section.group} matches “{[everywhere.trim(), term.trim()].filter(Boolean).join(' + ')}”. Add it below and choose
          {' '}{section.group} as its section, and it joins this list for everyone.
        </div>
      )}
    </div>
  );
}

export function TagPicker({
  value, onChange, required = false, label = 'Tags', hint, knownTags = [], summary,
  requiredSections = [], flagMissing = false,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  required?: boolean;
  label?: string;
  hint?: string;
  knownTags?: string[];
  /** Shown under the label, for a summary of what is chosen. */
  summary?: ReactNode;
  /** Sections that need at least one tag picked. Listed first, and marked. */
  requiredSections?: string[];
  /** Point at the required sections still empty — after a Save that was refused. */
  flagMissing?: boolean;
}) {
  const [custom, setCustom] = useState('');
  const [everywhere, setEverywhere] = useState('');
  const [order, setOrder] = useTagOrder();
  const [section, setSection] = useState('');
  const [libraryExact, setLibraryExact] = useState<string | null>(null);
  const [librarySimilar, setLibrarySimilar] = useState<TagMatch[]>([]);
  const [acknowledged, setAcknowledged] = useState(false);
  const debounced = useDebounced(custom, 240);
  const qc = useQueryClient();

  const { data: served, isPending: sectionsPending, isError: sectionsFailed, refetch } = useTagSections();
  const sections = served?.length ? served : FALLBACK_SECTIONS;
  const servedGroups = served?.length ? served.map((s) => s.group) : [];
  const missing = sectionsPending || sectionsFailed
    ? ['Song', 'Artist', 'Event'].filter((g) => !servedGroups.includes(g))
    : [];

  const controlled = useMemo(() => sections.flatMap((s) => s.names), [sections]);

  // The required sections come first, in the order asked for; the rest keep theirs.
  const requiredKey = requiredSections.map(normaliseTag).join('|');
  const isRequired = (group: string) => requiredSections.some((r) => normaliseTag(r) === normaliseTag(group));
  const orderedSections = useMemo(() => {
    if (!requiredSections.length) return sections;
    const rank = (g: string) => {
      const at = requiredSections.findIndex((r) => normaliseTag(r) === normaliseTag(g));
      return at < 0 ? requiredSections.length : at;
    };
    return sections.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s.group) - rank(b.s.group) || a.i - b.i).map(({ s }) => s);
  }, [sections, requiredKey]);

  const sessionPool = useMemo(
    () => [...new Set([...knownTags, ...value, ...controlled])],
    [knownTags, value, controlled],
  );

  useEffect(() => {
    const term = debounced.trim();
    if (term.length < 2) { setLibraryExact(null); setLibrarySimilar([]); return; }
    let alive = true;
    fetchSimilarTags(term)
      .then((r) => {
        if (!alive) return;
        setLibraryExact(r.exact?.name ?? null);
        setLibrarySimilar(
          r.suggestions.map((s) => ({
            name: s.name,
            usageCount: s.usageCount,
            source: 'library' as const,
            applied: value.some((v) => isSameTag(v, s.name)),
            confidence: s.confidence,
          })),
        );
        setAcknowledged(false);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [debounced]);

  const term = custom.trim();

  const exact = useMemo(() => {
    if (term.length < 1) return null;
    return sessionPool.find((t) => isSameTag(t, term)) ?? libraryExact;
  }, [term, sessionPool, libraryExact]);

  const suggestions = useMemo(() => {
    if (term.length < 2 || exact) return [];
    const byKey = new Map<string, TagMatch>();
    for (const m of librarySimilar) byKey.set(m.name.toLowerCase(), m);
    for (const name of sessionPool) {
      if (!isNearTag(term, name)) continue;
      const key = name.toLowerCase();
      if (byKey.has(key)) continue;
      byKey.set(key, {
        name,
        usageCount: null,
        source: 'session',
        applied: value.some((v) => isSameTag(v, name)),
        confidence: nearTagConfidence(term, name),
      });
    }
    return [...byKey.values()].sort((a, b) => b.confidence - a.confidence).slice(0, 6);
  }, [term, exact, librarySimilar, sessionPool, value]);

  const exactApplied = Boolean(exact && value.some((v) => isSameTag(v, exact)));

  const toggle = (t: string) => (
    value.some((v) => isSameTag(v, t))
      ? onChange(value.filter((x) => !isSameTag(x, t)))
      : onChange([...value, t])
  );

  const use = (name: string) => {
    if (!value.some((v) => isSameTag(v, name))) onChange([...value, name]);
    setCustom('');
    setLibraryExact(null);
    setLibrarySimilar([]);
    setAcknowledged(false);
  };

  const addCustom = async () => {
    if (!term) return;
    if (exact) { use(exact); return; }
    // The look-up for near spellings runs a moment after typing stops, and
    // Enter can beat it. Adding before it answered used to send the tag
    // unchecked: the server, finding a near spelling, refused to register it,
    // nothing said so, and the tag went on the file but never joined any list.
    if (debounced.trim() !== term) {
      const found = await fetchSimilarTags(term).catch(() => null);
      if (found?.exact) { use(found.exact.name); return; }
      if (found?.suggestions.length) {
        setLibraryExact(null);
        setLibrarySimilar(found.suggestions.map((s) => ({
          name: s.name,
          usageCount: s.usageCount,
          source: 'library' as const,
          applied: value.some((v) => isSameTag(v, s.name)),
          confidence: s.confidence,
        })));
        setAcknowledged(true);
        return;
      }
    } else if (suggestions.length > 0 && !acknowledged) {
      setAcknowledged(true);
      return;
    }
    void registerTag(term, suggestions.length > 0 || acknowledged, section).then(() => {
      // The new tag has to show up as a chip — in its section, or under Custom —
      // here and for everybody else, so the lists we fetched are out of date.
      void qc.invalidateQueries({ queryKey: ['tag-sections'] });
      void qc.invalidateQueries({ queryKey: ['tag-categories'] });
      void qc.invalidateQueries({ queryKey: ['tags-manage'] });
    });
    use(term);
  };

  const customTags = orderTags(value.filter((t) => !controlled.some((c) => isSameTag(c, t))), order);

  const findAll = everywhere.trim().toLowerCase();
  const anyFound = !findAll || sections.some((s) => s.names.some((n) => n.toLowerCase().includes(findAll)))
    || value.some((v) => v.toLowerCase().includes(findAll));

  const sectionOptions = useMemo(
    () => [
      { value: '', label: 'No section', hint: 'Stands on its own, as before' },
      ...sections.filter((s) => s.fileable !== false && s.group !== 'Custom').map((s) => ({ value: s.group, label: s.group })),
      { value: NEW_SECTION, label: '+ New section…', hint: 'Add a heading of your own, for everyone' },
    ],
    [sections],
  );

  // A new section, named here and there for everybody at once.
  const [naming, setNaming] = useState<string | null>(null);
  const [sectionError, setSectionError] = useState<string | null>(null);
  const [clash, setClash] = useState<SectionClash | null>(null);
  const [creatingSection, setCreatingSection] = useState(false);
  const pickSection = (value: string) => {
    if (value === NEW_SECTION) { setNaming(''); setSectionError(null); setClash(null); return; }
    setSection(value);
  };
  const closeNaming = () => { setNaming(null); setClash(null); setSectionError(null); };
  // A section there already is, chosen in place of the one being named.
  const takeSection = (existing: string) => {
    setSection(existing === 'Custom' ? '' : existing);
    closeNaming();
  };
  const createSection = async (force = false) => {
    const name = (naming ?? '').trim();
    if (!name) return;
    setCreatingSection(true);
    setSectionError(null);
    const out = await createTagSection(name, { force });
    setCreatingSection(false);
    if (!out.ok) {
      // The same name, or a near one: ask which was meant instead of failing.
      const found = sectionClash(name, out);
      if (found) setClash(found); else setSectionError(out.message);
      return;
    }
    await qc.invalidateQueries({ queryKey: ['tag-sections'] });
    void qc.invalidateQueries({ queryKey: ['tag-categories'] });
    void qc.invalidateQueries({ queryKey: ['tags-manage'] });
    setSection(out.section);
    closeNaming();
  };

  return (
    <div className="stack-3">
      <div>
        <div className="row-tight">
          <TagIcon size={13} color="var(--ink-3)" />
          <span className="label">{label}{required && <span style={{ color: 'var(--danger)' }}> *</span>}</span>
          <InfoTip label="About tags" className="sm" size={12}>
            <p>{hint ?? `${required ? 'Pick at least one. ' : 'Optional, but worth it. '}Tags are how everyone else will find this later.`}</p>
          </InfoTip>
          <span className="hint">{value.length === 0 ? 'None yet' : `${value.length} selected`}</span>
        </div>
        {summary}
      </div>

      {sectionsFailed && missing.length > 0 && (
        <div className="note warn">
          <Lightbulb size={15} />
          <div className="grow">
            <b>The {missing.join(', ')} lists could not be loaded.</b> Everything else still
            works — a tag typed below is kept — but picking from the canonical names is how
            two spellings of one song stay one tag.
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void refetch()}>
            Try again
          </button>
        </div>
      )}

      {/* One search over every section, beside each section's own, and the order of them all. */}
      <div className="tag-tools">
        <div className="searchbar tag-search-all">
          <Search size={15} color="var(--ink-3)" aria-hidden />
          <input
            value={everywhere}
            onChange={(e) => setEverywhere(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape' && everywhere) { e.preventDefault(); e.stopPropagation(); setEverywhere(''); } }}
            placeholder="Search all tags…"
            aria-label="Search all tags"
          />
          {everywhere && (
            <button type="button" className="btn btn-ghost btn-icon" onClick={() => setEverywhere('')} aria-label="Clear the search of all tags">
              <X size={14} />
            </button>
          )}
        </div>
        <TagOrderToggle order={order} onChange={setOrder} />
      </div>

      {orderedSections.filter((s) => s.names.length > 0).map((s) => (
        <Section
          key={s.group}
          section={s}
          value={value}
          onToggle={toggle}
          order={order}
          everywhere={everywhere}
          required={isRequired(s.group)}
          flagMissing={flagMissing}
        />
      ))}

      {!anyFound && (
        <div className="hint row-tight" role="status">
          No tag matches “{everywhere.trim()}”.
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setCustom(everywhere.trim()); setEverywhere(''); }}>
            <Plus size={13} /> Make it a tag
          </button>
        </div>
      )}

      {sectionsPending && missing.length > 0 && (
        <div className="hint" aria-live="polite">Loading the {missing.join(', ')} lists…</div>
      )}

      <div>
        <div className="eyebrow" style={{ marginBottom: 7 }}>Custom tag</div>
        <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            className="input"
            style={{ maxWidth: 260 }}
            value={custom}
            onChange={(e) => { setCustom(e.target.value); setAcknowledged(false); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addCustom(); } }}
            placeholder="e.g. Launch Week"
            aria-describedby="tag-suggestions"
          />
          <Select
            value={section}
            onChange={pickSection}
            options={sectionOptions}
            placeholder="No section"
            ariaLabel="Which section this tag joins"
            style={{ maxWidth: 210 }}
          />
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void addCustom()} disabled={!term}>
            <Plus size={13} /> Add
          </button>
        </div>
        {naming !== null && (
          <div className="section-new" style={{ marginTop: 8 }}>
            <FolderPlus size={14} color="var(--ink-3)" aria-hidden />
            <input
              className="input"
              value={naming}
              autoFocus
              maxLength={40}
              onChange={(e) => { setNaming(e.target.value); setSectionError(null); setClash(null); }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); void createSection(); }
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeNaming(); }
              }}
              placeholder="New section, e.g. Location"
              aria-label="Name of the new section"
            />
            <button type="button" className="btn btn-primary btn-sm" disabled={!naming.trim() || creatingSection} onClick={() => void createSection()}>
              {creatingSection ? <Loader2 size={13} className="spin" /> : <Plus size={13} />} Create section
            </button>
            <button type="button" className="btn btn-ghost btn-icon" onClick={closeNaming} aria-label="Cancel the new section">
              <X size={14} />
            </button>
          </div>
        )}
        {naming !== null && clash && (
          <div style={{ marginTop: 8 }}>
            <SectionClashNote clash={clash} onUse={takeSection} onCreateAnyway={() => void createSection(true)} busy={creatingSection} />
          </div>
        )}
        {sectionError && <div className="hint" role="alert" style={{ color: 'var(--danger-ink)', marginTop: 6 }}>{sectionError}</div>}
        <div className="hint row-tight" style={{ marginTop: 6 }}>
          Section is optional
          <InfoTip label="About sections" className="sm" size={12}>
            <p>
              {section
                ? `“${term || 'It'}” joins the ${section} list above, for everyone, not just this file.`
                : 'Pick a section and the tag joins that list for everyone — leave it blank and it stays a one-off.'}
            </p>
          </InfoTip>
        </div>

        {exact && exactApplied && (
          <div className="note ok" id="tag-suggestions" style={{ marginTop: 10 }}>
            <Check size={15} />
            <div className="grow">
              <b>“{exact}” is already on this file.</b>
            </div>
          </div>
        )}

        {exact && !exactApplied && (
          <div className="note indigo" id="tag-suggestions" style={{ marginTop: 10 }}>
            <Check size={15} />
            <div className="grow">
              <b>“{exact}” already exists.</b>{' '}
              <InfoTip label="Why use it" className="sm" size={12}>
                <p>Adding it as written would create a second tag meaning the same thing, so GCloud uses the existing one.</p>
              </InfoTip>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => use(exact)}>
              Use “{exact}”
            </button>
          </div>
        )}

        {!exact && suggestions.length > 0 && (
          <div className="note" id="tag-suggestions" style={{ marginTop: 10 }}>
            <Lightbulb size={15} />
            <div className="grow">
              <b>Did you mean one of these?</b>
              <div className="wrap-gap" style={{ marginTop: 9 }}>
                {suggestions.map((s) => (
                  <button
                    key={s.name}
                    type="button"
                    className={`chip ${s.applied ? 'on' : ''}`}
                    onClick={() => use(s.name)}
                    title={s.applied ? 'Already on this file' : undefined}
                  >
                    {s.name}
                    <span className="count">
                      {s.applied
                        ? 'on this file'
                        : s.usageCount
                          ? `${s.usageCount} ${s.usageCount === 1 ? 'use' : 'uses'}`
                          : 'new this session'}
                    </span>
                  </button>
                ))}
              </div>
              {acknowledged && (
                <div className="t-small row-tight" style={{ marginTop: 9 }}>
                  <CornerDownLeft size={12} />
                  Still want a separate tag? Press <b>Add</b> once more to create “{term}”.
                </div>
              )}
            </div>
          </div>
        )}

        {customTags.length > 0 && (
          <div className="wrap-gap" style={{ marginTop: 10 }}>
            {customTags.map((t) => (
              <button key={t} type="button" className="chip on" onClick={() => toggle(t)}>{t} ✕</button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
