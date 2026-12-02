import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAssetTypes } from '../../lib/vocabulary';
import { Info } from 'lucide-react';
import { Modal, useToast } from '../../components/ui';
import { Select } from '../../components/Select';
import { TagPicker } from '../tagging/TagPicker';
import { TypePicker } from '../tagging/TypePicker';
import { FolderPicker } from '../folders/FolderPicker';
import { LanguagePicker } from '../../components/LanguagePicker';
import { VERSION_LABELS, carriesLanguage, familyOf } from '../../lib/assetTypes';
import { api } from '../../lib/api';
import type { Asset } from '../../lib/types';
import { InfoTip } from '../../components/InfoTip';

export function EditMetadataDialog({ asset, onClose }: { asset: Asset; onClose: () => void }) {
  const [type, setType] = useState(asset.type);
  const [version, setVersion] = useState(asset.version);
  const [description, setDescription] = useState(asset.description);
  const [tags, setTags] = useState<string[]>(asset.tags);
  const [language, setLanguage] = useState(asset.languageSource === 'file' ? asset.language ?? '' : '');
  const [folderId, setFolderId] = useState(asset.folderId ?? '');
  const [songId, setSongId] = useState(asset.songId ?? '');
  const qc = useQueryClient();
  const toast = useToast();

  const { data: typeData } = useAssetTypes();
  const family = typeData?.data.find((t) => t.type === type)?.family ?? familyOf(type);
  const speaks = carriesLanguage(family);

  const folderChanged = (asset.folderId ?? '') !== folderId;
  const songChanged = (asset.songId ?? '') !== songId;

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
          type, version, description, tags, language: speaks ? language : '',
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
        body: folderChanged
          ? 'Search and filters reflect the change immediately. No file was moved in storage.'
          : 'Search and filters reflect the change immediately.',
      });
      onClose();
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not save', body: e.message }),
  });

  return (
    <Modal
      title="Edit details"
      info={<p>Classification, song, folder, tags and description. The file itself is not touched.</p>}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>Save changes</button>
        </>
      }
    >
      <div className="stack-4">
        <div className="row" style={{ gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <TypePicker value={type} onChange={setType} label="Asset type" />
          <div className="field" style={{ flex: '1 1 150px', minWidth: 150 }}>
            <label className="label">Version label</label>
            <Select
              value={version}
              onChange={setVersion}
              options={VERSION_LABELS.map((v) => ({ value: v, label: v }))}
              ariaLabel="Version"
            />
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

        <div className="row" style={{ gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <FolderPicker
            value={folderId}
            onChange={setFolderId}
            hint="Move this file into a folder, or take it out. Google Drive re-parents it — no bytes are copied, however large it is."
          />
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
            placeholder="What is this file for? Where was it used?"
          />
        </div>

        <TagPicker value={tags} onChange={setTags} />
      </div>
    </Modal>
  );
}
