import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import {
  Pencil, RefreshCw, X, ShieldCheck, Menu, Undo2,
  History, Info, ScrollText, Loader2, ExternalLink, Folder as FolderIcon, Inbox, Link2,
} from 'lucide-react';
import {
  AvailabilityBadge, CopyButton, Drawer, ReviewBadge, Skeleton, TagChip, useToast,
} from '../../components/ui';
import { RowMenu } from '../../components/RowMenu';
import { api } from '../../lib/api';
import { bytes, date, day, duration, relative } from '../../lib/format';
import { StageChip, TimelineChip } from './AssetCard';
import { ChooseSourceDialog } from '../timelines/SourcePicker';
import { useAssetActions } from './assetActions';
import { ShareButton } from '../shares/ShareButton';
import { LINK_INFO, siteOf } from './links';
import { Chapters } from './Chapters';
import { Usage } from './Usage';
import { isTimed, useDurationStore } from '../../lib/durations';
import { ACTION_COPY, STATUS_COPY } from '../../lib/assetTypes';
import { describeChange, ownDescription } from '../../lib/review';
import type { Asset } from '../../lib/types';
import { useSession } from '../../app/session';

const CHECK_METHOD: Record<string, string> = {
  HEAD_OBJECT: 'live probe',
  FILES_GET: 'live probe',
  DRIVE_SYNC: 'Drive sync',
  LIST_RECONCILE: 'nightly reconciliation',
};
import { AssetPreview, usePreviewLink } from './AssetPreview';
import { InfoTip } from '../../components/InfoTip';

type Tab = 'overview' | 'storage' | 'versions' | 'activity';

export function AssetDrawer({ assetId, onClose }: { assetId: string; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('overview');
  // The player in the preview, once it is on the page: time stamps play through it.
  const [media, setMedia] = useState<HTMLMediaElement | null>(null);
  const [linking, setLinking] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();
  const can = useSession((s) => s.can);
  // A length read since the record was fetched — by a list, or by the player.
  const probedSec = useDurationStore((s) => s.known[assetId]);

  const { data: asset, isLoading } = useQuery({
    queryKey: ['asset', assetId],
    queryFn: () => api<Asset>(`/assets/${assetId}`),
    refetchInterval: (q) => ((q.state.data as Asset | undefined)?.availability.status === 'RESTORING' ? 3000 : false),
  });
  // The preview link is asked for now, beside the details, not after them:
  // one round trip saved on every file opened.
  usePreviewLink(assetId);
  const { actions, share, dialogs, edit, restore, restoring } = useAssetActions(asset ?? null, { full: true, onDeleted: onClose, onNavigate: onClose });

  const verify = useMutation({
    mutationFn: () => api<{ status: string; detail: string | null }>(`/assets/${assetId}/verify`, { method: 'POST' }),
    onSuccess: (r) => {
      qc.invalidateQueries();
      const copy = STATUS_COPY[r.status as keyof typeof STATUS_COPY];
      toast({
        kind: r.status === 'AVAILABLE' ? 'ok' : r.status === 'MISSING' ? 'danger' : 'warn',
        title: `Checked against storage — ${copy.label}`,
        body: r.detail || copy.meaning,
      });
    },
  });

  const review = useMutation({
    mutationFn: () => api('/assets/review', { method: 'POST', body: { assetIds: [assetId] } }),
    onSuccess: () => {
      qc.invalidateQueries();
      toast({ kind: 'ok', title: 'Marked as reviewed', body: 'The New badge is gone. Nothing else about the file changed.' });
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not mark it reviewed', body: e.message }),
  });

  if (isLoading || !asset) {
    return (
      <Drawer onClose={onClose}>
        <div className="drawer-body stack-3">
          <Skeleton h={26} w="65%" /><Skeleton h={190} /><Skeleton h={15} /><Skeleton h={15} w="80%" />
        </div>
      </Drawer>
    );
  }

  const status = asset.availability.status;
  const copy = STATUS_COPY[status];
  const links = asset.links ?? [];

  return (
    <>
      <Drawer onClose={onClose}>
        <div className="drawer-head">
          <div className="spread" style={{ alignItems: 'flex-start' }}>
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="row-tight" style={{ marginBottom: 6 }}>
                <span className="eyebrow">{asset.type}</span>
                <StageChip stage={asset.contentStage} />
                {asset.awaitingReview && <ReviewBadge reason={asset.reviewReason} changes={asset.driveChanges} long />}
              </div>
              <h2 className="t-h2" style={{ wordBreak: 'break-word' }}>{asset.displayName}</h2>
              <div className="t-small" style={{ marginTop: 3 }}>
                {asset.songId ? (
                  <>
                    <Link to={`/songs/${asset.songId}`} onClick={onClose}>{asset.songTitle}</Link>
                    {' · '}
                    <Link to={`/artists/${asset.artistId}`} onClick={onClose}>{asset.artistName}</Link>
                  </>
                ) : (
                  <span className="muted">Not tied to a song</span>
                )}
                {asset.folderName && (
                  <>
                    {' · '}
                    <Link to={`/folders/${asset.folderId}`} onClick={onClose}>
                      <FolderIcon size={11} style={{ verticalAlign: -1 }} /> {asset.folderName}
                    </Link>
                  </>
                )}
              </div>
            </div>
            {/* Everything that can be done to the file, in one menu — it used to
                be a row of buttons along the bottom, three of them ways into
                Google Drive. The close button is red and apart from it, so the
                window is not shut by mistake. */}
            <div className="drawer-head-actions">
              <ShareButton action={share} name={asset.displayName} labelled />
              <RowMenu
                actions={actions}
                label={`Actions for ${asset.displayName}`}
                triggerClassName="btn btn-secondary drawer-menu-trigger"
                trigger={<><Menu size={17} /><span className="drawer-menu-label">Actions</span></>}
              />
              <button className="btn btn-icon drawer-close" onClick={onClose} aria-label="Close" title="Close">
                <X size={18} />
              </button>
            </div>
          </div>

          <div className="tabs" style={{ marginTop: 14, borderBottom: 'none' }}>
            {([
              ['overview', 'Overview', Info],
              ['storage', 'Storage', ShieldCheck],
              ['versions', 'Versions', History],
              ['activity', 'Activity', ScrollText],
            ] as const).map(([key, label, Icon]) => (
              <button key={key} className={`tab ${tab === key ? 'on' : ''}`} onClick={() => setTab(key)}>
                <span className="row-tight"><Icon size={13} /> {label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="drawer-body stack-4">
          <div className="panel" data-status={status} style={{ borderColor: 'var(--st)', background: 'var(--st-soft)', boxShadow: 'none' }}>
            <div className="panel-body" style={{ padding: 15 }}>
              <div className="spread" style={{ marginBottom: 7 }}>
                <AvailabilityBadge status={status} size="lg" />
                <div className="row-tight">
                  {status === 'TRASHED' && can('asset:restore') && (
                    <button className="btn btn-spark btn-sm" disabled={restoring} onClick={restore}>
                      {restoring ? <Loader2 size={13} /> : <Undo2 size={13} />} Restore from the Drive bin
                    </button>
                  )}
                  <button className="btn btn-secondary btn-sm" disabled={verify.isPending} onClick={() => verify.mutate()}>
                    {verify.isPending ? <Loader2 size={13} /> : <RefreshCw size={13} />} Verify now
                  </button>
                </div>
              </div>
              <div className="t-small" style={{ color: 'var(--st-ink)', fontWeight: 500 }}>
                {asset.availability.detail || copy.meaning}
              </div>
              <div className="t-small" style={{ marginTop: 4, fontSize: 14 }}>
                {copy.next} · Last checked {relative(asset.availability.lastCheckedAt)}
                {asset.availability.checkMethod ? ` (${CHECK_METHOD[asset.availability.checkMethod] ?? 'nightly reconciliation'})` : ''}
              </div>
            </div>
          </div>

          {tab === 'overview' && (
            <>
              {asset.awaitingReview && (
                <div className={`note${asset.reviewReason === 'CHANGED' ? ' indigo' : ''}`}>
                  <Inbox size={15} />
                  <div className="grow">
                    {asset.reviewReason === 'CHANGED' ? (
                      <>
                        <b>Changed in Google Drive since anybody last looked.</b>
                        <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                          {(asset.driveChanges ?? []).map((c) => (
                            <li key={`${c.kind}-${c.at}`}>
                              {describeChange(c).replace(/^./, (ch) => ch.toUpperCase())} · {relative(c.at)}
                            </li>
                          ))}
                        </ul>
                        <div style={{ marginTop: 6 }}>
                          The library has followed. Check its type and tags still fit where it is now, so
                          search keeps finding it.
                        </div>
                      </>
                    ) : (
                      <>
                        <b>New — added in Google Drive {relative(asset.createdAt)}.</b> Nobody
                        has reviewed it yet: its type was guessed as {asset.type} and it has no real tags.
                        Check both and save, or mark it reviewed if it is right as it is.
                      </>
                    )}
                    {can('asset:edit') && (
                      <div className="row-tight" style={{ marginTop: 10, flexWrap: 'wrap' }}>
                        <button className="btn btn-primary btn-sm" onClick={edit}>
                          <Pencil size={13} /> {asset.reviewReason === 'CHANGED' ? 'Check tags' : 'Review and tag'}
                        </button>
                        <button className="btn btn-secondary btn-sm" disabled={review.isPending} onClick={() => review.mutate()}>
                          {review.isPending ? <Loader2 size={13} /> : <ShieldCheck size={13} />} Looks right — mark reviewed
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <AssetPreview asset={asset} onMedia={setMedia} />

              {isTimed(asset) && <Chapters asset={asset} media={media} />}
              {(isTimed(asset) || asset.family === 'Image') && <Usage asset={asset} media={media} />}

              {asset.timeline && (
                <div className={`note ${asset.timeline.state === 'NEEDS_LINK' ? 'warn' : 'indigo'} tl-note`}>
                  <div className="grow">
                    <div style={{ marginBottom: 6 }}><TimelineChip timeline={asset.timeline} /></div>
                    <b>An editor&rsquo;s timeline</b>
                    {asset.timeline.kindLabel ? ` (${asset.timeline.kindLabel})` : ''}
                    {asset.timeline.status === 'PARSED'
                      ? ` naming ${asset.timeline.refCount} source file${asset.timeline.refCount === 1 ? '' : 's'}. ${asset.timeline.linked
                        ? `What it uses is counted${asset.timeline.attachedBy === 'same_folder' ? ' — it was attached on its own, because it was put in a shared folder' : ''}.`
                        : 'Choose the folders or the share link its files came from, so what it uses is counted.'}`
                      : ' that could not be read.'}
                    <div className="row-tight" style={{ marginTop: 8, flexWrap: 'wrap' }}>
                      {asset.timeline.status === 'PARSED' && can('asset:edit') && (
                        <button className={`btn btn-sm ${asset.timeline.linked ? 'btn-secondary' : 'btn-primary'}`} onClick={() => setLinking(true)}>
                          <Link2 size={13} /> {asset.timeline.linked ? 'Change source' : 'Choose source'}
                        </button>
                      )}
                      <Link className="btn btn-ghost btn-sm" to={`/timelines?open=${encodeURIComponent(asset.assetId)}`}>Open in Edit timelines</Link>
                    </div>
                  </div>
                  {linking && <ChooseSourceDialog assetId={asset.assetId} onClose={() => setLinking(false)} />}
                </div>
              )}

              {ownDescription(asset.description) && <p className="t-body" style={{ margin: 0 }}>{asset.description}</p>}

              {asset.remarks && (
                <div>
                  <div className="eyebrow" style={{ marginBottom: 7 }}>Remarks</div>
                  <p className="t-body remarks-text">{asset.remarks}</p>
                </div>
              )}

              {links.length > 0 && (
                <div>
                  <div className="row-tight" style={{ marginBottom: 7 }}>
                    <span className="eyebrow">Links</span>
                    <InfoTip label="About links" className="sm" size={12}>{LINK_INFO}</InfoTip>
                  </div>
                  <div className="wrap-gap">
                    {links.filter((l) => /^https?:\/\//i.test(l.url)).map((l) => (
                      <a key={l.url} className="link-chip" href={l.url} target="_blank" rel="noopener noreferrer" title={l.url}>
                        <Link2 size={13} /> {l.label || siteOf(l.url)}
                        {l.label && <span className="muted"> · {siteOf(l.url)}</span>}
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {asset.tags.length > 0 && (
                <div>
                  <div className="eyebrow" style={{ marginBottom: 7 }}>Tags</div>
                  <div className="wrap-gap">{asset.tags.map((t) => <TagChip key={t} name={t} />)}</div>
                </div>
              )}

              <dl style={{ margin: 0 }}>
                <div className="def"><dt>Content type</dt><dd>{asset.type} <span className="muted">· {asset.family}</span></dd></div>
                <div className="def"><dt>Content stage</dt><dd><StageChip stage={asset.contentStage} /></dd></div>
                <div className="def"><dt>Shoot date</dt><dd>{asset.shootDate ? day(asset.shootDate) : <span className="muted">Not set</span>}</dd></div>
                <div className="def"><dt>Size</dt><dd>{bytes(asset.drive.sizeBytes)}</dd></div>
                {(asset.durationSec ?? probedSec) != null && (
                  <div className="def"><dt>Duration</dt><dd>{duration(asset.durationSec ?? probedSec)}</dd></div>
                )}
                {asset.dimensions && <div className="def"><dt>Dimensions</dt><dd>{asset.dimensions}</dd></div>}
                {asset.format && <div className="def"><dt>Format</dt><dd>{asset.format}</dd></div>}
                <div className="def">
                  <dt>Folder</dt>
                  <dd className="row-tight">
                    {asset.folderName ? (
                      <Link to={`/folders/${asset.folderId}`} onClick={onClose}>{asset.folderName}</Link>
                    ) : (
                      <span className="muted">Not in a folder</span>
                    )}
                    <InfoTip label="About folders" className="sm" size={12}><p>A real Google Drive folder. Moving the file between folders re-parents it in Drive without copying a byte, however large it is.</p></InfoTip>
                  </dd>
                </div>
                {asset.origin === 'DRIVE' ? (
                  <div className="def"><dt>Added</dt><dd>{date(asset.createdAt, true)}, in Google Drive</dd></div>
                ) : (
                  <div className="def"><dt>Uploaded</dt><dd>{date(asset.createdAt, true)} by {asset.uploadedByName}</dd></div>
                )}
                {asset.renamedAt && <div className="def"><dt>Last renamed</dt><dd>{relative(asset.renamedAt)}</dd></div>}
                <div className="def">
                  <dt>Original filename</dt>
                  <dd className="row-tight"><span className="t-mono">{asset.originalName}</span>
                    <InfoTip label="About the original filename" className="sm" size={12}><p>Recorded once when it first arrived and never changed — a record of what arrived.</p></InfoTip>
                  </dd>
                </div>
              </dl>
            </>
          )}

          {tab === 'storage' && (
            <>
              <div className="row-tight t-small">
                <b>Where the bytes actually live</b>
                <InfoTip label="About storage" className="sm" size={12}><p>Google Drive addresses a file by an id that never changes, and its name is ordinary metadata — which is why renaming here renames it in Drive too, instantly, without copying anything or breaking a single share link.</p></InfoTip>
              </div>

              {asset.isLinkedCopy && (
                <div className="note neutral">
                  <Info size={15} />
                  <div>
                    <b>This entry shares its file with another.</b>{' '}
                    <InfoTip label="About shared files" className="sm" size={12}><p>De-duplication pointed both at one Drive file, so it appears in two places and occupies space once. Deleting this entry will not remove the bytes while the other still points at them.</p></InfoTip>
                  </div>
                </div>
              )}

              <dl style={{ margin: 0 }}>
                <div className="def">
                  <dt>Drive file id</dt>
                  <dd>
                    <div className="keytext">{asset.drive.fileId}</div>
                    <div style={{ marginTop: 5 }}>
                      <CopyButton value={asset.drive.fileId} label="Copy id" />
                      {asset.drive.webViewLink && (
                        <a
                          className="btn btn-ghost btn-sm"
                          href={asset.drive.webViewLink}
                          target="_blank"
                          rel="noreferrer"
                          style={{ marginLeft: 6 }}
                        >
                          <ExternalLink size={13} /> Open in Drive
                        </a>
                      )}
                    </div>
                  </dd>
                </div>
                <div className="def">
                  <dt>Path in Drive</dt>
                  <dd><span className="t-mono">{asset.drive.path ?? asset.drive.name}</span></dd>
                </div>
                <div className="def">
                  <dt>Drive</dt>
                  <dd className="t-mono">{asset.drive.driveId ? `Shared Drive ${asset.drive.driveId}` : 'My Drive'}</dd>
                </div>
                <div className="def"><dt>Revision</dt><dd className="t-mono">{asset.drive.revisionId ?? '—'}</dd></div>
                {asset.drive.sha256 && (
                  <div className="def">
                    <dt>SHA-256</dt>
                    <dd>
                      <span className="t-mono" style={{ wordBreak: 'break-all' }}>{asset.drive.sha256}</span>{' '}
                      <InfoTip label="About the checksum" className="sm" size={12}><p>Computed by Google on arrival, not by us. It is what makes duplicate detection exact rather than a guess.</p></InfoTip>
                    </dd>
                  </div>
                )}
                {asset.drive.md5 && (
                  <div className="def">
                    <dt>MD5</dt>
                    <dd><span className="t-mono" style={{ wordBreak: 'break-all' }}>{asset.drive.md5}</span></dd>
                  </div>
                )}
                <div className="def"><dt>Content type</dt><dd className="t-mono">{asset.drive.mimeType}</dd></div>
                <div className="def"><dt>In Drive since</dt><dd>{date(asset.drive.uploadedAt, true)}</dd></div>
                {asset.drive.modifiedAt && (
                  <div className="def"><dt>Last modified in Drive</dt><dd>{relative(asset.drive.modifiedAt)}</dd></div>
                )}
                {asset.drive.trashed && (
                  <div className="def">
                    <dt>Trash</dt>
                    <dd><span className="tag danger">In the Google Drive bin</span></dd>
                  </div>
                )}
              </dl>

              {asset.shares && asset.shares.length > 0 && (
                <div>
                  <div className="eyebrow" style={{ marginBottom: 8 }}>Active share links</div>
                  <div className="stack-2">
                    {asset.shares.map((s) => (
                      <div key={s._id} className="panel" style={{ boxShadow: 'none' }}>
                        <div className="panel-body spread" style={{ padding: 12 }}>
                          <div className="t-small">
                            {s.downloadCount}{s.maxDownloads ? ` / ${s.maxDownloads}` : ''} downloads ·{' '}
                            {s.expiresAt ? `expires ${relative(s.expiresAt)}` : 'never expires'}
                          </div>
                          <CopyButton value={s.url} label="Copy link" />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'versions' && (
            <>
              <div className="row-tight t-small">
                <b>Versions</b>
                <InfoTip label="About versions" className="sm" size={12}><p>Each version is its own file with its own history — nothing is overwritten. Google Drive keeps the earlier contents of a file that was replaced there; see Storage for its revisions.</p></InfoTip>
              </div>
              <div className="timeline">
                {(asset.versions ?? []).map((v) => (
                  <div key={v.assetId} className={`tl-item ${v.isCurrent ? 'on' : ''}`}>
                    <div className="spread">
                      <div style={{ minWidth: 0 }}>
                        <div className="row-tight">
                          <span className={`vchip ${v.isCurrent ? 'current' : ''}`}>{v.version}</span>
                          {v.isCurrent && <span className="t-small" style={{ color: 'var(--indigo-deep)', fontWeight: 700 }}>current</span>}
                        </div>
                        <div className="t-mono truncate" style={{ marginTop: 3 }} title={v.displayName}>{v.displayName}</div>
                        <div className="t-small">{date(v.createdAt)} · {bytes(v.sizeBytes)}</div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {tab === 'activity' && (
            <div className="stack-3">
              {(asset.activity ?? []).length === 0 ? (
                <div className="t-small">Nothing has happened to this file yet beyond arriving.</div>
              ) : (
                (asset.activity ?? []).map((e) => (
                  <div key={e._id} className="panel" style={{ boxShadow: 'none' }}>
                    <div className="panel-body" style={{ padding: 13 }}>
                      <div className="spread">
                        <span style={{ fontSize: 15 }}>
                          <b>{e.userName}</b> {ACTION_COPY[e.action] ?? e.action.toLowerCase()}
                        </span>
                        <span className="t-small">{relative(e.timestamp)}</span>
                      </div>
                      {Boolean(e.before) && (
                        <div className="t-small t-mono" style={{ marginTop: 5, fontSize: 13.5 }}>
                          {JSON.stringify(e.before)} → {JSON.stringify(e.after)}
                        </div>
                      )}
                      <div className="t-small" style={{ fontSize: 13.5, marginTop: 3 }}>{e.userRole} · {e.ip}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

      </Drawer>

      {dialogs}
    </>
  );
}
