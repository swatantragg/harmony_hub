import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Check, ChevronDown, Copy, HelpCircle, Link2, Share2 } from 'lucide-react';
import { useToast } from '../../components/ui';
import { copyText } from '../../lib/clipboard';
import {
  editorGuideAsText, editorGuideUrl, faqAsText, findAnswers, looksLikeQuestion, type FaqItem,
} from '../../lib/faq';

/** Copies, and says so on the button itself. */
function CopyTextButton({ text, label, icon: Icon = Copy, primary = false }: { text: () => string; label: string; icon?: typeof Copy; primary?: boolean }) {
  const [copied, setCopied] = useState(false);
  const toast = useToast();
  useEffect(() => {
    if (!copied) return undefined;
    const t = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(t);
  }, [copied]);
  return (
    <button
      type="button"
      className={`btn btn-sm ${primary ? 'btn-primary' : 'btn-secondary'}`}
      onClick={async () => {
        if (await copyText(text())) setCopied(true);
        else toast({ kind: 'danger', title: 'Could not copy', body: 'Select the text and copy it by hand.' });
      }}
    >
      {copied ? <Check size={14} /> : <Icon size={14} />} {copied ? 'Copied' : label}
    </button>
  );
}

/** An answer: what to know, what to do in order, and what goes wrong. */
export function FaqBody({ item }: { item: FaqItem }) {
  return (
    <div className="faq-body">
      {item.text && <p>{item.text}</p>}
      {item.steps && <ol>{item.steps.map((s) => <li key={s}>{s}</li>)}</ol>}
      {item.note && <p className="faq-note"><b>Good to know:</b> {item.note}</p>}
    </div>
  );
}

/** One question. Opened by a link or a search, it scrolls to itself. */
export function FaqEntry({ item, open, linked = false, share = true, onToggle }: {
  item: FaqItem; open: boolean;
  /** Came here for this one: bring it into view. */
  linked?: boolean;
  share?: boolean;
  onToggle: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (linked) ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, [linked]);
  return (
    <div ref={ref} className={`faq-item ${open ? 'open' : ''} ${linked ? 'linked' : ''}`} id={`faq-${item.id}`}>
      <h4>
        <button type="button" className="faq-q" aria-expanded={open} aria-controls={`faq-${item.id}-a`} onClick={onToggle}>
          <span className="grow">{item.q}</span>
          <ChevronDown size={17} aria-hidden />
        </button>
      </h4>
      {open && (
        <div id={`faq-${item.id}-a`} className="faq-a">
          <FaqBody item={item} />
          {share && (
            <div className="row-tight faq-share">
              <CopyTextButton text={() => faqAsText(item)} label="Copy answer" />
              {item.app && <CopyTextButton text={() => editorGuideUrl(item.id)} label="Copy link for an editor" icon={Link2} />}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Sending the export guide: its link, all of it as text, or the phone's own share sheet. */
export function ShareEditorGuide() {
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  return (
    <div className="row-tight faq-share">
      <CopyTextButton text={() => editorGuideUrl()} label="Copy link to the guide" icon={Link2} primary />
      <CopyTextButton text={editorGuideAsText} label="Copy as text" />
      {canShare && (
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => { navigator.share({ title: 'How to export your timeline', url: editorGuideUrl() }).catch(() => {}); }}
        >
          <Share2 size={14} /> Send
        </button>
      )}
      <a className="btn btn-ghost btn-sm" href="#/editor-guide" target="_blank" rel="noreferrer">See it</a>
    </div>
  );
}

/** Above Home's results when the search was a question: the answer, and the others close to it. */
export function SearchAnswers({ q }: { q: string }) {
  const answers = looksLikeQuestion(q) ? findAnswers(q, 4) : [];
  if (!answers.length) return null;
  const [best, ...others] = answers;
  return (
    <section className="panel search-answer" aria-label="Answer">
      <div className="panel-body stack-3">
        <div className="row-tight"><HelpCircle size={16} color="var(--indigo)" /><span className="eyebrow">Answer</span></div>
        <h2 className="t-h2" style={{ margin: 0 }}>{best.q}</h2>
        <FaqBody item={best} />
        <div className="row-tight faq-share">
          <CopyTextButton text={() => faqAsText(best)} label="Copy answer" />
          {best.app && <CopyTextButton text={() => editorGuideUrl(best.id)} label="Copy link for an editor" icon={Link2} />}
          <Link className="btn btn-ghost btn-sm" to={`/help?faq=${best.id}`}>All questions</Link>
        </div>
        {others.length > 0 && (
          <div className="t-small">
            <span className="muted">Close to this: </span>
            {others.map((o, i) => (
              <span key={o.id}>{i > 0 && ' · '}<Link className="link-btn" to={`/help?faq=${o.id}`}>{o.q}</Link></span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
