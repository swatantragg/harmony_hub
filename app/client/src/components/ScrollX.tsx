import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';

/**
 * A table wider than its panel, scrolled sideways three ways: the usual bar
 * under it; the same bar over it, which stays in view under the top bar while
 * the table is on screen; and holding the right mouse button down and dragging.
 *
 * While the table is wider than the panel, the right button pans it instead of
 * opening the browser's menu — on Linux that menu opens the moment the button
 * goes down, so it cannot wait to see whether the mouse moves. A table that
 * fits keeps the browser's menu.
 */
export function ScrollX({ children, label }: { children: ReactNode; label: string }) {
  const top = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [wide, setWide] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [panning, setPanning] = useState(false);
  const drag = useRef<{ id: number; x: number; left: number } | null>(null);

  const measure = () => {
    const b = body.current;
    if (!b) return;
    setWidth(b.scrollWidth);
    setWide(b.scrollWidth > b.clientWidth + 1);
  };

  // Every render: the rows change with the page, the filter and the sort.
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    const b = body.current;
    if (!b || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(b);
    for (const child of Array.from(b.children)) ro.observe(child);
    return () => ro.disconnect();
  }, []);

  // Setting the same scrollLeft fires nothing, so the two cannot chase each other.
  const fromTop = () => {
    const t = top.current; const b = body.current;
    if (t && b && b.scrollLeft !== t.scrollLeft) b.scrollLeft = t.scrollLeft;
  };
  const fromBody = () => {
    const t = top.current; const b = body.current;
    if (!b) return;
    if (t && t.scrollLeft !== b.scrollLeft) t.scrollLeft = b.scrollLeft;
    setScrolled(b.scrollLeft > 0);
  };

  const stop = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    if (e.currentTarget.hasPointerCapture?.(d.id)) e.currentTarget.releasePointerCapture(d.id);
    drag.current = null;
    setPanning(false);
  };

  return (
    <div className={`scrollx ${wide ? 'wide' : ''} ${scrolled ? 'scrolled' : ''} ${panning ? 'panning' : ''}`}>
      <div className="scrollx-rail" hidden={!wide}>
        <div className="scrollx-hint">Scroll sideways with this bar, or hold the right mouse button down and drag.</div>
        <div className="scrollx-top" ref={top} onScroll={fromTop} aria-hidden>
          <div style={{ width, height: 1 }} />
        </div>
      </div>
      <div
        className="table-scroll scrollx-body"
        ref={body}
        role="region"
        aria-label={label}
        tabIndex={wide ? 0 : undefined}
        onScroll={fromBody}
        // The right button pans; it must not also start selecting text.
        onMouseDown={(e) => { if (e.button === 2 && wide) e.preventDefault(); }}
        onPointerDown={(e) => {
          if (e.button !== 2 || e.pointerType !== 'mouse' || !wide) return;
          window.getSelection()?.removeAllRanges();
          drag.current = { id: e.pointerId, x: e.clientX, left: e.currentTarget.scrollLeft };
          e.currentTarget.setPointerCapture?.(e.pointerId);
          setPanning(true);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId) return;
          if (!(e.buttons & 2)) { stop(e); return; }
          e.currentTarget.scrollLeft = d.left - (e.clientX - d.x);
        }}
        onPointerUp={stop}
        onPointerCancel={stop}
        onLostPointerCapture={() => { drag.current = null; setPanning(false); }}
        onContextMenu={(e) => { if (wide) e.preventDefault(); }}
      >
        {children}
      </div>
    </div>
  );
}
