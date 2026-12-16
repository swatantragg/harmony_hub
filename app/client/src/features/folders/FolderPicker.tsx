import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FolderPlus } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { useFolderOptions } from '../../lib/vocabulary';
import { Modal, useToast } from '../../components/ui';
import { Select } from '../../components/Select';
import { TagPicker } from '../tagging/TagPicker';
import { FolderDetailsFields, NO_DETAILS } from './FolderDetailsFields';
import type { Folder } from '../../lib/types';
import { InfoTip } from '../../components/InfoTip';
import { REMARKS_MAX } from '../../lib/assetTypes';

const NEW = '__new__';

/**
 * One file's folder. A dropdown, because it sits in a row beside other
 * dropdowns — but a searchable one, with "New folder" first: the list runs to
 * thousands in whole-Drive mode, and making a folder used to mean scrolling to
 * the very end of it. What is typed in the search becomes the new folder's name.
 */
export function FolderPicker({
  value, onChange, label = 'Folder', hint,
}: { value: string; onChange: (folderId: string) => void; label?: string; hint?: string }) {
  const { data: folders } = useFolderOptions();
  const [creating, setCreating] = useState<string | null>(null);
  const [term, setTerm] = useState('');
  const typed = term.trim();

  const options = useMemo(() => [
    { value: NEW, label: typed ? `＋ New folder “${typed}”…` : '＋ New folder…', pinned: true },
    { value: '', label: 'No folder' },
    ...(folders ?? []).map((f) => ({
      value: f._id,
      label: f.name,
      hint: (f.depth ?? 0) > 0 ? f.path : undefined,
      search: f.path,
      meta: f.assetCount,
    })),
  ], [folders, typed]);

  return (
    <>
      <div className="field grow" style={{ minWidth: 190 }}>
        <div className="label-row">
          <label className="label">{label}</label>
          <InfoTip label="About folders" className="sm" size={12}>
            <p>{hint ?? 'Optional. A real folder in Google Drive — files move into it without any bytes being copied.'}</p>
          </InfoTip>
        </div>
        <Select
          value={value}
          searchable
          searchPlaceholder="Search folders…"
          onSearchChange={setTerm}
          onChange={(v) => {
            if (v === NEW) { setCreating(typed); return; }
            onChange(v);
          }}
          options={options}
          ariaLabel={label}
        />
      </div>

      {creating !== null && (
        <NewFolderDialog
          defaultName={creating}
          onClose={() => setCreating(null)}
          onCreated={(f) => { onChange(f._id); setCreating(null); }}
        />
      )}
    </>
  );
}

/** Optional notes about a folder: who it is for, what is still missing. Search finds folders by them. */
export function FolderRemarksField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="field">
      <div className="label-row">
        <label className="label" htmlFor="folder-remarks">Remarks</label>
        <span className="hint">Optional</span>
        <InfoTip label="About folder remarks" className="sm" size={12}>
          <p>Notes for whoever opens this folder next — who it was made for, what was sent, what is still missing. The search box finds folders by their remarks.</p>
        </InfoTip>
      </div>
      <textarea
        id="folder-remarks"
        className="textarea"
        value={value}
        maxLength={REMARKS_MAX}
        onChange={(e) => onChange(e.target.value)}
        placeholder="e.g. Final cuts sent to the label on 3 Dec · stills still to come"
      />
      {value.length > REMARKS_MAX * 0.9 && (
        <div className="hint" style={{ marginTop: 4 }}>{REMARKS_MAX - value.length} characters left</div>
      )}
    </div>
  );
}

export function NewFolderDialog({
  onClose, onCreated, defaultName = '', parentId = null, parentName,
}: {
  onClose: () => void;
  onCreated: (f: Folder) => void;
  defaultName?: string;
  parentId?: string | null;
  parentName?: string;
}) {
  const [name, setName] = useState(defaultName);
  const [description, setDescription] = useState('');
  const [remarks, setRemarks] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [details, setDetails] = useState(NO_DETAILS);
  const [allowDuplicateName, setAllowDuplicate] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const qc = useQueryClient();
  const toast = useToast();

  const create = useMutation({
    mutationFn: () =>
      api<Folder>('/folders', {
        method: 'POST',
        body: { name: name.trim(), description, remarks: remarks.trim(), tags, ...details, allowDuplicateName, parentId },
      }),
    onSuccess: (folder) => {
      qc.invalidateQueries();
      toast({
        kind: 'ok',
        title: `Folder “${folder.name}” created`,
        body: 'It exists in Google Drive too. Add files to it now, or from any file’s details later.',
      });
      onCreated(folder);
    },
    onError: (err: Error) => {
      setConflict(err.message);
      setAllowDuplicate(err instanceof ApiError && err.status === 409);
    },
  });

  return (
    <Modal
      title="New folder"
      subtitle={parentName ? `Inside “${parentName}”` : undefined}
      info={<p>Created in Google Drive as well as here. Content type, content stage, shoot date, language, song and tags are what the files you put in it start from.</p>}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={!name.trim() || create.isPending} onClick={() => create.mutate()}>
            <FolderPlus size={14} /> {allowDuplicateName ? 'Create it anyway' : 'Create folder'}
          </button>
        </>
      }
    >
      <div className="stack-4">
        <div className="field">
          <label className="label">Folder name</label>
          <input
            className="input"
            autoFocus
            value={name}
            placeholder="e.g. Dil Se — launch kit"
            onChange={(e) => { setName(e.target.value); setConflict(null); }}
          />
          {conflict && <div className="t-small" style={{ color: 'var(--warn-ink)' }}>{conflict}</div>}
        </div>

        <FolderDetailsFields
          value={details}
          onChange={(patch) => setDetails((d) => ({ ...d, ...patch }))}
          tags={tags}
          onTags={setTags}
        />

        <div className="field">
          <label className="label">What is it for? (optional)</label>
          <textarea
            className="textarea"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="A sentence so the next person knows what belongs in here."
          />
        </div>

        <FolderRemarksField value={remarks} onChange={setRemarks} />

        <TagPicker value={tags} onChange={setTags} label="Folder tags" />
        <div className="hint">Files you put in this folder start with these details and tags. Any of them can be changed on one file later.</div>
      </div>
    </Modal>
  );
}
