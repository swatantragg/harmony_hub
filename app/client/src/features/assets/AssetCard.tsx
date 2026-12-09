import { useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FileText, Film, Image as ImageIcon, Music2 } from 'lucide-react';
import type { Asset, Family } from '../../lib/types';
import { AvailabilityBadge, ReviewBadge, TagChip } from '../../components/ui';
import { RowMenu } from '../../components/RowMenu';
import { useAssetActions } from './assetActions';
import { ShareButton } from '../shares/ShareButton';
import { warmAsset } from './AssetPreview';
import { bytes, duration } from '../../lib/format';
import { CONTENT_STAGES } from '../../lib/assetTypes';
import { isTimed, useDuration, useEnsureDurations } from '../../lib/durations';

export const FAMILY_ICON: Record<Family, typeof Music2> = {
  Audio: Music2, Video: Film, Image: ImageIcon, Document: FileText,
};

/** How many of a file's tags its row shows before "+N". */
const ROW_TAGS = 3;

export function AssetList({
  assets, onOpen, selectedId, dense = false,
}: {
  assets: Asset[];
  onOpen: (a: Asset) => void;
  selectedId?: string | null;
  dense?: boolean;
}) {
  // Audio and video Drive gave no length for are read once, a page at a time.
  useEnsureDurations(assets);
  const timed = assets.some(isTimed);
  return (
    <div className="panel" style={{ overflow: 'hidden' }}>
      <div className="table-scroll">
        <table className="tbl asset-tbl">
          <thead>
            <tr>
              <th>File</th>
              <th>Type</th>
              {!dense && <th>Content stage</th>}
              {timed && <th>Duration</th>}
              <th>Size</th>
              <th>Availability</th>
              <th aria-label="Actions" className="tbl-actions" />
            </tr>
          </thead>
          <tbody>
            {assets.map((a) => (
              <AssetRow key={a.assetId} asset={a} selected={selectedId === a.assetId} onOpen={onOpen} dense={dense} timed={timed} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Where a file is in its life, as a soft chip. "Not set" until somebody chooses. */
export function StageChip({ stage }: { stage: string | null | undefined }) {
  if (!stage) return <span className="stage-chip none">Not set</span>;
  const tone = CONTENT_STAGES.indexOf(stage as (typeof CONTENT_STAGES)[number]);
  return <span className="stage-chip" data-stage={tone < 0 ? 'other' : tone}>{stage}</span>;
}

function DurationCell({ asset }: { asset: Asset }) {
  const sec = useDuration(asset);
  if (!isTimed(asset)) return <span className="muted" aria-label="No duration">—</span>;
  if (sec === undefined) return <span className="muted" aria-label="Reading the duration">…</span>;
  return <>{sec == null ? <span className="muted">—</span> : duration(sec)}</>;
}

export function AssetRow({
  asset, onOpen, selected, dense = false, timed = true,
}: { asset: Asset; onOpen: (a: Asset) => void; selected?: boolean; dense?: boolean; timed?: boolean }) {
  const Icon = FAMILY_ICON[asset.family];
  const { actions, share, dialogs } = useAssetActions(asset);
  const qc = useQueryClient();
  const hover = useRef<number | undefined>(undefined);
  // Resting on a row gets the file ready to open: its details and preview
  // link, and a picture's thumbnail. A pointer passing over does nothing.
  const warm = () => {
    window.clearTimeout(hover.current);
    hover.current = window.setTimeout(() => warmAsset(qc, asset), 180);
  };
  const cool = () => window.clearTimeout(hover.current);

  const openIfFromRow = (e: React.MouseEvent<HTMLTableRowElement>) => {
    if (!e.currentTarget.contains(e.target as Node)) return;
    onOpen(asset);
  };

  return (
    <tr className={selected ? 'selected' : ''} onClick={openIfFromRow} onMouseEnter={warm} onMouseLeave={cool} onFocus={warm}>
      <td>
        <div className="row-tight">
          <span
            data-family={asset.family}
            style={{
              width: 30, height: 30, borderRadius: 8, flex: 'none',
              background: 'linear-gradient(135deg, var(--fam-a), var(--fam-b))',
              display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--fam-ink)',
            }}
          >
            <Icon size={14} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div className="name-line">
              <div style={{ fontWeight: 600 }} className="truncate">{asset.displayName}</div>
              {asset.awaitingReview && <ReviewBadge reason={asset.reviewReason} changes={asset.driveChanges} />}
            </div>
            <div className="t-small" style={{ fontSize: 14 }}>
              {asset.songTitle ? `${asset.songTitle} · ${asset.artistName}` : asset.folderName ?? 'Not tied to a song'}
            </div>
            {/* A file's tags used to show only in its drawer, so a tag just put
                on it looked as though it had not taken — though searching for
                it found the file. */}
            {(asset.tags?.length ?? 0) > 0 && (
              <div className="row-tags" aria-label={`Tags: ${asset.tags.join(', ')}`}>
                {asset.tags.slice(0, ROW_TAGS).map((t) => <TagChip key={t} name={t} />)}
                {asset.tags.length > ROW_TAGS && (
                  <span className="tag tag-more" title={asset.tags.slice(ROW_TAGS).join(', ')}>
                    +{asset.tags.length - ROW_TAGS}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      </td>
      <td className="t-small">{asset.type}</td>
      {!dense && <td><StageChip stage={asset.contentStage} /></td>}
      {timed && <td className="t-small" style={{ fontFamily: 'var(--mono)' }}><DurationCell asset={asset} /></td>}
      <td className="t-small" style={{ fontFamily: 'var(--mono)' }}>{bytes(asset.drive.sizeBytes)}</td>
      <td><AvailabilityBadge status={asset.availability.status} /></td>
      <td className="tbl-actions" style={{ width: 1, paddingLeft: 0, paddingRight: 8 }}>
        <div className="row-actions">
          <ShareButton action={share} name={asset.displayName} />
          <RowMenu actions={actions} label={`Actions for ${asset.displayName}`} />
        </div>
        {dialogs}
      </td>
    </tr>
  );
}
