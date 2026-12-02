import {
  useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';

/**
 * The "i" beside a heading or a field.
 *
 * What a page is for, how something works, what a button will do: all of it
 * used to be printed on every screen, every time, above the thing somebody came
 * to use. It lives here now — hover the "i" (or focus it, or tap it on a phone)
 * and it opens; move away, press Escape or tap elsewhere and it closes.
 *
 * The bubble is portalled to <body> and placed against the viewport, so a panel
 * with `overflow: hidden`, a table or a modal never clips it.
 */
export function InfoTip({
  label, children, size = 15, className = '',
}: { label: string; children: ReactNode; size?: number; className?: string }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const pinned = useRef(false);
  const closing = useRef<number | undefined>(undefined);
  const button = useRef<HTMLButtonElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const id = useId();

  const show = () => {
    window.clearTimeout(closing.current);
    setOpen(true);
  };
  // A short grace period, so the pointer can travel from the "i" into the bubble.
  const hide = () => {
    window.clearTimeout(closing.current);
    closing.current = window.setTimeout(() => { if (!pinned.current) setOpen(false); }, 140);
  };
  const close = () => {
    window.clearTimeout(closing.current);
    pinned.current = false;
    setOpen(false);
  };

  useEffect(() => () => window.clearTimeout(closing.current), []);

  // Placed below the "i", or above it when there is no room below, and kept
  // eight pixels inside the screen either side.
  useLayoutEffect(() => {
    if (!open) { setPos(null); return undefined; }
    const place = () => {
      const anchor = button.current?.getBoundingClientRect();
      const box = bubble.current?.getBoundingClientRect();
      if (!anchor || !box) return;
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const vh = window.innerHeight;
      const left = Math.min(Math.max(8, anchor.left + anchor.width / 2 - box.width / 2), Math.max(8, vw - box.width - 8));
      const below = anchor.bottom + 8;
      const top = below + box.height > vh - 8 && anchor.top - box.height - 8 > 8 ? anchor.top - box.height - 8 : below;
      setPos({ top, left });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    const onDown = (e: PointerEvent | MouseEvent) => {
      const t = e.target as Node;
      if (button.current?.contains(t) || bubble.current?.contains(t)) return;
      close();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('mousedown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('mousedown', onDown, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={button}
        type="button"
        className={`info-tip ${className}`}
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={() => { if (!pinned.current) hide(); }}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          // A tap keeps it open; a second tap, Escape or a tap elsewhere closes it.
          if (pinned.current) { close(); return; }
          pinned.current = true;
          show();
        }}
      >
        <Info size={size} aria-hidden />
      </button>
      {open && createPortal(
        <div
          ref={bubble}
          id={id}
          role="tooltip"
          className="info-pop"
          style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: 'hidden' }}
          onMouseEnter={show}
          onMouseLeave={hide}
        >
          {children}
        </div>,
        document.body,
      )}
    </>
  );
}

/** A page title with its "i": the explanation that used to sit under every heading. */
export function PageTitle({
  title, info, label, as: Tag = 'h1', className = 't-h1', style,
}: {
  title: ReactNode;
  info?: ReactNode;
  label?: string;
  as?: 'h1' | 'h2' | 'h3';
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div className="title-row">
      <Tag className={className} style={style}>{title}</Tag>
      {info && <InfoTip label={label ?? `About ${typeof title === 'string' ? title : 'this'}`}>{info}</InfoTip>}
    </div>
  );
}
