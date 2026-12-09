import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import {
  Download, ExternalLink, Folder as FolderIcon, FolderInput, FolderOpen, Music2, Pencil, Share2,
  SlidersHorizontal, Trash2, Undo2, Flame,
} from 'lucide-react';
import { api } from '../../lib/api';
import { ConfirmDialog, useToast } from '../../components/ui';
import type { RowAction } from '../../components/RowMenu';
import { useSession } from '../../app/session';
import { RenameDialog } from './RenameDialog';
import { EditMetadataDialog } from './EditMetadataDialog';
import { ShareDialog } from '../shares/ShareDialog';
import { MoveDialog } from '../folders/MoveDialog';
import { linkMenuEntries } from './links';
import type { Asset } from '../../lib/types';

const DRIVE_ID = /^[A-Za-z0-9_-]{6,200}$/;
const httpsOnly = (url: string | null | undefined) => (url && /^https:\/\//i.test(url) ? url : null);

/**
 * Where a file is in Google Drive: the file itself, and the folder it is in.
 * The server works both out (see services/drive-links.js); these fall back to
 * the ids for a record shaped before it did.
 */
export function driveLinks(asset: Asset): { file: string | null; folder: string | null } {
  const id = asset.drive?.fileId;
  const parent = asset.drive?.parentId;
  return {
    file: httpsOnly(asset.driveWebViewLink) ?? httpsOnly(asset.drive?.webViewLink)
      ?? (id && DRIVE_ID.test(id) ? `https://drive.google.com/file/d/${id}/view` : null),
    folder: httpsOnly(asset.driveFolderLink)
      ?? (parent && DRIVE_ID.test(parent) ? `https://drive.google.com/drive/folders/${parent}` : null),
  };
}

/** Opens a Drive address in a new tab, with no way back into this one. */
export function openOutside(url: string | null) {
  if (!url) return;
  window.open(url, '_blank', 'noopener,noreferrer');
}

/** Starts a download from a signed link, the way a click on a link would. */
export function saveFrom(url: string, filename: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/**
 * Everything that can be done to a file, in one list, for its ⋮ menu — in a
 * file list and at the top of the file's own window, which used to repeat
 * half of it as a row of buttons along the bottom ("Open in Drive", "Drive
 * folder", "Open folder" side by side, three ways to say nearly the same).
 *
 * `full` adds what only makes sense with the file open: download or restore,
 * going to its folder or song in GCloud, and purging it for good.
 */
export function useAssetActions(
  asset: Asset | null,
  opts: { onDeleted?: () => void; onNavigate?: () => void; full?: boolean } = {},
) {
  const [renaming, setRenaming] = useState(false);
  const [editing, setEditing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [purging, setPurging] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const can = useSession((s) => s.can);

  const softDelete = useMutation({
    mutationFn: () => api(`/assets/${asset?.assetId}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries();
      toast({
        kind: 'ok',
        title: 'Moved to the bin',
        body: 'Hidden here and trashed in Google Drive. Recoverable from either side for 30 days.',
      });
      opts.onDeleted?.();
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not delete', body: e.message }),
  });

  const download = useMutation({
    mutationFn: () => api<{ url: string; downloadAs: string }>(`/assets/${asset?.assetId}/download`, { method: 'POST' }),
    onSuccess: (r) => {
      saveFrom(r.url, r.downloadAs);
      toast({ kind: 'ok', title: 'Download started', body: `Straight from Google Drive, as ${r.downloadAs}.` });
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Download blocked', body: e.message }),
  });

  const restore = useMutation({
    mutationFn: () => api(`/assets/${asset?.assetId}/restore`, { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries();
      toast({ kind: 'ok', title: 'Restored', body: 'Out of the Google Drive bin and downloadable again.' });
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not restore', body: e.message }),
  });

  const purge = useMutation({
    mutationFn: () => api(`/assets/${asset?.assetId}/purge`, { method: 'DELETE', body: { confirm: asset?.displayName } }),
    onSuccess: () => {
      qc.invalidateQueries();
      toast({ kind: 'warn', title: 'Purged permanently', body: 'Every stored version was destroyed. This cannot be undone.' });
      opts.onDeleted?.();
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Purge failed', body: e.message }),
  });

  const status = asset?.availability.status;
  const missing = status === 'MISSING';
  const trashed = status === 'TRASHED';
  const canDownload = can('asset:download') && ['AVAILABLE', 'MISMATCH', 'UNVERIFIED'].includes(status ?? '');
  const links = asset ? driveLinks(asset) : { file: null, folder: null };
  const go = (to: string) => { opts.onNavigate?.(); navigate(to); };

  // Beside the ⋮, not in it: see ShareButton.
  const share: RowAction = {
    label: 'Share file',
    icon: <Share2 size={16} />,
    hidden: !asset || !can('share:create'),
    disabled: missing,
    disabledReason: 'The stored file is missing, so a link would resolve to nothing.',
    onSelect: () => setSharing(true),
  };

  const actions: RowAction[] = asset ? [
    {
      // First, so getting to the file in Drive is one click from any list.
      label: 'Open in Drive',
      icon: <ExternalLink size={16} />,
      disabled: !links.file,
      disabledReason: 'This file has no Google Drive address on record.',
      onSelect: () => openOutside(links.file),
    },
    {
      label: 'Show in Drive folder',
      icon: <FolderOpen size={16} />,
      disabled: !links.folder,
      disabledReason: 'The Google Drive folder this file is in is not known yet.',
      onSelect: () => openOutside(links.folder),
    },
    {
      label: 'Go to its folder here',
      icon: <FolderIcon size={16} />,
      hidden: !opts.full || !asset.folderId,
      onSelect: () => go(`/folders/${asset.folderId}`),
    },
    {
      label: 'Go to its song',
      icon: <Music2 size={16} />,
      hidden: !opts.full || !asset.songId,
      onSelect: () => go(`/songs/${asset.songId}`),
    },
    {
      // Name, content type, stage, shoot date, remarks, song, tags and links —
      // what the window's Edit details button used to open.
      label: 'Edit file',
      icon: <SlidersHorizontal size={16} />,
      hidden: !can('asset:edit'),
      onSelect: () => setEditing(true),
    },
    {
      label: 'Move to folder',
      icon: <FolderInput size={16} />,
      hidden: !can('asset:edit'),
      onSelect: () => setMoving(true),
    },
    {
      label: 'Rename',
      icon: <Pencil size={16} />,
      hidden: !can('asset:rename'),
      onSelect: () => setRenaming(true),
    },
    trashed && can('asset:restore')
      ? {
        label: 'Restore from the Drive bin',
        icon: <Undo2 size={16} />,
        disabled: restore.isPending,
        onSelect: () => restore.mutate(),
      }
      : {
        label: 'Download',
        icon: <Download size={16} />,
        hidden: !can('asset:download'),
        disabled: !canDownload || download.isPending,
        disabledReason: missing
          ? 'Google Drive has no file behind this record.'
          : trashed ? 'The file is in the Drive bin. Restore it first.' : 'Not downloadable right now.',
        onSelect: () => download.mutate(),
      },
    // Where the file was put up for others to see, when anybody said.
    ...linkMenuEntries(asset),
    {
      label: 'Delete',
      icon: <Trash2 size={16} />,
      danger: true,
      hidden: !can('asset:delete'),
      onSelect: () => setDeleting(true),
    },
    {
      label: 'Purge permanently',
      icon: <Flame size={16} />,
      danger: true,
      hidden: !opts.full || !can('asset:purge'),
      onSelect: () => setPurging(true),
    },
  ] : [];

  const dialogs = asset ? (
    <>
      {renaming && <RenameDialog asset={asset} onClose={() => setRenaming(false)} />}
      {editing && <EditMetadataDialog asset={asset} onClose={() => setEditing(false)} />}
      {sharing && <ShareDialog asset={asset} onClose={() => setSharing(false)} />}
      {moving && (
        <MoveDialog
          target={{
            kind: 'asset',
            id: asset.assetId,
            name: asset.displayName,
            currentParentId: asset.folderId ?? null,
          }}
          onClose={() => setMoving(false)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Move to the recycle bin?"
          body={
            <>
              “{asset.displayName}” is hidden here and trashed in Google Drive. It stays
              recoverable from either side for 30 days, and any share link pointing at it stops
              working immediately.
            </>
          }
          confirmLabel="Move to recycle bin"
          onConfirm={() => softDelete.mutate()}
          onClose={() => setDeleting(false)}
        />
      )}
      {purging && (
        <ConfirmDialog
          title="Destroy this file permanently?"
          danger
          requireTyped={asset.displayName}
          requirePassword
          body={
            <>
              This is the other delete, and it is the irreversible one.
              <ul style={{ margin: '10px 0 0', paddingLeft: 18, lineHeight: 1.7 }}>
                <li>
                  The Google Drive file <span className="t-mono">{asset.drive.fileId}</span> is deleted
                  outright — it does not go to the bin, and every revision goes with it.
                </li>
                <li>The catalogue record is removed outright, not flagged.</li>
                <li>Every share link to this file is deleted with it.</li>
                <li>
                  Nothing here or in Google Drive brings it back. If you only meant to tidy up, use
                  Delete instead — that one goes to the bin and is recoverable for 30 days.
                </li>
              </ul>
            </>
          }
          confirmLabel="Purge permanently"
          onConfirm={() => purge.mutate()}
          onClose={() => setPurging(false)}
        />
      )}
    </>
  ) : null;

  return {
    actions,
    share,
    dialogs,
    edit: () => setEditing(true),
    restore: () => restore.mutate(),
    restoring: restore.isPending,
  };
}
