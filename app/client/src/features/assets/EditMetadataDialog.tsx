import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { normaliseTag, useAssetTypes, useTagSections } from '../../lib/vocabulary';
import { AlertTriangle, Info, Link2, Loader2, Plus, X } from 'lucide-react';
import { Modal, useDebounced, useToast } from '../../components/ui';
import { Select } from '../../components/Select';
import { DateField } from '../../components/DateField';
import { TagPicker } from '../tagging/TagPicker';
import { TypePicker } from '../tagging/TypePicker';
import { FolderPicker } from '../folders/FolderPicker';
import { LanguagePicker } from '../../components/LanguagePicker';
import { CONTENT_STAGES, REMARKS_MAX, carriesLanguage, familyOf } from '../../lib/assetTypes';
import { api } from '../../lib/api';
import type { Asset } from '../../lib/types';
import { LINK_INFO, linkProblem, LINKS_MAX } from './links';
import { InfoTip } from '../../components/InfoTip';
import type { DirectoryEntry } from '../directory/Directory';

export { REMARKS_MAX };

// Content stage is required here, so there is no "Not set" to choose: a file
// that has none shows the placeholder until somebody picks one.
const STAGE_OPTIONS = CONTENT_STAGES.map((s) => ({ value: s, label: s }));

/**
 * Tag sections a file needs at least one tag from before its details can be
 * saved — the label's sheet asks for them on every file.
 */
// V6.3.1: Format / use is gone, and Production Stage is the Content stage field.
export const REQUIRED_TAG_SECTIONS = ['Media Format'];

/** The stages that make an edit final (server/src/catalogue.js, FINAL_STAGES). */
const isFinalStage = (stage: string) => ['Final approved assets', 'Published / used assets'].includes(stage);

/** "Video" for a video: the Media Format tag a file's family suggests. */
const MEDIA_FORMAT_FOR: Record<string, string> = {
  Audio: 'Audio', Video: 'Video', Image: 'Image', Document: 'Document',
};

/**
 * The Song field's value: `release:<id>` for a name with a release in the
 * catalogue, `tag:<key>` for one that is only a tag in the Song section.
 */
const songValue = (e: Pick<DirectoryEntry, 'key' | 'releaseId'>) => (e.releaseId ? `release:${e.releaseId}` : `tag:${e.key}`);

/**
 * Everything about a file in one place — its name, what it is, where it is in
 * its life, when it was shot, notes about it, its song, folder, language,
 * description and tags — the way "Edit folder" has a folder's. The bytes in
 * Google Drive are never touched; a new name renames the Drive file too.
 */
export function EditMetadataDialog({ asset, onClose }: { asset: Asset; onClose: () => void }) {
  const [name, setName] = useState(asset.displayName);
  const [type, setType] = useState(asset.type);
  const [contentStage, setContentStage] = useState(asset.contentStage ?? '');
  const [shootDate, setShootDate] = useState(asset.shootDate ?? '');
  const [remarks, setRemarks] = useState(asset.remarks ?? '');
  const [description, setDescription] = useState(asset.description);
  const [tags, setTags] = useState<string[]>(asset.tags);
  const [language, setLanguage] = useState(asset.languageSource === 'file' ? asset.language ?? '' : '');
  const [folderId, setFolderId] = useState(asset.folderId ?? '');
  const [songId, setSongId] = useState(asset.songId ?? '');
  const [attempted, setAttempted] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const [links, setLinks] = useState<{ url: string; label: string }[]>(
    () => (asset.links ?? []).map((l) => ({ url: l.url, label: l.label ?? '' })),
  );
  const qc = useQueryClient();
  const linkProblems = links.map((l) => linkProblem(l.url));
  const linksBlocked = linkProblems.some(Boolean);
  const setLink = (i: number, patch: Partial<{ url: string; label: string }>) =>
    setLinks((prev) => prev.map((l, at) => (at === i ? { ...l, ...patch } : l)));
  const addLink = () => setLinks((prev) => (prev.length >= LINKS_MAX ? prev : [...prev, { url: '', label: '' }]));
  const removeLink = (i: number) => setLinks((prev) => prev.filter((_, at) => at !== i));
  const toast = useToast();

  const { data: typeData } = useAssetTypes();
  const family = typeData?.data.find((t) => t.type === type)?.family ?? familyOf(type);
  const speaks = carriesLanguage(family);

  const folderChanged = (asset.folderId ?? '') !== folderId;
  const songChanged = (asset.songId ?? '') !== songId;
  const nameChanged = name.trim() !== asset.displayName;

  // The same checks a rename makes — characters, the extension, a clash with
  // another file in the same place — before Save, not after it.
  const typedName = useDebounced(name, 220);
  const [nameProblems, setNameProblems] = useState<string[]>([]);
  useEffect(() => {
    if (typedName.trim() === asset.displayName) { setNameProblems([]); return undefined; }
    let alive = true;
    api<{ ok: boolean; problems: string[] }>(`/assets/${asset.assetId}/rename/check`, {
      method: 'POST',
      body: { displayName: typedName.trim(), allowExtensionChange: false },
    })
      .then((r) => { if (alive) setNameProblems(r.ok ? [] : r.problems); })
      .catch(() => {});
    return () => { alive = false; };
  }, [typedName, asset.assetId, asset.displayName]);
  const nameBlocked = !name.trim() || (nameChanged && nameProblems.length > 0);

  // The songs are the Songs page's: every tag in the Song section, and every
  // release in the catalogue. Choosing one tags the file with it, so it shows
  // on that song's page and search finds it by it; a song with a release also
  // puts the file on the release.
  const { data: songDir, isPending: songsLoading, isError: songsFailed, refetch: refetchSongs } = useQuery({
    queryKey: ['directory', 'songs'],
    queryFn: () => api<{ data: DirectoryEntry[] }>('/directory/songs'),
    staleTime: 60_000,
  });
  const songEntries = songDir?.data ?? [];
  const songByKey = useMemo(() => new Map(songEntries.map((e) => [e.key, e])), [songEntries]);
  const keyOfName = (name: string) => normaliseTag(name) || name.trim().toLowerCase();

  /** The Song tag on the file now, as a directory entry — the first, if several. */
  const songTagEntry = useMemo(() => {
    for (const t of tags) {
      const e = songByKey.get(keyOfName(t));
      if (e?.tagged) return e;
    }
    return null;
  }, [tags, songByKey]);

  const currentSong = songId
    ? songEntries.find((e) => e.releaseId === songId) ?? null
    : songTagEntry;
  const songSelected = songId ? `release:${songId}` : currentSong ? songValue(currentSong) : '';

  const songOptions = useMemo(() => {
    const out = [
      { value: '', label: 'No song', hint: 'This file was not made for one song', pinned: true },
      ...songEntries.map((e) => ({
        value: songValue(e),
        label: e.name,
        hint: e.release && e.tagged ? 'Song tag · release in the catalogue' : e.release ? 'Release in the catalogue' : 'Song tag',
        meta: e.fileCount > 0 ? `${e.fileCount} file${e.fileCount === 1 ? '' : 's'}` : undefined,
      })),
    ];
    // Until the list arrives — or if the file's release is not in it — the
    // song the file is on still shows by name rather than as nothing.
    if (songId && !songEntries.some((e) => e.releaseId === songId)) {
      out.push({ value: `release:${songId}`, label: asset.songTitle ?? 'This file’s release', hint: 'Release in the catalogue', meta: undefined });
    }
    return out;
  }, [songEntries, songId, asset.songTitle]);

  const chooseSong = (value: string) => {
    const next = value.startsWith('release:')
      ? songEntries.find((e) => e.releaseId === value.slice('release:'.length)) ?? null
      : value.startsWith('tag:') ? songByKey.get(value.slice('tag:'.length)) ?? null : null;
    // The song tag goes with the song: the old one off, the new one on.
    setTags((prev) => {
      let out = prev;
      if (currentSong?.tagged) out = out.filter((t) => keyOfName(t) !== currentSong.key);
      if (next?.tagged && !out.some((t) => keyOfName(t) === next.key)) out = [...out, next.name];
      return out;
    });
    setSongId(next?.releaseId ?? (value.startsWith('release:') ? value.slice('release:'.length) : ''));
  };

  // ── What has to be filled in ─────────────────────────────────────────────
  const { data: sections } = useTagSections();
  const missingSections = REQUIRED_TAG_SECTIONS.filter((group) => {
    const section = sections?.find((s) => normaliseTag(s.group) === normaliseTag(group));
    // Not served (yet): nothing to pick from, so nothing to insist on.
    if (!section || section.names.length === 0) return false;
    const names = new Set(section.names.map(normaliseTag));
    return !tags.some((t) => names.has(normaliseTag(t)));
  });
  const missing = [
    ...(!type ? ['Content type'] : []),
    ...(!contentStage ? ['Content stage'] : []),
    ...missingSections.map((g) => `a ${g} tag`),
  ];
  const suggestedFormat = MEDIA_FORMAT_FOR[family];
  const fillFormat = () => {
    if (suggestedFormat && !tags.some((t) => normaliseTag(t) === normaliseTag(suggestedFormat))) setTags([...tags, suggestedFormat]);
  };

  const trySave = () => {
    if (missing.length) {
      setAttempted(true);
      toast({
        kind: 'warn',
        title: 'Some required details are missing',
        body: `Fill in ${missing.join(', ')} to save.`,
      });
      requestAnimationFrame(() => {
        body.current?.closest('.modal')?.querySelector('[aria-invalid="true"]')
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      return;
    }
    save.mutate();
  };

  const save = useMutation({
    mutationFn: async () => {
      await api(`/assets/${asset.assetId}`, {
        method: 'PATCH',
        body: {
          ...(nameChanged ? { displayName: name.trim() } : {}),
          type,
          contentStage: contentStage || null,
          shootDate: shootDate || null,
          remarks: remarks.trim(),
          links: links
            .filter((l) => l.url.trim())
            .map((l) => ({ url: l.url.trim(), label: l.label.trim() })),
          description,
          tags,
          language: speaks ? language : '',
          ...(songChanged ? { songId } : {}),
        },
      });
      if (folderChanged) {
        await api(`/folders/${folderId || 'none'}/assets`, { method: 'POST', body: { assetIds: [asset.assetId] } });
      }
    },
    onSuccess: () => {
      qc.invalidateQueries();
      toast({
        kind: 'ok',
        title: 'Details updated',
        body: nameChanged
          ? `Now called ${name.trim()}, here and in Google Drive. Search and filters reflect the change immediately.`
          : folderChanged
            ? 'Search and filters reflect the change immediately. No bytes were copied.'
            : 'Search and filters reflect the change immediately.',
      });
      onClose();
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not save', body: e.message }),
  });

  return (
    <Modal
      title="Edit file details"
      subtitle={asset.displayName}
      info={<p>Name, type, content stage, shoot date, remarks, links, song, folder, tags and description. The file itself is not touched; a new name renames it in Google Drive too.</p>}
      onClose={onClose}
      footer={
        <>
          {missing.length > 0 && (
            <span className="t-small required-summary" style={{ marginRight: 'auto', color: attempted ? 'var(--danger-ink)' : undefined }}>
              <AlertTriangle size={14} style={{ flex: 'none', marginTop: 2 }} />
              <span>Still needed: {missing.join(', ')}</span>
            </span>
          )}
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={save.isPending || nameBlocked || linksBlocked} onClick={trySave}>Save changes</button>
        </>
      }
    >
      <div className="stack-4" ref={body}>
        <div className="hint"><span className="req-mark">*</span> Required — Content type, Content stage, Song (No song is an answer), and a Media Format tag.</div>
        <div className="field">
          <div className="label-row">
            <label className="label" htmlFor="edit-file-name">File name</label>
            <InfoTip label="About the name" className="sm" size={12}>
              <p>Renames it in Google Drive too. The Drive file id never changes, so share links keep working. Keep the extension so the file still opens.</p>
            </InfoTip>
          </div>
          <input
            id="edit-file-name"
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={nameChanged && nameProblems.length > 0}
            spellCheck={false}
          />
          {nameChanged && nameProblems.length > 0 && (
            <div className="hint row-tight" style={{ color: 'var(--danger-ink)', marginTop: 6 }} role="alert">
              <AlertTriangle size={13} /> {nameProblems.join(' ')}
            </div>
          )}
        </div>

        <div className="row" style={{ gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <TypePicker value={type} onChange={setType} label="Content type" required invalid={attempted && !type} />
          <div className="field" style={{ flex: '1 1 210px', minWidth: 190 }}>
            <div className="label-row">
              <label className="label" id="content-stage-label">Content stage<span className="req-mark" aria-hidden>*</span></label>
              <InfoTip label="About content stages" className="sm" size={12}>
                <p>Where the file is in its life: straight from the shoot, cleaned up and sorted, in editing, edited, approved as final, or published and used. In Editing and Edited were tags under Production Stage until V6.3.1.</p>
                <p><b>Final approved</b> and <b>Published</b> also count: on an editor&rsquo;s timeline, or on the finished video that came with it, they add one Usage to every video, audio file and picture in that edit. Any other stage takes it off again.</p>
              </InfoTip>
            </div>
            <Select
              value={contentStage}
              onChange={setContentStage}
              options={STAGE_OPTIONS}
              placeholder="Choose a stage…"
              ariaLabel="Content stage"
              invalid={attempted && !contentStage}
              keepOrder
            />
            {attempted && !contentStage && <div className="field-problem" role="alert">Choose where this file is in its life.</div>}
            {asset.timeline && isFinalStage(contentStage) && (
              <div className="hint" style={{ marginTop: 6 }} role="status">
                {asset.timeline.linked
                  ? 'Adds one Usage to every video, audio file and picture in this edit.'
                  : 'Counts once this timeline has its source: press Choose source on it, and pick the folders or link its files came from.'}
              </div>
            )}
          </div>
        </div>

        <div className="row" style={{ gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <div className="field" style={{ flex: '1 1 210px', minWidth: 190 }}>
            <div className="label-row">
              <label className="label" htmlFor="shoot-date">Shoot date</label>
              <InfoTip label="About the shoot date" className="sm" size={12}>
                <p>The day it was shot or recorded. Search and Filters can find files by a range of shoot dates.</p>
              </InfoTip>
            </div>
            <DateField id="shoot-date" value={shootDate} onChange={setShootDate} ariaLabel="Shoot date" placeholder="Pick a day" />
          </div>
          {speaks && (
            <LanguagePicker
              value={language}
              onChange={setLanguage}
              hint={
                asset.songId
                  ? `Blank means this file follows its release${asset.languageSource === 'release' && asset.language ? ` — currently ${asset.language}` : ''}. Fill it in only when this file differs.`
                  : 'This file belongs to no release, so this is the only place it can get a language.'
              }
            />
          )}
        </div>

        <div className="field">
          <div className="label-row">
            <label className="label" htmlFor="edit-remarks">Remarks</label>
            <span className="hint">Optional</span>
            <InfoTip label="About remarks" className="sm" size={12}>
              <p>Notes for whoever looks for this file next — where it was used, who approved it, what to fix. The search box finds files by their remarks.</p>
            </InfoTip>
          </div>
          <textarea
            id="edit-remarks"
            className="textarea"
            value={remarks}
            maxLength={REMARKS_MAX}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="e.g. Approved by the label · used in the Diwali promo"
          />
          {remarks.length > REMARKS_MAX * 0.9 && (
            <div className="hint" style={{ marginTop: 4 }}>{REMARKS_MAX - remarks.length} characters left</div>
          )}
        </div>

        <div className="field">
          <div className="label-row">
            <span className="label" id="edit-links-label">Links</span>
            <span className="hint">Optional</span>
            <InfoTip label="About links" className="sm" size={12}>{LINK_INFO}</InfoTip>
          </div>
          <div className="stack-2" role="group" aria-labelledby="edit-links-label">
            {links.map((link, i) => (
              <div key={i} className="link-row">
                <Link2 size={15} className="link-row-icon" aria-hidden />
                <div className="link-row-fields">
                  <input
                    className={`input ${linkProblems[i] ? 'invalid' : ''}`}
                    value={link.url}
                    onChange={(e) => setLink(i, { url: e.target.value })}
                    placeholder="https://www.instagram.com/p/…"
                    aria-label={`Link ${i + 1} address`}
                    aria-invalid={Boolean(linkProblems[i])}
                    inputMode="url"
                    spellCheck={false}
                    autoFocus={i === links.length - 1 && !link.url}
                  />
                  <input
                    className="input link-row-label"
                    value={link.label}
                    maxLength={80}
                    onChange={(e) => setLink(i, { label: e.target.value })}
                    placeholder="Label (optional) — e.g. Instagram reel"
                    aria-label={`Link ${i + 1} label`}
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  onClick={() => removeLink(i)}
                  aria-label={`Remove link ${i + 1}`}
                  title="Remove this link"
                >
                  <X size={15} />
                </button>
                {linkProblems[i] && (
                  <div className="hint link-row-problem" role="alert">
                    <AlertTriangle size={13} /> {linkProblems[i]}
                  </div>
                )}
              </div>
            ))}
            {links.length < LINKS_MAX && (
              <div>
                <button type="button" className="btn btn-secondary btn-sm" onClick={addLink}>
                  <Plus size={14} /> {links.length ? 'Add another link' : 'Add a link'}
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="field">
          <div className="label-row">
            <label className="label">Song<span className="req-mark" aria-hidden>*</span></label>
            <InfoTip label="About the song" className="sm" size={12}>
              <p>
                Which song this file was made for — any song on the Songs page. Choosing one tags the file with it, so it shows on
                that song&rsquo;s page and search finds it by it. A song with a release in the catalogue also puts the file on the
                release. Choose No song for a file that was not made for one.
              </p>
            </InfoTip>
            {songsLoading && <span className="hint row-tight"><Loader2 size={12} className="spin" /> Loading songs…</span>}
          </div>
          <Select
            // Until the songs arrive a file on a Song tag would read "No song",
            // which is not true yet; the placeholder says they are coming.
            value={songsLoading && !songId ? '\u0000loading' : songSelected}
            placeholder="Loading songs…"
            onChange={chooseSong}
            options={songOptions}
            searchable
            searchPlaceholder="Find a song"
            ariaLabel="Song"
            loading={songsLoading}
            loadingLabel="Loading songs from the Songs page…"
          />
          {songsFailed && (
            <div className="field-problem" role="alert">
              The songs could not be loaded.
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => refetchSongs()}>Try again</button>
            </div>
          )}
          {!songsLoading && !songsFailed && songEntries.length === 0 && (
            <div className="hint">No songs yet. Add one to the Song section in Manage tags, or as a tag below, and it is listed here.</div>
          )}
        </div>

        <FolderPicker
          value={folderId}
          onChange={setFolderId}
          hint="Move this file into a folder, or take it out. Google Drive re-parents it — no bytes are copied, however large it is."
        />

        {folderChanged && (
          <div className="note indigo">
            <Info size={15} />
            <div>
              <b>The file moves in Google Drive too.</b>{' '}
              <InfoTip label="About moving" className="sm" size={12}>
                <p>It keeps its file id, so no bytes are copied and every share link keeps working — open the Drive and you will find it in the new folder.</p>
              </InfoTip>
            </div>
          </div>
        )}

        <div className="field">
          <label className="label">Description</label>
          <textarea
            className="textarea"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What is this file for?"
          />
        </div>

        {attempted && missingSections.includes('Media Format') && suggestedFormat && (
          <div className="note warn">
            <AlertTriangle size={15} />
            <div className="grow">This is a {family.toLowerCase()} file. Tag its Media Format as <b>{suggestedFormat}</b>?</div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={fillFormat}>Tag it {suggestedFormat}</button>
          </div>
        )}
        <TagPicker
          value={tags}
          onChange={setTags}
          requiredSections={REQUIRED_TAG_SECTIONS}
          flagMissing={attempted}
        />
      </div>
    </Modal>
  );
}
