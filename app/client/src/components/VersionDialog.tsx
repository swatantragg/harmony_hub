// The version tag, and what clicking it opens: what this version changed, and
// every version before it.

import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { Modal } from './ui';
import { BUILD_TAG } from '../lib/version';
import { RELEASE_NOTES, type ReleaseNote } from '../lib/releaseNotes';
import { date } from '../lib/format';

/** A release's day as written, at noon so no time zone moves it a day. */
const day = (iso: string) => date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00` : iso);

function Notes({ note }: { note: ReleaseNote }) {
  return (
    <>
      <p className="version-headline">{note.headline}</p>
      {note.highlights.length > 0 && (
        <ul className="version-notes">
          {note.highlights.map((line) => <li key={line}>{line}</li>)}
        </ul>
      )}
    </>
  );
}

export function VersionDialog({ onClose }: { onClose: () => void }) {
  const current = RELEASE_NOTES.find((r) => r.version === BUILD_TAG) ?? null;
  const earlier = RELEASE_NOTES.filter((r) => r !== current);

  return (
    <Modal
      title="What’s new"
      subtitle={(
        <>
          GCloud <span className="version-tag">{BUILD_TAG}</span>
          {current && <> · {day(current.date)}</>}
        </>
      )}
      width="wide"
      onClose={onClose}
      footer={<button type="button" className="btn btn-primary" onClick={onClose}>Close</button>}
    >
      <div className="stack-4 version-dialog">
        {current ? (
          <section aria-label={`In ${current.version}`}>
            <div className="row-tight eyebrow" style={{ marginBottom: 8 }}>
              <Sparkles size={13} aria-hidden /> In this version
            </div>
            <Notes note={current} />
          </section>
        ) : (
          <p className="t-small">No notes for {BUILD_TAG} yet.</p>
        )}

        {earlier.length > 0 && (
          <section aria-label="Earlier versions">
            <div className="eyebrow" style={{ marginBottom: 8 }}>Earlier versions</div>
            <div className="stack-2">
              {earlier.map((note) => (
                <details key={note.version} className="version-earlier">
                  <summary>
                    <span className="version-tag">{note.version}</span>
                    <span className="t-small"> · {day(note.date)}</span>
                    <span className="version-summary">{note.headline}</span>
                  </summary>
                  <ul className="version-notes">
                    {note.highlights.map((line) => <li key={line}>{line}</li>)}
                  </ul>
                </details>
              ))}
            </div>
          </section>
        )}
      </div>
    </Modal>
  );
}

/** The version as a button: clicking it says what changed. */
export function VersionButton({ className = 'build-tag', onOpen }: { className?: string; onOpen?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => { onOpen?.(); setOpen(true); }}
        aria-haspopup="dialog"
        aria-label={`Version ${BUILD_TAG} — what’s new`}
        title="What’s new in this version"
      >
        {BUILD_TAG}
      </button>
      {open && <VersionDialog onClose={() => setOpen(false)} />}
    </>
  );
}
