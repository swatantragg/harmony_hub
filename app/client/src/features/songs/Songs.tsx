import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft, Disc3, AlertTriangle, Trash2, Music2, Film, Image as ImageIcon, FileText,
} from 'lucide-react';
import { api } from '../../lib/api';
import { CardSkeletons, EmptyState, Skeleton } from '../../components/ui';
import { LIST_PAGE_SIZES, Pagination, usePaged } from '../../components/Pagination';
import { AssetList } from '../assets/AssetCard';
import { AssetDrawer } from '../assets/AssetDrawer';
import { bytes, date, pluralise } from '../../lib/format';
import type { Asset, SongDetail, Family } from '../../lib/types';
import { useSession } from '../../app/session';

const FAMILY_ICON: Record<string, typeof Music2> = { Audio: Music2, Video: Film, Image: ImageIcon, Document: FileText };
const FAMILY_ORDER: Family[] = ['Audio', 'Video', 'Image', 'Document'];

function FamilySection({
  family, assets, artistId, openAsset, onOpen,
}: {
  family: Family;
  assets: Asset[];
  artistId: string | undefined;
  openAsset: string | null;
  onOpen: (a: Asset) => void;
}) {
  const Icon = FAMILY_ICON[family];
  const paged = usePaged(assets, { initialSize: 24, resetKey: family });

  return (
    <section>
      <div className="spread" style={{ marginBottom: 13 }}>
        <h2 className="t-h2 row-tight">
          <span
            data-family={family}
            style={{
              width: 26, height: 26, borderRadius: 8,
              background: 'linear-gradient(135deg, var(--fam-a), var(--fam-b))',
              color: 'var(--fam-ink)', display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}
          >
            <Icon size={14} />
          </span>
          {family}
          <span className="t-small" style={{ fontWeight: 500 }}>{pluralise(assets.length, 'file')}</span>
        </h2>
        <Link className="btn btn-ghost btn-sm" to={`/?family=${family}&artistId=${artistId}`}>
          See all {family.toLowerCase()} for this artist
        </Link>
      </div>
      <AssetList assets={paged.rows} selectedId={openAsset} onOpen={onOpen} />
      <Pagination {...paged.bind} noun="file" sizes={LIST_PAGE_SIZES} />
    </section>
  );
}

export function SongDetailPage() {
  const { id } = useParams();
  const [openAsset, setOpenAsset] = useState<string | null>(null);
  const can = useSession((s) => s.can);

  const { data, isLoading } = useQuery({
    queryKey: ['song', id],
    queryFn: () => api<SongDetail>(`/songs/${id}`),
  });

  if (isLoading || !data) {
    return <div className="page stack-3"><Skeleton h={32} w="36%" /><Skeleton h={94} /><CardSkeletons n={6} /></div>;
  }

  const attention = data.assets.filter((a) => ['MISSING', 'MISMATCH'].includes(a.availability.status));

  return (
    <div className="page stack-5">
      <div>
        <Link className="btn btn-ghost btn-sm" to="/songs" style={{ marginBottom: 12, paddingLeft: 0 }}>
          <ArrowLeft size={14} /> All songs
        </Link>

        <div className="spread" style={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: 14 }}>
          <div>
            <div className="eyebrow" style={{ marginBottom: 7 }}>
              <Link to={`/artists/${data.artistId}`}>{data.artistName}</Link>
              {data.featuring?.length ? ` · feat. ${data.featuring.join(', ')}` : ''}
            </div>
            <h1 className="t-h1">{data.title}</h1>
            <div className="wrap-gap" style={{ marginTop: 11 }}>
              <span className="pill"><b>Language</b> · {data.language}</span>
              <span className="pill"><b>Mood</b> · {data.mood}</span>
              <span className="pill"><b>Released</b> · {date(data.releaseDate)}</span>
              {data.isrc && <span className="pill"><b>ISRC</b> · {data.isrc}</span>}
              <span className="pill"><b>Total</b> · {bytes(data.totalBytes)}</span>
            </div>
          </div>

        </div>
      </div>

      {attention.length > 0 && (
        <div className="note danger">
          <AlertTriangle size={15} />
          <div>
            <b>{pluralise(attention.length, 'file on this song needs', 'files on this song need')} attention.</b>{' '}
            {attention.map((a) => a.displayName).join(', ')} — open each one to see what happened and
            what you can do about it.
          </div>
        </div>
      )}

      {data.assets.length === 0 ? (
        <EmptyState
          icon={<Disc3 size={26} />}
          title="No files on this song yet"
          body="Put its files in Google Drive, then pick this song from Edit file in each file’s ⋮ menu."
          action={<Link className="btn btn-spark" to="/review">Open the review list</Link>}
        />
      ) : (
        FAMILY_ORDER.filter((f) => data.assetsByFamily[f]?.length).map((family) => (
          <FamilySection
            key={family}
            family={family}
            assets={data.assetsByFamily[family]}
            artistId={data.artistId}
            openAsset={openAsset}
            onOpen={(a) => setOpenAsset(a.assetId)}
          />
        ))
      )}

      {data.recycleBin.length > 0 && (
        <section>
          <h2 className="t-h2 row-tight" style={{ marginBottom: 12 }}>
            <Trash2 size={15} color="var(--ink-3)" /> Recycle bin
            <span className="t-small" style={{ fontWeight: 500 }}>recoverable for 30 days</span>
          </h2>
          <div className="panel">
            <div className="panel-body stack-2">
              {data.recycleBin.map((a) => (
                <div key={a.assetId} className="spread">
                  <span className="t-mono t-small">{a.displayName}</span>
                  <span className="t-small">deleted {date(a.deletedAt!)}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {openAsset && <AssetDrawer assetId={openAsset} onClose={() => setOpenAsset(null)} />}
    </div>
  );
}
