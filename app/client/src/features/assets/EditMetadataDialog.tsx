import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { normaliseTag, useAssetTypes, useTagSections } from '../../lib/vocabulary';
import { AlertTriangle, FolderInput, Info, Link2, Plus, X } from 'lucide-react';
import { Modal, useDebounced, useToast } from '../../components/ui';
import { Select } from '../../components/Select';
import { DateField } from '../../components/DateField';
import { TagPicker } from '../tagging/TagPicker';
import { TypePicker } from '../tagging/TypePicker';
import { FolderPicker } from '../folders/FolderPicker';
import { DETAIL_KEYS, DETAIL_LABEL, type FolderDetails } from '../folders/FolderDetailsFields';
import { SongField } from '../songs/SongField';
import { LanguagePicker } from '../../components/LanguagePicker';
import { CONTENT_STAGES, REMARKS_MAX, carriesLanguage, familyOf } from '../../lib/assetTypes';
import { api } from '../../lib/api';
import type { Asset, FolderGives } from '../../lib/types';
import { LINK_INFO, linkProblem, LINKS_MAX } from './links';
import { InfoTip } from '../../components/InfoTip';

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

/** Under a field that still has the value the folder gave it. */
const FROM_FOLDER = 'From its folder. Change it here for this file only.';

/** "Video" for a video: the Media Format tag a file's family suggests. */
const MEDIA_FORMAT_FOR: Record<string, string> = {
  Audio: 'Audio', Video: 'Video', Image: 'Image', Document: 'Document',
};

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
  const [songTitle, setSongTitle] = useState(asset.songTitle);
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

  // ── What the folder says ─────────────────────────────────────────────────
  // Choosing another folder fills in what that folder sets for its files, in
  // place of what is here. It is only a start: anything can be changed before
  // Save, for this file alone. Choosing again takes the last fill-in back.
  const latest = useRef({ type, contentStage, shootDate, language, songId, tags });
  latest.current = { type, contentStage, shootDate, language, songId, tags };
  const setters: Record<keyof FolderDetails, (v: string) => void> = {
    type: setType, contentStage: setContentStage, shootDate: setShootDate, language: setLanguage, songId: setSongId,
  };
  const filled = useRef<{ was: Partial<FolderDetails>; now: Partial<FolderDetails>; tags: string[] }>({ was: {}, now: {}, tags: [] });
  const asked = useRef(asset.folderId ?? '');
  // The folder the form has been filled in for, with what it filled in.
  const [filledFrom, setFilledFrom] = useState<{ folderId: string; labels: string[] } | null>(null);
  const [filling, setFilling] = useState(false);

  const chooseFolder = async (next: string) => {
    setFolderId(next);
    asked.current = next;
    setFilledFrom(null);

    const last = filled.current;
    const at = { ...latest.current };
    for (const key of DETAIL_KEYS) {
      if (key in last.now && at[key] === last.now[key]) { at[key] = last.was[key] ?? ''; setters[key](at[key]); }
    }
    if (last.tags.length) { at.tags = at.tags.filter((t) => !last.tags.includes(t)); setTags(at.tags); }
    filled.current = { was: {}, now: {}, tags: [] };
    // Nothing to fill in outside a folder, and the one it is in has had its say.
    if (!next || next === (asset.folderId ?? '')) { setFilling(false); return; }

    setFilling(true);
    const gives = await api<FolderGives>(`/folders/${next}/details?assetId=${encodeURIComponent(asset.assetId)}`).catch(() => null);
    if (asked.current !== next) return;
    setFilling(false);
    // Not answered: the server gives the file the folder's details when it moves it.
    if (!gives) return;

    const here = { ...latest.current };
    const was: Partial<FolderDetails> = {};
    const now: Partial<FolderDetails> = {};
    for (const key of DETAIL_KEYS) {
      const value = gives[key];
      if (!value || value === here[key]) continue;
      // A file already on a release stays on it.
      if (key === 'songId' && here.songId) continue;
      was[key] = here[key];
      now[key] = value;
      setters[key](value);
    }
    if (now.songId) setSongTitle(gives.songTitle);
    const extra = (gives.tags ?? []).filter((t) => !here.tags.some((x) => normaliseTag(x) === normaliseTag(t)));
    if (extra.length) setTags([...here.tags, ...extra]);
    filled.current = { was, now, tags: extra };
    setFilledFrom({
      folderId: next,
      labels: [
        ...DETAIL_KEYS.filter((key) => key in now && (key !== 'language' || speaks)).map((key) => DETAIL_LABEL[key]),
        ...(extra.length ? [extra.length === 1 ? `the tag “${extra[0]}”` : `${extra.length} tags`] : []),
      ],
    });
  };
  /** True while a field still has the value the file's own folder gave it. */
  const fromFolder = (key: keyof FolderDetails, value: string) =>
    !folderChanged && Boolean(value) && asset.fromFolder?.[key] === value;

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
        const out = await api<{ ok: boolean }>(`/folders/${folderId || 'none'}/assets`, {
          method: 'POST',
          // The folder's details were filled in above and may have been changed since: what was saved stands.
          body: { assetIds: [asset.assetId], keepDetails: filledFrom?.folderId === folderId },
        });
        if (!out.ok) {
          qc.invalidateQueries();
          throw new Error('The details are saved, but Google Drive would not move the file to that folder. Try the move again in a moment.');
        }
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
          <button className="btn btn-primary" disabled={save.isPending || filling || nameBlocked || linksBlocked} onClick={trySave}>Save changes</button>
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
          <TypePicker
            value={type}
            onChange={setType}
            label="Content type"
            required
            invalid={attempted && !type}
            note={fromFolder('type', type) ? FROM_FOLDER : undefined}
          />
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
            {fromFolder('contentStage', contentStage) && <div className="hint" style={{ marginTop: 6 }}>{FROM_FOLDER}</div>}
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

        <SongField
          songId={songId}
          onSongId={setSongId}
          tags={tags}
          onTags={setTags}
          currentTitle={songTitle}
          required
          noneHint="This file was not made for one song"
          info={(
            <p>
              Which song this file was made for — any song on the Songs page. Choosing one tags the file with it, so it shows on
              that song&rsquo;s page and search finds it by it. A song with a release in the catalogue also puts the file on the
              release. Choose No song for a file that was not made for one.
            </p>
          )}
        />

        <FolderPicker
          value={folderId}
          onChange={chooseFolder}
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

        {folderChanged && filledFrom && filledFrom.labels.length > 0 && (
          <div className="note indigo" role="status">
            <FolderInput size={15} />
            <div>
              <b>Filled in from the folder: {filledFrom.labels.join(', ')}.</b>{' '}
              Change anything above or below to have it different on this file only.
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
