import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, FolderInput, FolderOpen, Pencil, Share2, SlidersHorizontal, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { ConfirmDialog, useToast } from '../../components/ui';
import type { RowAction } from '../../components/RowMenu';
import { useSession } from '../../app/session';
import { RenameDialog } from './RenameDialog';
import { EditMetadataDialog } from './EditMetadataDialog';
import { ShareDialog } from '../shares/ShareDialog';
import { MoveDialog } from '../folders/MoveDialog';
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

export function useAssetActions(asset: Asset | null, opts: { onDeleted?: () => void } = {}) {
  const [renaming, setRenaming] = useState(false);
  const [editing, setEditing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();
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

  const missing = asset?.availability.status === 'MISSING';
  const links = asset ? driveLinks(asset) : { file: null, folder: null };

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
      label: 'Edit file',
      icon: <SlidersHorizontal size={16} />,
      hidden: !can('asset:edit'),
      onSelect: () => setEditing(true),
    },
    {
      label: 'Share file',
      icon: <Share2 size={16} />,
      hidden: !can('share:create'),
      disabled: missing,
      disabledReason: 'The stored file is missing, so a link would resolve to nothing.',
      onSelect: () => setSharing(true),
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
    {
      label: 'Delete',
      icon: <Trash2 size={16} />,
      danger: true,
      hidden: !can('asset:delete'),
      onSelect: () => setDeleting(true),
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
    </>
  ) : null;

  return { actions, dialogs };
}
