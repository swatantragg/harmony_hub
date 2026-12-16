import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, FolderInput, FolderPlus, Home, Loader2, Folder as FolderIcon, Search } from 'lucide-react';
import { api } from '../../lib/api';
import { Modal, useToast } from '../../components/ui';
import { useFolderOptions } from '../../lib/vocabulary';
import { NewFolderDialog } from './FolderPicker';
import { pluralise } from '../../lib/format';
import { DETAIL_KEYS, DETAIL_LABEL } from './FolderDetailsFields';
import type { FolderGives } from '../../lib/types';

const ROOT = '__root__';

interface MoveTarget {
  kind: 'asset' | 'folder';
  id: string;
  name: string;
  currentParentId: string | null;
}

export function MoveDialog({ target, onClose }: { target: MoveTarget; onClose: () => void }) {
  const { data: folders } = useFolderOptions();
  const [selected, setSelected] = useState<string>(target.currentParentId ?? ROOT);
  const [creating, setCreating] = useState(false);
  const [term, setTerm] = useState('');
  const qc = useQueryClient();
  const toast = useToast();

  const options = useMemo(() => {
    const all = folders ?? [];
    if (target.kind !== 'folder') return all;
    const self = all.find((f) => f._id === target.id);
    if (!self) return all;
    const prefix = `${self.path}${' / '}`;
    return all.filter((f) => f._id !== target.id && !f.path.startsWith(prefix));
  }, [folders, target]);

  // Whole-Drive libraries run to thousands of folders, so the list is searched,
  // by name or by path. Whatever is picked stays listed while the term changes.
  const q = term.trim().toLowerCase();
  const shown = useMemo(
    () => (q
      ? options.filter((f) => f._id === selected || f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q))
      : options),
    [options, q, selected],
  );

  const move = useMutation({
    mutationFn: async () => {
      const destination = selected === ROOT ? null : selected;
      if (target.kind === 'folder') {
        return api(`/folders/${target.id}`, { method: 'PATCH', body: { parentId: destination } });
      }
      const out = await api<{ ok: boolean; moved: number; failed: { displayName: string }[] }>(
        `/folders/${destination ?? 'none'}/assets`,
        { method: 'POST', body: { assetIds: [target.id] } },
      );
      if (!out.ok || out.moved === 0) {
        throw new Error(
          out.failed?.length
            ? 'Google Drive would not re-parent the file, so nothing was changed. Try again in a moment.'
            : 'The file is no longer in the catalogue, so there was nothing to move.',
        );
      }
      return out;
    },
    onSuccess: () => {
      qc.invalidateQueries();
      const where = selected === ROOT
        ? 'the library root'
        : `“${options.find((f) => f._id === selected)?.name ?? 'the folder'}”`;
      toast({
        kind: 'ok',
        title: `Moved to ${where}`,
        body: 'Re-parented in Google Drive too. No bytes were copied, and every share link still works.',
      });
      onClose();
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not move it', body: e.message }),
  });

  // What the file takes from where it is going: said before it moves, because
  // it replaces what the file has. A folder keeps its own details.
  const goingTo = target.kind === 'asset' && selected !== ROOT && selected !== target.currentParentId ? selected : null;
  const { data: gives } = useQuery({
    queryKey: ['folder-details', goingTo, target.id],
    queryFn: () => api<FolderGives>(`/folders/${goingTo}/details?assetId=${encodeURIComponent(target.id)}`),
    enabled: Boolean(goingTo),
  });
  const takes = gives && goingTo ? [
    ...DETAIL_KEYS.filter((key) => gives[key]).map((key) => `${DETAIL_LABEL[key]} ${key === 'songId' ? gives.songTitle ?? '' : gives[key]}`.trim()),
    ...(gives.tags?.length ? [`${gives.tags.length === 1 ? 'tag' : 'tags'} ${gives.tags.join(', ')}`] : []),
  ] : [];

  const unchanged = selected === (target.currentParentId ?? ROOT);

  return (
    <>
      <Modal
        title={`Move “${target.name}”`}
        info={<p>Pick where it should live. Moving re-parents it in Google Drive — nothing is copied.</p>}
        onClose={onClose}
        width="narrow"
        footer={
          <>
            <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button
              className="btn btn-primary"
              disabled={unchanged || move.isPending}
              title={unchanged ? 'That is where it already is.' : undefined}
              onClick={() => move.mutate()}
            >
              {move.isPending ? <Loader2 size={15} className="spin" /> : null} Move here
            </button>
          </>
        }
      >
        <div className="stack-3">
          <button className="btn btn-secondary btn-block" onClick={() => setCreating(true)}>
            <FolderPlus size={15} /> {term.trim() ? `New folder “${term.trim()}”…` : 'New folder…'}
          </button>

          <div className="searchbar" style={{ boxShadow: 'none', padding: '9px 13px' }}>
            <Search size={16} color="var(--ink-3)" />
            <input
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder={`Search ${pluralise(options.length, 'folder')}…`}
              aria-label="Search folders"
            />
          </div>

          <div className="panel rows move-list">
            <button
              type="button"
              className={`row-item move-option ${selected === ROOT ? 'on' : ''}`}
              onClick={() => setSelected(ROOT)}
            >
              <span className="row-icon info"><Home size={18} /></span>
              <span className="row-main">
                <span className="row-title">Library root</span>
                <span className="row-sub">Not inside any folder</span>
              </span>
              {selected === ROOT && <Check size={18} className="move-tick" />}
            </button>

            {q && shown.every((f) => f._id === selected) && (
              <div className="row-item" style={{ cursor: 'default' }}>
                <span className="row-main"><span className="row-sub">No folder matches “{term.trim()}”.</span></span>
              </div>
            )}
            {shown.map((f) => (
              <button
                key={f._id}
                type="button"
                className={`row-item move-option ${selected === f._id ? 'on' : ''}`}
                onClick={() => setSelected(f._id)}
                style={{ paddingLeft: 16 + (f.depth ?? 0) * 18 }}
              >
                <span className="row-icon info"><FolderIcon size={18} /></span>
                <span className="row-main">
                  <span className="row-title">{f.name}</span>
                  <span className="row-sub">
                    {(f.depth ?? 0) > 0 ? f.path : pluralise(f.assetCount, 'file')}
                  </span>
                </span>
                {selected === f._id && <Check size={18} className="move-tick" />}
              </button>
            ))}
          </div>

          {takes.length > 0 && (
            <div className="note indigo" role="status">
              <FolderInput size={15} />
              <div>
                <b>It starts from that folder’s details:</b> {takes.join(' · ')}. Change any of them afterwards with ⋮ → Edit file.
              </div>
            </div>
          )}

          {target.kind === 'folder' && (
            <div className="t-small">
              Everything inside it moves with it. A folder cannot be moved into itself, so its
              own subfolders are not listed.
            </div>
          )}
        </div>
      </Modal>

      {creating && (
        <NewFolderDialog
          defaultName={term.trim()}
          parentId={selected === ROOT ? null : selected}
          onClose={() => setCreating(false)}
          onCreated={(f) => { setSelected(f._id); setCreating(false); }}
        />
      )}
    </>
  );
}
