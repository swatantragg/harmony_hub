import { useQuery } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { Archive, CircleAlert } from 'lucide-react';
import { api } from '../../lib/api';
import type { Asset } from '../../lib/types';
import { FilePreview } from '../preview/FilePreview';
import { reportDuration } from '../../lib/durations';

export interface PreviewLink {
  url: string;
  /** Google Drive's own picture of an image or a video, preview-sized. */
  thumbUrl?: string | null;
  expiresIn: number;
}

// The link lives an hour on the server (TTL_PREVIEW). Kept here for most of
// that, so opening the same file again — or opening it after pointing at it in
// a list — shows it at once instead of asking for a new link first.
const PREVIEW_FRESH_MS = 40 * 60 * 1000;

const previewQuery = (assetId: string) => ({
  queryKey: ['preview', assetId],
  queryFn: () => api<PreviewLink>(`/assets/${assetId}/preview`, { method: 'POST' }),
  staleTime: PREVIEW_FRESH_MS,
  gcTime: PREVIEW_FRESH_MS,
  retry: 1,
});

/** The preview link for a file. Asked for as soon as the file is opened, beside its details. */
export function usePreviewLink(assetId: string, enabled = true) {
  return useQuery({ ...previewQuery(assetId), enabled });
}

const warmed = new Set<string>();

/**
 * Get a file ready to open while the pointer rests on it: its details, its
 * preview link and, for a picture, the picture itself. Opening it is then
 * instant. Cheap: no Drive call but the picture's, and each file once.
 */
export function warmAsset(qc: QueryClient, asset: Asset) {
  void qc.prefetchQuery({
    queryKey: ['asset', asset.assetId],
    queryFn: () => api<Asset>(`/assets/${asset.assetId}`),
    staleTime: 30_000,
  });
  if (!['AVAILABLE', 'MISMATCH', 'UNVERIFIED'].includes(asset.availability.status)) return;
  void qc.prefetchQuery(previewQuery(asset.assetId)).then(() => {
    const link = qc.getQueryData<PreviewLink>(['preview', asset.assetId]);
    if (!link?.thumbUrl || warmed.has(asset.assetId) || asset.family !== 'Image') return;
    warmed.add(asset.assetId);
    const img = new Image();
    img.decoding = 'async';
    img.src = link.thumbUrl;
  });
}

export function AssetPreview({
  asset, onMedia,
}: {
  asset: Asset;
  /** Handed the audio or video element once it is on the page — chapters play through it. */
  onMedia?: (el: HTMLMediaElement | null) => void;
}) {
  const playable = ['AVAILABLE', 'MISMATCH', 'UNVERIFIED'].includes(asset.availability.status);
  const { data } = usePreviewLink(asset.assetId, playable);

  if (!playable) {
    const isArchive = ['TRASHED', 'RESTORING'].includes(asset.availability.status);
    return (
      <div className="preview-stage col" style={{ gap: 10, padding: 28, textAlign: 'center' }}>
        {isArchive ? <Archive size={26} color="var(--info)" /> : <CircleAlert size={26} color="var(--danger)" />}
        <div className="t-small" style={{ maxWidth: '38ch' }}>
          {isArchive
            ? 'This file is in archival storage. Request a restore to preview or download it.'
            : 'There is no object in storage behind this record, so there is nothing to preview.'}
        </div>
      </div>
    );
  }

  return (
    <FilePreview
      url={data?.url ?? null}
      thumbUrl={data?.thumbUrl ?? null}
      file={{
        displayName: asset.displayName,
        mimeType: asset.mimeType,
        sizeBytes: asset.drive.sizeBytes,
        durationSec: asset.durationSec,
        dimensions: asset.dimensions,
        seed: asset.assetId,
      }}
      // A file Drive gave no length for gets the one the player read.
      onDuration={(seconds) => reportDuration(asset, seconds)}
      onMedia={onMedia}
    />
  );
}
