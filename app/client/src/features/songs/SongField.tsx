import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { normaliseTag } from '../../lib/vocabulary';
import { api } from '../../lib/api';
import { Select } from '../../components/Select';
import { InfoTip } from '../../components/InfoTip';
import type { DirectoryEntry } from '../directory/Directory';

/**
 * The Song field's value: `release:<id>` for a name with a release in the
 * catalogue, `tag:<key>` for one that is only a tag in the Song section.
 */
const songValue = (e: Pick<DirectoryEntry, 'key' | 'releaseId'>) => (e.releaseId ? `release:${e.releaseId}` : `tag:${e.key}`);
const keyOfName = (name: string) => normaliseTag(name) || name.trim().toLowerCase();

/**
 * Which song a file — or the files of a folder — was made for. The songs are
 * the Songs page's: every tag in the Song section, and every release in the
 * catalogue. Choosing one tags it, so it shows on that song's page and search
 * finds it by it; a song with a release also sets `songId`.
 */
export function SongField({
  songId, onSongId, tags, onTags, currentTitle, required = false, info, noneLabel = 'No song', noneHint,
}: {
  songId: string;
  onSongId: (id: string) => void;
  tags: string[];
  onTags: (update: (prev: string[]) => string[]) => void;
  /** The name of the release `songId` is, for until the list arrives. */
  currentTitle?: string | null;
  required?: boolean;
  info: React.ReactNode;
  noneLabel?: string;
  noneHint: string;
}) {
  const { data: songDir, isPending: loading, isError: failed, refetch } = useQuery({
    queryKey: ['directory', 'songs'],
    queryFn: () => api<{ data: DirectoryEntry[] }>('/directory/songs'),
    staleTime: 60_000,
  });
  const entries = useMemo(() => songDir?.data ?? [], [songDir]);
  const byKey = useMemo(() => new Map(entries.map((e) => [e.key, e])), [entries]);

  /** The Song tag on it now, as a directory entry — the first, if several. */
  const tagEntry = useMemo(() => {
    for (const t of tags) {
      const e = byKey.get(keyOfName(t));
      if (e?.tagged) return e;
    }
    return null;
  }, [tags, byKey]);

  const current = songId ? entries.find((e) => e.releaseId === songId) ?? null : tagEntry;
  const selected = songId ? `release:${songId}` : current ? songValue(current) : '';

  const options = useMemo(() => {
    const out = [
      { value: '', label: noneLabel, hint: noneHint, pinned: true },
      ...entries.map((e) => ({
        value: songValue(e),
        label: e.name,
        hint: e.release && e.tagged ? 'Song tag · release in the catalogue' : e.release ? 'Release in the catalogue' : 'Song tag',
        meta: e.fileCount > 0 ? `${e.fileCount} file${e.fileCount === 1 ? '' : 's'}` : undefined,
      })),
    ];
    // Until the list arrives — or if the release is not in it — the song still
    // shows by name rather than as nothing.
    if (songId && !entries.some((e) => e.releaseId === songId)) {
      out.push({ value: `release:${songId}`, label: currentTitle ?? 'This file’s release', hint: 'Release in the catalogue', meta: undefined });
    }
    return out;
  }, [entries, songId, currentTitle, noneLabel, noneHint]);

  const choose = (value: string) => {
    const next = value.startsWith('release:')
      ? entries.find((e) => e.releaseId === value.slice('release:'.length)) ?? null
      : value.startsWith('tag:') ? byKey.get(value.slice('tag:'.length)) ?? null : null;
    // The song tag goes with the song: the old one off, the new one on.
    onTags((prev) => {
      let out = prev;
      if (current?.tagged) out = out.filter((t) => keyOfName(t) !== current.key);
      if (next?.tagged && !out.some((t) => keyOfName(t) === next.key)) out = [...out, next.name];
      return out;
    });
    onSongId(next?.releaseId ?? (value.startsWith('release:') ? value.slice('release:'.length) : ''));
  };

  return (
    <div className="field">
      <div className="label-row">
        <label className="label">Song{required && <span className="req-mark" aria-hidden>*</span>}</label>
        <InfoTip label="About the song" className="sm" size={12}>{info}</InfoTip>
        {loading && <span className="hint row-tight"><Loader2 size={12} className="spin" /> Loading songs…</span>}
      </div>
      <Select
        // Until the songs arrive, something on a Song tag would read "No song",
        // which is not true yet; the placeholder says they are coming.
        value={loading && !songId ? '\u0000loading' : selected}
        placeholder="Loading songs…"
        onChange={choose}
        options={options}
        searchable
        searchPlaceholder="Find a song"
        ariaLabel="Song"
        loading={loading}
        loadingLabel="Loading songs from the Songs page…"
      />
      {failed && (
        <div className="field-problem" role="alert">
          The songs could not be loaded.
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => refetch()}>Try again</button>
        </div>
      )}
      {!loading && !failed && entries.length === 0 && (
        <div className="hint">No songs yet. Add one to the Song section in Manage tags, or as a tag below, and it is listed here.</div>
      )}
    </div>
  );
}
