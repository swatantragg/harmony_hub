import { Check, Lightbulb, Loader2 } from 'lucide-react';
import type { SectionOutcome } from '../../lib/vocabulary';

/**
 * A new section somebody asked for that is, or looks like, one there already
 * is. Asked about rather than made: "Format" beside "Format / use" is one
 * heading turning into two, and every tag filed after that has to pick one.
 */
export type SectionClash =
  | { kind: 'exists'; typed: string; section: string }
  | { kind: 'similar'; typed: string; suggestions: string[] };

/** The clash in an outcome of createTagSection, or null when there is none. */
export function sectionClash(typed: string, out: SectionOutcome): SectionClash | null {
  if (out.ok) return null;
  if (out.kind === 'exists') return { kind: 'exists', typed, section: out.section };
  if (out.kind === 'similar') return { kind: 'similar', typed, suggestions: out.suggestions };
  return null;
}

export function SectionClashNote({
  clash, onUse, onCreateAnyway, busy = false,
}: {
  clash: SectionClash;
  /** Go with a section there is. */
  onUse: (section: string) => void;
  /** Make the typed one after all — only offered when it is near, not the same. */
  onCreateAnyway: () => void;
  busy?: boolean;
}) {
  if (clash.kind === 'exists') {
    const custom = clash.section === 'Custom';
    return (
      <div className="note indigo" role="alert">
        <Check size={15} />
        <div className="grow">
          {custom
            ? <><b>“Custom” is where a tag with no section goes.</b> Choose “No section” instead.</>
            : <><b>“{clash.section}” already exists.</b> Did you mean that one? A second section by the same name cannot be made.</>}
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => onUse(clash.section)}>
          {custom ? 'Use No section' : `Use “${clash.section}”`}
        </button>
      </div>
    );
  }

  return (
    <div className="note" role="alert">
      <Lightbulb size={15} />
      <div className="grow">
        <b>Did you mean {clash.suggestions.length === 1 ? 'this section' : 'one of these sections'}?</b>
        {' '}“{clash.typed}” looks like {clash.suggestions.length === 1 ? 'one' : 'some'} there already {clash.suggestions.length === 1 ? 'is' : 'are'}.
        <div className="wrap-gap" style={{ marginTop: 9 }}>
          {clash.suggestions.map((s) => (
            <button key={s} type="button" className="chip" onClick={() => onUse(s)}>
              Use “{s}”
            </button>
          ))}
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          style={{ marginTop: 9 }}
          disabled={busy}
          onClick={onCreateAnyway}
        >
          {busy && <Loader2 size={13} className="spin" />}
          No, add “{clash.typed}” as a separate section
        </button>
      </div>
    </div>
  );
}
