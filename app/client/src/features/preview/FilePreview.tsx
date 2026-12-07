import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Film, Pause, Play, FileSpreadsheet, Presentation, FileArchive,
  File as FileIcon, Download, Loader2, TriangleAlert, Maximize2,
} from 'lucide-react';
import { duration, bytes } from '../../lib/format';
import { previewKind, isOoxml, extensionOf, KIND_LABEL } from '../../lib/previewKind';
import type { PreviewKind } from '../../lib/previewKind';
import { canReadOoxml, readXlsx, readDocx, readPptx, readDelimited } from '../../lib/ooxml';
import type { DocBlock, SheetData, Slide } from '../../lib/ooxml';

export interface PreviewFile {
  displayName: string;
  mimeType: string;
  sizeBytes?: number;
  durationSec?: number | null;
  dimensions?: string | null;
  seed?: string;
}

export function FilePreview({
  file, url, thumbUrl = null, height = 320, onDownload, onDuration, onMedia,
}: {
  file: PreviewFile;
  url: string | null;
  /** A preview-sized picture of an image or a video, shown first while the original loads. */
  thumbUrl?: string | null;
  height?: number;
  onDownload?: () => void;
  /** Told how long an audio or video file plays, once the browser has read it. */
  onDuration?: (seconds: number) => void;
  /** Handed the audio or video element, so something else can play it from a point. */
  onMedia?: (el: HTMLMediaElement | null) => void;
}) {
  const kind = previewKind(file.mimeType, file.displayName);

  if (!url) {
    return (
      <div className="preview-stage" style={{ minHeight: 120 }}>
        <div className="row-tight t-small"><Loader2 size={14} /> Requesting a preview link…</div>
      </div>
    );
  }

  switch (kind) {
    case 'image':
      return <ImagePreview url={url} thumbUrl={thumbUrl} file={file} height={height} />;
    case 'audio':
      return <AudioPreview url={url} file={file} onDuration={onDuration} onMedia={onMedia} />;
    case 'video':
      return <VideoPreview url={url} posterUrl={thumbUrl} file={file} onDuration={onDuration} onMedia={onMedia} />;
    case 'pdf':
      return <PdfPreview url={url} file={file} height={height} onDownload={onDownload} />;
    case 'text':
      return <TextPreview url={url} file={file} height={height} />;
    case 'table':
      return <DelimitedPreview url={url} file={file} height={height} />;
    case 'sheet':
      return <SheetPreview url={url} file={file} height={height} onDownload={onDownload} />;
    case 'word':
      return <WordPreview url={url} file={file} height={height} onDownload={onDownload} />;
    case 'slides':
      return <SlidesPreview url={url} file={file} height={height} onDownload={onDownload} />;
    default:
      return <Unsupported file={file} kind={kind} onDownload={onDownload} />;
  }
}


/**
 * A picture: Google Drive's preview-sized copy first — a few hundred KB, on
 * screen at once — and the original only if there is none, or when somebody
 * asks for it full size. A 12 MB photo used to be fetched whole to fill a box
 * 400 pixels high.
 */
function ImagePreview({
  url, thumbUrl, file, height,
}: { url: string; thumbUrl: string | null; file: PreviewFile; height: number }) {
  const [src, setSrc] = useState(thumbUrl || url);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { setSrc(thumbUrl || url); setLoaded(false); }, [thumbUrl, url]);
  return (
    <div className="preview-stage image-stage" style={{ maxHeight: height + 60 }}>
      {!loaded && <div className="preview-loading row-tight t-small"><Loader2 size={14} /> Loading the picture…</div>}
      <img
        src={src}
        alt={file.displayName}
        decoding="async"
        style={{ maxHeight: height + 40, opacity: loaded ? 1 : 0 }}
        onLoad={() => setLoaded(true)}
        // No thumbnail after all: the original, which always exists.
        onError={() => { if (src !== url) setSrc(url); }}
      />
      <a className="btn btn-secondary btn-sm preview-full" href={url} target="_blank" rel="noopener noreferrer" title="Opens the original, full size, in a new tab">
        <Maximize2 size={13} /> Full size
      </a>
    </div>
  );
}

function Stage({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return <div className="preview-stage col" style={{ gap: 10, padding: 24, textAlign: 'center', ...style }}>{children}</div>;
}

function Loading() {
  return <Stage><Loader2 size={20} color="var(--ink-3)" /><div className="t-small">Opening…</div></Stage>;
}

function Unsupported({
  file, kind, onDownload, reason,
}: { file: PreviewFile; kind: PreviewKind; onDownload?: () => void; reason?: string }) {
  const Icon = kind === 'archive' ? FileArchive : kind === 'sheet' ? FileSpreadsheet : kind === 'slides' ? Presentation : FileIcon;
  return (
    <Stage>
      <Icon size={26} color="var(--info)" />
      <div className="t-small" style={{ maxWidth: '42ch' }}>
        {reason ?? `${KIND_LABEL[kind]} files open in the application they were made for. The file itself is stored and downloadable — only the in-page viewer stops here.`}
      </div>
      <div className="t-mono t-small">
        {extensionOf(file.displayName).toUpperCase() || 'FILE'}
        {file.sizeBytes != null ? ` · ${bytes(file.sizeBytes)}` : ''}
      </div>
      {onDownload && (
        <button className="btn btn-secondary btn-sm" onClick={onDownload}><Download size={13} /> Download to open</button>
      )}
    </Stage>
  );
}

function useFetched<T>(url: string, read: (buffer: ArrayBuffer) => Promise<T> | T, deps: unknown[] = []) {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  useEffect(() => {
    let alive = true;
    setState({ data: null, error: null });
    fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`Storage returned ${r.status}`);
        return r.arrayBuffer();
      })
      .then((b) => read(b))
      .then((data) => alive && setState({ data, error: null }))
      .catch((e: Error) => alive && setState({ data: null, error: e.message }));
    return () => { alive = false; };
  }, [url, ...deps]);
  return state;
}


function PdfPreview({
  url, file, height, onDownload,
}: { url: string; file: PreviewFile; height: number; onDownload?: () => void }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <Unsupported
        file={file}
        kind="pdf"
        onDownload={onDownload}
        reason="This browser blocked the inline PDF viewer. The document is stored and downloads normally."
      />
    );
  }
  return (
    <div className="preview-stage" style={{ padding: 0, alignItems: 'stretch', overflow: 'hidden' }}>
      <object
        data={url}
        type="application/pdf"
        style={{ width: '100%', height: height + 90, border: 0, display: 'block' }}
        onError={() => setFailed(true)}
        aria-label={file.displayName}
      >
        <iframe src={url} title={file.displayName} style={{ width: '100%', height: height + 90, border: 0 }} />
      </object>
    </div>
  );
}


function TextPreview({ url, file, height }: { url: string; file: PreviewFile; height: number }) {
  const { data, error } = useFetched(url, (b) => new TextDecoder().decode(b).slice(0, 200_000));
  if (error) return <Stage><TriangleAlert size={22} color="var(--danger)" /><div className="t-small">{error}</div></Stage>;
  if (data == null) return <Loading />;

  const pretty = file.displayName.endsWith('.json')
    ? (() => { try { return JSON.stringify(JSON.parse(data), null, 2); } catch { return data; } })()
    : data;

  return (
    <div className="preview-stage" style={{ alignItems: 'stretch', padding: 0 }}>
      <pre
        style={{
          margin: 0, padding: 18, fontFamily: 'var(--mono)', fontSize: 14.5, lineHeight: 1.7,
          whiteSpace: 'pre-wrap', maxHeight: height, overflowY: 'auto', color: 'var(--ink-2)', width: '100%',
        }}
      >
        {pretty}
      </pre>
    </div>
  );
}


function Grid({ rows, height }: { rows: string[][]; height: number }) {
  if (rows.length === 0) return <div className="t-small" style={{ padding: 18 }}>This sheet is empty.</div>;
  const [head, ...body] = rows;
  return (
    <div style={{ maxHeight: height, overflow: 'auto', width: '100%' }}>
      <table className="tbl" style={{ fontSize: 14.5 }}>
        <thead>
          <tr>{head.map((cell, i) => <th key={i}>{cell}</th>)}</tr>
        </thead>
        <tbody>
          {body.map((row, r) => (
            <tr key={r} style={{ cursor: 'default' }}>
              {head.map((_, c) => (
                <td key={c} style={{ fontFamily: /^[\d.,₹%-]+$/.test(row[c] ?? '') ? 'var(--mono)' : undefined }}>
                  {row[c] ?? ''}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DelimitedPreview({ url, file, height }: { url: string; file: PreviewFile; height: number }) {
  const delimiter = file.displayName.endsWith('.tsv') ? '\t' : ',';
  const { data, error } = useFetched(url, (b) => readDelimited(new TextDecoder().decode(b), delimiter), [delimiter]);
  if (error) return <Stage><TriangleAlert size={22} color="var(--danger)" /><div className="t-small">{error}</div></Stage>;
  if (!data) return <Loading />;
  return (
    <div className="preview-stage" style={{ alignItems: 'stretch', padding: 0, overflow: 'hidden' }}>
      <Grid rows={data} height={height} />
      <div className="t-small" style={{ padding: '8px 14px', borderTop: '1px solid var(--line)', fontSize: 14 }}>
        {data.length - 1} rows · read in the browser, straight from storage
      </div>
    </div>
  );
}

function SheetPreview({
  url, file, height, onDownload,
}: { url: string; file: PreviewFile; height: number; onDownload?: () => void }) {
  const readable = isOoxml(file.displayName) && canReadOoxml();
  const { data, error } = useFetched<SheetData[]>(url, (b) => (readable ? readXlsx(b) : Promise.resolve([])), [readable]);
  const [active, setActive] = useState(0);

  if (!readable) {
    return (
      <Unsupported
        file={file} kind="sheet" onDownload={onDownload}
        reason={
          canReadOoxml()
            ? 'This is a legacy Excel file (.xls). Save it as .xlsx to preview it here — the file itself downloads and opens normally.'
            : 'This browser cannot unpack Office files in the page. The spreadsheet downloads and opens normally.'
        }
      />
    );
  }
  if (error) return <Unsupported file={file} kind="sheet" onDownload={onDownload} reason={`Could not read the workbook (${error}).`} />;
  if (!data) return <Loading />;
  if (data.length === 0) return <Unsupported file={file} kind="sheet" onDownload={onDownload} reason="No worksheets found in this workbook." />;

  return (
    <div className="preview-stage" style={{ alignItems: 'stretch', padding: 0, overflow: 'hidden' }}>
      {data.length > 1 && (
        <div className="tabs" style={{ padding: '0 10px' }}>
          {data.map((sheet, i) => (
            <button key={sheet.name} className={`tab ${active === i ? 'on' : ''}`} onClick={() => setActive(i)}>
              {sheet.name}
            </button>
          ))}
        </div>
      )}
      <Grid rows={data[active].rows} height={height} />
      <div className="t-small" style={{ padding: '8px 14px', borderTop: '1px solid var(--line)', fontSize: 14 }}>
        {data[active].rows.length} rows · values only — formatting, formulas and charts are not rendered
      </div>
    </div>
  );
}


function WordPreview({
  url, file, height, onDownload,
}: { url: string; file: PreviewFile; height: number; onDownload?: () => void }) {
  const readable = isOoxml(file.displayName) && canReadOoxml();
  const { data, error } = useFetched<DocBlock[]>(url, (b) => (readable ? readDocx(b) : Promise.resolve([])), [readable]);

  if (!readable) {
    return (
      <Unsupported
        file={file} kind="word" onDownload={onDownload}
        reason={
          canReadOoxml()
            ? 'This is a legacy Word file (.doc). Save it as .docx to preview it here — the file itself downloads and opens normally.'
            : 'This browser cannot unpack Office files in the page. The document downloads and opens normally.'
        }
      />
    );
  }
  if (error) return <Unsupported file={file} kind="word" onDownload={onDownload} reason={`Could not read the document (${error}).`} />;
  if (!data) return <Loading />;

  return (
    <div className="preview-stage" style={{ alignItems: 'stretch', padding: 0 }}>
      <div style={{ maxHeight: height, overflowY: 'auto', padding: '20px 22px', width: '100%' }}>
        {data.map((block, i) =>
          block.text.trim() === '' ? (
            <div key={i} style={{ height: 10 }} />
          ) : block.heading ? (
            <h3 key={i} className="t-h3" style={{ margin: '14px 0 6px' }}>{block.text}</h3>
          ) : (
            <p key={i} className="t-body" style={{ margin: '0 0 8px' }}>{block.text}</p>
          ),
        )}
      </div>
      <div className="t-small" style={{ padding: '8px 14px', borderTop: '1px solid var(--line)', fontSize: 14 }}>
        Text only — images, tables and styling are not rendered in the preview
      </div>
    </div>
  );
}


function SlidesPreview({
  url, file, height, onDownload,
}: { url: string; file: PreviewFile; height: number; onDownload?: () => void }) {
  const readable = isOoxml(file.displayName) && canReadOoxml();
  const { data, error } = useFetched<Slide[]>(url, (b) => (readable ? readPptx(b) : Promise.resolve([])), [readable]);

  if (!readable || error) {
    return (
      <Unsupported
        file={file} kind="slides" onDownload={onDownload}
        reason={error ? `Could not read the deck (${error}).` : 'This deck cannot be unpacked in the page. It downloads and opens normally.'}
      />
    );
  }
  if (!data) return <Loading />;

  return (
    <div className="preview-stage" style={{ alignItems: 'stretch', padding: 0 }}>
      <div style={{ maxHeight: height, overflowY: 'auto', padding: 16, width: '100%', display: 'grid', gap: 12 }}>
        {data.map((slide) => (
          <div key={slide.index} className="panel" style={{ boxShadow: 'none' }}>
            <div className="panel-body" style={{ padding: 14 }}>
              <div className="eyebrow" style={{ marginBottom: 6 }}>Slide {slide.index}</div>
              {slide.lines.map((line, i) => (
                <div key={i} className={i === 0 ? 't-h3' : 't-small'} style={{ marginBottom: 4 }}>{line}</div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}


/** A media element's duration, when it is a real number of seconds. */
const mediaSeconds = (el: HTMLMediaElement) => (Number.isFinite(el.duration) && el.duration > 0 ? el.duration : null);

function VideoPreview({
  url, posterUrl, file, onDuration, onMedia,
}: {
  url: string;
  posterUrl?: string | null;
  file: PreviewFile;
  onDuration?: (s: number) => void;
  onMedia?: (el: HTMLMediaElement | null) => void;
}) {
  const [broken, setBroken] = useState(false);
  useEffect(() => { if (broken) onMedia?.(null); }, [broken, onMedia]);

  if (broken) {
    return (
      <Stage>
        <Film size={26} color="var(--spark-deep)" />
        <div className="t-small" style={{ maxWidth: '42ch' }}>
          The browser could not decode this file. Video streams from storage over HTTP Range
          requests with no transcoding service in the path — a real file plays here; the
          seeded demo files carry placeholder payloads.
        </div>
        <div className="t-mono t-small">
          {file.dimensions ?? extensionOf(file.displayName).toUpperCase()}
          {file.durationSec ? ` · ${duration(file.durationSec)}` : ''}
        </div>
      </Stage>
    );
  }

  return (
    <div className="preview-stage" style={{ padding: 0, alignItems: 'stretch' }}>
      <video
        ref={onMedia}
        src={url}
        // Drive's still of the video, on screen while the first frames load.
        poster={posterUrl ?? undefined}
        controls
        playsInline
        preload="metadata"
        onLoadedMetadata={(e) => { const s = mediaSeconds(e.currentTarget); if (s) onDuration?.(s); }}
        onError={() => setBroken(true)}
        style={{ width: '100%', maxHeight: 380, background: '#000', display: 'block' }}
      />
    </div>
  );
}


function AudioPreview({
  url, file, onDuration, onMedia,
}: {
  url: string;
  file: PreviewFile;
  onDuration?: (s: number) => void;
  onMedia?: (el: HTMLMediaElement | null) => void;
}) {
  const ref = useRef<HTMLAudioElement | null>(null);
  // Stable, or every render would hand the element over again.
  const attach = useCallback((el: HTMLAudioElement | null) => { ref.current = el; onMedia?.(el); }, [onMedia]);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [len, setLen] = useState(file.durationSec ?? 0);

  const bars = useMemo(() => {
    const seed = file.seed ?? file.displayName;
    return Array.from({ length: 64 }, (_, i) => {
      let h = 0;
      const s = `${seed}${i}`;
      for (let j = 0; j < s.length; j += 1) h = (h * 31 + s.charCodeAt(j)) | 0;
      return 18 + (Math.abs(h) % 82);
    });
  }, [file.seed, file.displayName]);

  const seek = (fraction: number) => {
    if (ref.current && len) {
      ref.current.currentTime = fraction * len;
      setPos(fraction * len);
    }
  };

  return (
    <div className="preview-stage col" style={{ gap: 12, padding: 18, alignItems: 'stretch' }}>
      <audio
        ref={attach}
        src={url}
        // Played or paused from outside — a chapter, the keyboard — the button follows.
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onLoadedMetadata={(e) => {
          const s = mediaSeconds(e.currentTarget);
          setLen(s || file.durationSec || 0);
          if (s) onDuration?.(s);
        }}
        onTimeUpdate={(e) => setPos(e.currentTarget.currentTime)}
        onEnded={() => setPlaying(false)}
        preload="metadata"
      />
      <div className="row" style={{ gap: 14 }}>
        <button
          className="btn btn-primary btn-icon"
          style={{ width: 40, height: 40, borderRadius: 12 }}
          onClick={() => {
            if (!ref.current) return;
            if (playing) ref.current.pause();
            else void ref.current.play().catch(() => setPlaying(false));
          }}
          aria-label={playing ? 'Pause' : 'Play'}
        >
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>

        <div
          className="wavebars grow"
          role="slider"
          aria-label="Seek"
          aria-valuenow={Math.round(pos)}
          aria-valuemax={Math.round(len)}
          aria-valuemin={0}
          tabIndex={0}
          style={{ cursor: 'pointer', padding: 0 }}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            seek((e.clientX - rect.left) / rect.width);
          }}
        >
          {bars.map((h, i) => (
            <i key={i} className={len && i / bars.length <= pos / len ? 'played' : ''} style={{ height: `${h}%` }} />
          ))}
        </div>

        <span className="t-mono t-small" style={{ minWidth: 78, textAlign: 'right' }}>
          {duration(pos)} / {duration(len)}
        </span>
      </div>
      <div className="t-small" style={{ fontSize: 14 }}>
        Streaming directly from storage with a signed link · seeking uses HTTP Range
      </div>
    </div>
  );
}
