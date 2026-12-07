import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAssetTypes } from '../../lib/vocabulary';
import { AlertTriangle, Info, Link2, Plus, X } from 'lucide-react';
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

export { REMARKS_MAX };

const STAGE_OPTIONS = [
  { value: '', label: 'Not set', hint: 'Nobody has said yet' },
  ...CONTENT_STAGES.map((s) => ({ value: s, label: s })),
];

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

  // Files arrive from Google Drive tied to no release. Choosing one here puts
  // the file on that song's page, and its title and artist into search.
  const { data: songs } = useQuery({
    queryKey: ['songs', 'options'],
    queryFn: () => api<{ data: { _id: string; title: string; artistName?: string }[] }>('/songs'),
    staleTime: 60_000,
  });
  const songOptions = [
    { value: '', label: 'No song' },
    ...(songs?.data ?? []).map((s) => ({ value: s._id, label: s.artistName ? `${s.title} — ${s.artistName}` : s.title })),
  ];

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
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={save.isPending || nameBlocked || linksBlocked} onClick={() => save.mutate()}>Save changes</button>
        </>
      }
    >
      <div className="stack-4">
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
          <TypePicker value={type} onChange={setType} label="Content type" />
          <div className="field" style={{ flex: '1 1 210px', minWidth: 190 }}>
            <div className="label-row">
              <label className="label" id="content-stage-label">Content stage</label>
              <InfoTip label="About content stages" className="sm" size={12}>
                <p>Where the file is in its life: straight from the shoot, cleaned up and sorted, approved as final, or published and used.</p>
              </InfoTip>
            </div>
            <Select
              value={contentStage}
              onChange={setContentStage}
              options={STAGE_OPTIONS}
              placeholder="Not set"
              ariaLabel="Content stage"
            />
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
            <label className="label">Song</label>
            <InfoTip label="About the song" className="sm" size={12}>
              <p>Which release this file was made for. It then shows on that song&rsquo;s page, and search finds it by the song and the artist too.</p>
            </InfoTip>
          </div>
          <Select
            value={songId}
            onChange={setSongId}
            options={songOptions}
            searchable
            searchPlaceholder="Find a song or artist"
            ariaLabel="Song"
          />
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

        <TagPicker value={tags} onChange={setTags} />
      </div>
    </Modal>
  );
}
