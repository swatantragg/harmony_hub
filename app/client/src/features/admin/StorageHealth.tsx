import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ShieldCheck, RefreshCw, Loader2, AlertTriangle, CheckCircle2, Database,
  HardDrive, FileWarning, ExternalLink, Folder as FolderIcon, Trash2, FolderSync,
} from 'lucide-react';
import { api } from '../../lib/api';
import { AvailabilityBadge, ConfirmDialog, EmptyState, Modal, Skeleton, useToast } from '../../components/ui';
import { Select } from '../../components/Select';
import { AssetList } from '../assets/AssetCard';
import { Pagination } from '../../components/Pagination';
import { AssetDrawer } from '../assets/AssetDrawer';
import { bytes, pluralise, relative } from '../../lib/format';
import { FINDING_COPY, STATUS_COPY } from '../../lib/assetTypes';
import { useDriveSync } from '../../lib/sync';
import type { Availability, Finding, Quota, SongRow, StorageHealth as Health } from '../../lib/types';
import { InfoTip } from '../../components/InfoTip';

interface SyncStatus {
  enabled: boolean;
  running: boolean;
  intervalSec: number;
  staleAfterSec: number;
  lastFinishedAt: string | null;
  lastMode: string | null;
  lastError: string | null;
}

interface Remedy { action: string; label: string; hint: string; danger?: boolean; needsSong?: boolean }

interface Leftover {
  name: string;
  driveFolderId: string | null;
  /** Every library row that points at it — more than one where two instances both adopted it. */
  folderIds: string[];
  createdAt: string | null;
  webViewLink: string | null;
  inDrive: boolean;
  inLibrary: boolean;
  blocked: string | null;
}
interface Leftovers { driveChecked: boolean; total: number; removable: number; data: Leftover[] }

/**
 * Empty folders earlier runs of the automated tests made in the live Drive,
 * before the test server was cut off from it. Shown only while there are some.
 */
function TestLeftovers() {
  const [confirming, setConfirming] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();

  const { data } = useQuery({
    queryKey: ['test-leftovers'],
    queryFn: () => api<Leftovers>('/admin/storage/test-leftovers'),
    staleTime: 60_000,
  });

  const remove = useMutation({
    mutationFn: () => api<{ removed: number; trashedInDrive: number; removedFromLibrary: number; failed: string[]; recoverableForDays: number }>(
      '/admin/storage/test-leftovers/remove', { method: 'POST' },
    ),
    onSuccess: (r) => {
      qc.invalidateQueries();
      toast({
        kind: r.failed.length ? 'warn' : 'ok',
        title: r.removed ? `Removed ${pluralise(r.removed, 'test folder')}` : 'Nothing was removed',
        body: `${r.trashedInDrive} moved to the Google Drive bin (recoverable for ${r.recoverableForDays} days), ${r.removedFromLibrary} taken off the folder lists.`
          + (r.failed.length ? ` Google Drive refused ${r.failed.length}: ${r.failed.join(', ')}.` : ''),
      });
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not remove them', body: e.message }),
  });

  if (!data?.total || !Array.isArray(data.data)) return null;

  return (
    <section>
      <div className="note warn">
        <Trash2 size={16} />
        <div className="grow">
          <b>{pluralise(data.total, 'folder')} left in Google Drive by the automated tests.</b>{' '}
          <InfoTip label="More about this" className="sm" size={12}>
            <p>
              Before SK-V5.1.0 every run of <span className="t-mono">npm test</span> made real, empty
              folders called “Harness folder …” and “Harness tags …” in this Drive, and the sync then listed
              them here as ordinary folders. The tests can no longer reach Drive.
            </p>
            <p>
              {data.removable > 0
                ? `${data.removable === data.total ? 'All' : data.removable} of them can go: they move to the Drive bin and off the lists here.`
                : 'None can be removed right now — the reasons are below.'}
            </p>
          </InfoTip>
          <details style={{ marginTop: 8 }}>
            <summary style={{ cursor: 'pointer' }}>Show the folders</summary>
            <ul style={{ margin: '8px 0 0', paddingLeft: 18, lineHeight: 1.7 }}>
              {data.data.map((f) => (
                <li key={f.driveFolderId ?? f.folderIds[0] ?? f.name}>
                  <span className="t-mono">{f.name}</span>
                  {' — '}
                  {f.blocked
                    ? <>kept: {f.blocked}</>
                    : [f.inDrive && 'in Drive', f.inLibrary && 'listed here'].filter(Boolean).join(' and ')}
                </li>
              ))}
            </ul>
          </details>
          {!data.driveChecked && (
            <div className="hint" style={{ marginTop: 6 }}>
              Google Drive is not answering, so only what is listed here was checked.
            </div>
          )}
        </div>
        {data.removable > 0 && (
          <button className="btn btn-secondary btn-sm" disabled={remove.isPending} onClick={() => setConfirming(true)}>
            {remove.isPending ? <Loader2 size={13} /> : <Trash2 size={13} />} Remove {data.removable}
          </button>
        )}
      </div>

      {confirming && (
        <ConfirmDialog
          title={`Remove ${pluralise(data.removable, 'test folder')}?`}
          body={
            <>
              Each one is empty and was made by the test suite — its name carries the moment it was
              created, and Drive agrees. They go to the Google Drive bin, where they stay recoverable
              for 30 days, and off the folder lists here. No file is touched.
            </>
          }
          confirmLabel={`Remove ${data.removable}`}
          onConfirm={() => remove.mutate()}
          onClose={() => setConfirming(false)}
        />
      )}
    </section>
  );
}

const REMEDIES: Record<string, Remedy[]> = {
  MISSING_IN_DRIVE: [
    { action: 'mark-lost', label: 'Mark permanently lost', hint: 'Flags the record so nobody keeps trying to download it. Put the file back in Google Drive later to replace it.', danger: true },
    { action: 'adopt', label: 'Re-scan and adopt', hint: 'If the file turned up somewhere else in the Drive, this brings it back under management.' },
  ],
  TRASHED_IN_DRIVE: [
    { action: 'untrash', label: 'Restore it from the bin', hint: 'Instant and free. Do this before Google empties the trash — after that, nothing can bring it back.' },
    { action: 'mark-lost', label: 'It was meant to go', hint: 'Accepts the deletion and flags the record as lost.', danger: true },
  ],
  UNTRACKED_IN_DRIVE: [
    { action: 'adopt', label: 'Adopt into the catalogue', hint: 'Creates a record so the file becomes searchable, taggable and shareable here.', needsSong: true },
    { action: 'quarantine', label: 'Move to Quarantine', hint: 'Sets it aside in the Quarantine folder without deleting anything, pending a decision.' },
    { action: 'delete-orphan', label: 'Move it to the bin', hint: 'Trashes the file in Google Drive. Recoverable for 30 days if you change your mind.', danger: true },
  ],
  UNTRACKED_FOLDER: [
    { action: 'adopt-folder', label: 'Adopt the folder', hint: 'Creates a GCloud folder for it. Run the check again afterwards to adopt what is inside.' },
    { action: 'accept', label: 'Leave it alone', hint: 'Not everything in the Drive has to be part of the library.' },
  ],
  SIZE_MISMATCH: [
    { action: 'accept-storage-truth', label: 'Accept Google Drive as the truth', hint: 'Updates the catalogue to match the file that is actually there.' },
  ],
  CHECKSUM_MISMATCH: [
    { action: 'accept-storage-truth', label: 'Accept Google Drive as the truth', hint: 'Updates the catalogue to match the file that is actually there.' },
  ],
  PARENT_DRIFT: [
    { action: 'follow-drive-folder', label: 'Follow the move', hint: 'Files it under wherever it now sits in Drive, creating the folder here if it is new.' },
    { action: 'move-back', label: 'Put it back', hint: 'Moves the Drive file back into the folder the catalogue says it belongs to.' },
  ],
  NAME_DRIFT: [
    { action: 'accept-drive-name', label: 'Use the name from Drive', hint: 'Somebody renamed it there on purpose. Adopt that name here.' },
    { action: 'restore-catalogue-name', label: 'Restore the catalogue name', hint: 'Renames the Drive file back to what GCloud calls it.' },
  ],
};

interface Slice { label: string; value: number; colour: string; free?: boolean; width: number }

// The bar is the whole allowance, not the used part of it: every used slice,
// then the free space as its own labelled slice. Drawing only the used slices
// made a nearly-full Drive look nearly empty, and left the one number people
// actually act on — what is still free — as an unlabelled gap.
function slices(quota: Quota): Slice[] {
  const limit = quota.limit ?? 0;
  if (quota.unlimited || limit <= 0) return [];

  const used = Math.min(Math.max(0, quota.usage ?? 0), limit);
  const free = Math.max(0, quota.available ?? limit - used);

  const parts = [
    { label: 'This library', value: quota.libraryBytes ?? 0, colour: 'var(--indigo)' },
    { label: 'Other files in the Drive', value: quota.otherDriveBytes ?? 0, colour: 'var(--indigo-soft)' },
    { label: 'In the bin', value: quota.usageInTrash, colour: 'var(--mismatch)' },
    { label: 'Gmail and Photos', value: quota.usageElsewhere, colour: 'var(--ink-3)' },
  ].map((seg) => ({ ...seg, value: Math.max(0, seg.value || 0) }));

  // Drive reports the totals; the breakdown is only as good as what the server
  // could attribute. Anything left over is still used space, so it gets a slice
  // rather than quietly shrinking the bar.
  const attributed = parts.reduce((n, seg) => n + seg.value, 0);
  if (used - attributed > 0) {
    parts.push({ label: 'Other Google usage', value: used - attributed, colour: 'var(--line-2)' });
  }

  // Widths come out of a running budget so rounding or an overlapping figure
  // from Drive can never push the row past 100%.
  let budget = limit;
  return [...parts, { label: 'Free', value: free, colour: 'var(--surface-2)', free: true }]
    .filter((seg) => seg.value > 0)
    .map((seg) => {
      const shown = Math.max(0, Math.min(seg.value, budget));
      budget -= shown;
      return { ...seg, width: (shown / limit) * 100 };
    })
    .filter((seg) => seg.width > 0);
}

function QuotaPanel({ quota, trashDays }: { quota: Quota; trashDays: number }) {
  const critical = !quota.unlimited && quota.percentUsed >= 90;
  const warn = !quota.unlimited && quota.percentUsed >= 75;

  const segments = slices(quota);
  const usedBytes = Math.min(Math.max(0, quota.usage ?? 0), quota.limit ?? 0);

  return (
    <div className={`panel ${critical ? 'danger' : ''}`} style={critical ? { borderColor: 'var(--danger)' } : undefined}>
      <div className="panel-head spread">
        <span className="t-h3 row-tight"><HardDrive size={15} color="var(--ink-3)" /> Space in Google Drive</span>
        {quota.account && <span className="t-small">{quota.account.email}</span>}
      </div>
      <div className="panel-body stack-3">
        {quota.unlimited ? (
          <div className="note ok">
            <CheckCircle2 size={15} />
            <div>
              <b>No storage limit.</b>{' '}
              <InfoTip label="More about this" className="sm" size={12}>
                <p>This is a Shared Drive on a pooled Workspace plan, so the library is not competing with anybody&rsquo;s inbox for room.</p>
              </InfoTip>
            </div>
          </div>
        ) : (
          <>
            <div className="kv-row">
              <span style={{ fontSize: 30, fontWeight: 700, color: critical ? 'var(--danger-ink)' : 'var(--ink)' }}>
                {bytes(quota.available ?? 0)}
              </span>
              <span className="t-small">free of {bytes(quota.limit ?? 0)}</span>
            </div>

            <div
              role="img"
              aria-label={`${bytes(usedBytes)} used, ${bytes(quota.available ?? 0)} free, of ${bytes(quota.limit ?? 0)}`}
              style={{
                display: 'flex', height: 10, borderRadius: 6, overflow: 'hidden',
                background: 'var(--surface-2)', border: '1px solid var(--line)',
              }}
            >
              {segments.map((seg) => (
                <div
                  key={seg.label}
                  title={`${seg.label} — ${bytes(seg.value)} (${seg.width.toFixed(1)}%)`}
                  style={{
                    width: `${seg.width}%`,
                    background: seg.colour,
                    borderLeft: seg.free ? '1px solid var(--line-2)' : undefined,
                  }}
                />
              ))}
            </div>

            <div className="kv-row">
              <span className="t-small">{bytes(usedBytes)} used · {quota.percentUsed}% of the allowance</span>
              <span className="t-small" style={{ fontWeight: 600 }}>{bytes(quota.available ?? 0)} free</span>
            </div>

            <div className="stack-2">
              {segments.map((seg) => (
                <div key={seg.label} className="kv-row">
                  <span className="row-tight t-small">
                    <span
                      style={{
                        width: 9, height: 9, borderRadius: 3, background: seg.colour, display: 'inline-block',
                        flex: 'none', border: seg.free ? '1px solid var(--line-2)' : undefined,
                      }}
                    />
                    <span className="truncate">{seg.free ? 'Free space' : seg.label}</span>
                  </span>
                  <span className="t-small t-mono">{bytes(seg.value)} · {seg.width.toFixed(0)}%</span>
                </div>
              ))}
            </div>

            {quota.usageInTrash > 0 && (
              <div className="note">
                <Trash2 size={15} />
                <div>
                  <b>{bytes(quota.usageInTrash)} in the bin still counts against the limit.</b>{' '}
                  <InfoTip label="More about this" className="sm" size={12}>
                    <p>Google frees it {trashDays} days after each file was trashed, or immediately if the bin is emptied by hand — on the Duplicates page.</p>
                  </InfoTip>
                </div>
              </div>
            )}

            {critical && (
              <div className="note danger">
                <AlertTriangle size={15} />
                <div>
                  <b>Nobody can add files in Drive when this reaches zero.</b>{' '}
                  <InfoTip label="More about this" className="sm" size={12}>
                    <p>Free space by emptying the bin and removing duplicates, or move the library to a Shared Drive with a pooled Workspace allowance.</p>
                  </InfoTip>
                </div>
              </div>
            )}
            {!critical && warn && (
              <div className="hint">Past three quarters full.</div>
            )}
          </>
        )}

      </div>
    </div>
  );
}

export function StorageHealth() {
  const [remedy, setRemedy] = useState<Finding | null>(null);
  const [openAsset, setOpenAsset] = useState<string | null>(null);
  const [params] = useSearchParams();
  const [reviewPageNo, setReviewPageNo] = useState(1);
  const [reviewSize, setReviewSize] = useState(50);
  const reviewRef = useRef<HTMLElement>(null);
  const qc = useQueryClient();
  const toast = useToast();

  const { data, isLoading } = useQuery({
    queryKey: ['storage-health'],
    queryFn: () => api<Health>('/admin/storage/health'),
  });

  const focused = params.get('focus') === 'review';
  useEffect(() => {
    if (!focused || !data) return;
    const target = reviewRef.current;
    if (typeof target?.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [focused, data]);

  const syncStatus = useQuery({
    queryKey: ['drive-sync'],
    queryFn: () => api<SyncStatus>('/admin/storage/sync'),
    refetchInterval: 30_000,
  });

  // Shared with the top bar: one run, and the popup in the corner reports it.
  const sync = useDriveSync();

  const reconcile = useMutation({
    mutationFn: () => api<{ counts: Record<string, number>; objectsScanned: number }>('/admin/storage/reconcile', { method: 'POST' }),
    onSuccess: (run) => {
      qc.invalidateQueries();
      const issues = Object.entries(run.counts).filter(([k]) => k !== 'CLASS_DRIFT').reduce((n, [, v]) => n + v, 0);
      toast({
        kind: issues ? 'warn' : 'ok',
        title: issues ? `${pluralise(issues, 'issue')} found` : 'Everything matches',
        body: `Compared ${run.objectsScanned} stored objects against the catalogue.`,
      });
    },
  });

  if (isLoading || !data) {
    return <div className="page stack-3"><Skeleton h={32} w="34%" /><Skeleton h={130} /><Skeleton h={280} /></div>;
  }

  const run = data.lastRunFull;
  const RANK: Record<string, number> = { critical: 0, integrity: 1, orphan: 2, informational: 3 };
  const open = (run?.findings ?? [])
    .filter((f) => !f.resolvedAt)
    .sort((a, b) => (RANK[a.severity] ?? 9) - (RANK[b.severity] ?? 9));
  const critical = open.filter((f) => f.severity === 'critical');
  const needingDecision = (data.byStatus.MISSING ?? 0) + (data.byStatus.MISMATCH ?? 0);

  const reviewPage = reviewSize === 0
    ? data.attention
    : data.attention.slice((reviewPageNo - 1) * reviewSize, reviewPageNo * reviewSize);

  return (
    <div className="page stack-5">
      <div className="spread page-head" style={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: 14 }}>
        <div className="title-row">
          <h1 className="t-h1">Storage health</h1>
          <InfoTip label="About storage health">
            <p><b>Anything added to Google Drive from outside the app is pulled in automatically.</b></p>
            {syncStatus.data?.enabled === false
              ? <p>Automatic syncing is switched off — use the sync button, or set DRIVE_SYNC_ENABLED=true.</p>
              : (
                <p>
                  Checked every {syncStatus.data?.intervalSec ?? 120}s, and again whenever a library screen is
                  more than {syncStatus.data?.staleAfterSec ?? 45}s out of date.
                  {syncStatus.data?.lastFinishedAt && (
                    <> Last synced {relative(syncStatus.data.lastFinishedAt)}
                      {syncStatus.data.lastMode ? ` (${syncStatus.data.lastMode})` : ''}.</>
                  )}
                </p>
              )}
            <p><b>Run the check now</b> compares every catalogued file with what Drive actually holds.</p>
            {run && (
              <p>
                Last compared {relative(run.finishedAt)} — {run.objectsScanned} Drive files across{' '}
                {run.foldersScanned ?? 0} folders, took {(run.durationMs / 1000).toFixed(1)}s.
              </p>
            )}
          </InfoTip>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <button className="btn" onClick={() => sync.mutate(true)} aria-live="polite">
            {sync.isPending ? <Loader2 size={16} className="spin" /> : <FolderSync size={16} />}
            {sync.isPending
              ? <>Reading Drive… <span style={{ fontVariantNumeric: 'tabular-nums' }}>{sync.elapsed}</span></>
              : 'Sync from Drive now'}
          </button>
          <button className="btn btn-spark" disabled={reconcile.isPending} onClick={() => reconcile.mutate()}>
            {reconcile.isPending ? <Loader2 size={16} /> : <RefreshCw size={16} />}
            {reconcile.isPending ? 'Comparing…' : 'Run the check now'}
          </button>
        </div>
      </div>

      {(syncStatus.data?.enabled === false || syncStatus.data?.lastError) && (
        <div className="note warn">
          <FolderSync size={16} />
          <div>
            <b>
              {syncStatus.data?.lastError
                ? `The last sync failed: ${syncStatus.data.lastError}`
                : 'Automatic syncing is switched off.'}
            </b>
          </div>
        </div>
      )}

      <TestLeftovers />

      {data.quota && (
        <QuotaPanel quota={data.quota} trashDays={data.storage?.trashRecoverableForDays ?? 30} />
      )}

      <div className={`note ${critical.length ? 'danger' : 'ok'}`}>
        {critical.length ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
        <div>
          {critical.length ? (
            <>
              <b>{pluralise(critical.length, 'file is', 'files are')} catalogued but not in storage.</b>{' '}
              <InfoTip label="More about this" className="sm" size={12}>
                <p>Nothing can be downloaded or shared until each one is resolved below.</p>
              </InfoTip>
            </>
          ) : (
            <>
              <b>Every catalogued file is present in storage.</b>{' '}
              {open.length > 0 && `${pluralise(open.length, 'lower-priority note')} below.`}
            </>
          )}
        </div>
      </div>

      <section>
        <h2 className="t-h2" style={{ marginBottom: 13 }}>Where every file stands</h2>

        <div className="tiles status-tiles">
          {(Object.entries(data.byStatus) as [Availability, number][]).map(([status, n]) => (
            <Link
              key={status}
              to={`/?availability=${status}`}
              className="stat"
              data-status={status}
              style={{
                textDecoration: 'none',
                borderColor: n > 0 && ['MISSING', 'MISMATCH'].includes(status) ? 'var(--st)' : undefined,
              }}
            >
              <div style={{ marginBottom: 8 }}><AvailabilityBadge status={status} /></div>
              <div className="stat-v" style={{ fontSize: 28, color: n > 0 ? 'var(--st-ink)' : 'var(--ink-3)' }}>{n}</div>
              <div className="stat-n" style={{ whiteSpace: 'normal' }}>{STATUS_COPY[status].short}</div>
            </Link>
          ))}
        </div>
      </section>

      <section>
        <div className="spread" style={{ marginBottom: 13 }}>
          <h2 className="t-h2 row-tight"><FileWarning size={16} color="var(--ink-3)" /> What the comparison found</h2>
          <span className="t-small">
            {open.length} open · {(run?.findings.length ?? 0) - open.length} resolved
            {(run?.findingsOmitted ?? 0) > 0 && <> · {run?.findingsOmitted} more, least severe, not listed</>}
          </span>
        </div>

        {open.length === 0 && !run?.findingsOmitted ? (
          <EmptyState
            icon={<ShieldCheck size={26} />}
            title="No disagreements"
            body="The library and Google Drive agree on every file."
          />
        ) : (
          <div className="stack-3">
            {open.map((f) => {
              const copy = FINDING_COPY[f.kind];
              const severity = f.severity === 'critical' ? 'danger' : f.severity === 'informational' ? 'neutral' : '';
              return (
                <div key={f._id} className="panel" style={{ borderLeft: `3px solid ${f.severity === 'critical' ? 'var(--danger)' : f.severity === 'informational' ? 'var(--info)' : 'var(--mismatch)'}` }}>
                  <div className="panel-body">
                    <div className="spread" style={{ alignItems: 'flex-start', gap: 14, flexWrap: 'wrap' }}>
                      <div className="grow" style={{ minWidth: 240 }}>
                        <div className="row-tight" style={{ marginBottom: 5 }}>
                          <span className="eyebrow" style={{ color: f.severity === 'critical' ? 'var(--danger-ink)' : 'var(--ink-3)' }}>
                            {copy.label}
                          </span>
                          <InfoTip label={`About “${copy.label}”`} className="sm" size={12}>
                            <p>{copy.meaning}</p>
                            {f.detail && <p>{f.detail}</p>}
                            <p className="t-mono" style={{ fontSize: 12.5, opacity: 0.8 }}>{f.fileId ?? f.key}</p>
                          </InfoTip>
                        </div>
                        <div style={{ fontWeight: 700, fontSize: 16, wordBreak: 'break-word' }}>{f.displayName}</div>
                        {f.songTitle && <div className="t-small">{f.songTitle}</div>}
                      </div>

                      <div className="row-tight" style={{ flexWrap: 'wrap' }}>
                        {f.webViewLink && (
                          <a className="btn btn-ghost btn-sm" href={f.webViewLink} target="_blank" rel="noreferrer">
                            <ExternalLink size={13} /> View in Drive
                          </a>
                        )}
                        {f.assetId && (
                          <button className="btn btn-ghost btn-sm" onClick={() => setOpenAsset(f.assetId!)}>Open file</button>
                        )}
                        <button className="btn btn-secondary btn-sm" onClick={() => setRemedy(f)}>Decide what to do</button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {data.attention.length > 0 && (
        <section id="review" ref={reviewRef} style={focused ? { scrollMarginTop: 84 } : undefined}>
          <div className="spread" style={{ marginBottom: 13, flexWrap: 'wrap', gap: 10 }}>
            <h2 className="t-h2 row-tight">
              <FileWarning size={16} color="var(--ink-3)" /> Files needing review
              <InfoTip label="About files needing review" className="sm" size={12}>
                <p>
                  Each of these is catalogued but its stored file is missing or does not match. Open one to
                  see the full record, or use <b>What the comparison found</b> above to settle it — nothing
                  else in the library is affected.
                </p>
              </InfoTip>
            </h2>
            <span className="t-small">
              {pluralise(needingDecision, 'file')} missing or mismatched
            </span>
          </div>
          <AssetList
            assets={reviewPage}
            selectedId={openAsset}
            onOpen={(a) => setOpenAsset(a.assetId)}
          />

          <Pagination
            page={reviewPageNo}
            pageSize={reviewSize}
            total={data.attention.length}
            onPage={setReviewPageNo}
            onPageSize={(n) => { setReviewSize(n); setReviewPageNo(1); }}
            noun="file"
          />
        </section>
      )}

      <section className="auto-grid">
        <div className="panel">
          <div className="panel-head"><span className="t-h3 row-tight"><Database size={15} color="var(--ink-3)" /> By kind of file</span></div>
          <div className="panel-body stack-2">
            {Object.entries(data.byFamily).map(([fam, v]) => (
              <div key={fam} className="kv-row">
                <span className="t-small" style={{ fontWeight: 600 }}>{fam}</span>
                <span className="t-small">{pluralise(v.count, 'file')} · {bytes(v.bytes)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="panel">
          <div className="panel-head"><span className="t-h3 row-tight"><FolderIcon size={15} color="var(--ink-3)" /> By folder</span></div>
          <div className="panel-body stack-2">
            {Object.entries(data.byFolder)
              .sort((a, b) => b[1].bytes - a[1].bytes)
              .slice(0, 8)
              .map(([name, v]) => (
                <div key={name} className="kv-row" title={name}>
                  <span className="t-small" style={{ fontWeight: 600 }}>{name}</span>
                  <span className="t-small">{pluralise(v.count, 'file')} · {bytes(v.bytes)}</span>
                </div>
              ))}
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <span className="t-h3 row-tight">
              The connected Drive
              <InfoTip label="About sharing from this Drive" className="sm" size={12}>
                <p>
                  Nothing here is shared publicly. Every download is a short-lived signed link that GCloud
                  issues and can revoke, never a Google sharing permission.
                </p>
              </InfoTip>
            </span>
          </div>
          <div className="panel-body stack-2">
            <div>
              <div className="t-small">Account</div>
              <div className="t-mono" style={{ fontSize: 14.5 }}>{data.storage?.account?.email ?? '—'}</div>
            </div>
            <div>
              <div className="t-small">Sign-in method</div>
              <div className="t-mono" style={{ fontSize: 14.5 }}>
                {data.storage?.mode === 'oauth' ? 'OAuth user account' : 'Service account'}
              </div>
            </div>
            <div>
              <div className="t-small">Location</div>
              <div className="t-mono" style={{ fontSize: 14.5 }}>
                {data.storage?.sharedDriveId ? `Shared Drive ${data.storage.sharedDriveId}` : 'My Drive'}
              </div>
            </div>
            <div>
              <div className="t-small">Library root folder</div>
              <div className="keytext" style={{ fontSize: 13.5 }}>{data.storage?.rootFolderId ?? '—'}</div>
            </div>
          </div>
        </div>
      </section>

      {remedy && <RemedyDialog finding={remedy} onClose={() => setRemedy(null)} />}
      {openAsset && <AssetDrawer assetId={openAsset} onClose={() => setOpenAsset(null)} />}
    </div>
  );
}

function RemedyDialog({ finding, onClose }: { finding: Finding; onClose: () => void }) {
  const [songId, setSongId] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const qc = useQueryClient();
  const toast = useToast();

  const { data: songs } = useQuery({
    queryKey: ['songs', ''],
    queryFn: () => api<{ data: SongRow[] }>('/songs'),
    enabled: finding.kind === 'UNTRACKED_IN_DRIVE',
  });

  const apply = useMutation({
    mutationFn: (action: string) =>
      api<{ note: string }>(`/admin/storage/findings/${finding._id}/resolve`, {
        method: 'POST',
        body: { action, songId },
      }),
    onSuccess: (r) => {
      qc.invalidateQueries();
      toast({ kind: 'ok', title: 'Resolved', body: r.note });
      onClose();
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not resolve', body: e.message }),
  });

  const options = REMEDIES[finding.kind] ?? [];

  return (
    <Modal
      title="Decide what to do"
      subtitle={finding.displayName}
      info={(
        <>
          <p>{FINDING_COPY[finding.kind]?.meaning}</p>
          <p className="t-mono" style={{ fontSize: 12.5, opacity: 0.8 }}>{finding.fileId ?? finding.key}</p>
        </>
      )}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button
            className="btn btn-primary"
            disabled={!chosen || apply.isPending}
            onClick={() => chosen && apply.mutate(chosen)}
          >
            Apply
          </button>
        </>
      }
    >
      <div className="stack-3">
        {finding.webViewLink && (
          <a className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start', paddingLeft: 0 }} href={finding.webViewLink} target="_blank" rel="noreferrer">
            Open it in Google Drive
          </a>
        )}

        {options.map((o) => (
          <label
            key={o.action}
            className="panel"
            style={{
              display: 'block', cursor: 'pointer', padding: 14, boxShadow: 'none',
              borderColor: chosen === o.action ? 'var(--indigo)' : 'var(--line)',
              background: chosen === o.action ? 'var(--indigo-soft)' : 'var(--surface)',
            }}
          >
            <div className="check">
              <input type="radio" name="remedy" checked={chosen === o.action} onChange={() => setChosen(o.action)} style={{ accentColor: 'var(--indigo)' }} />
              <span>
                <span className="label" style={{ color: o.danger ? 'var(--danger-ink)' : undefined }}>{o.label}</span>
                <span className="hint">{o.hint}</span>
              </span>
            </div>

            {o.needsSong && chosen === o.action && (
              <div className="field" style={{ marginTop: 12 }}>
                <label className="label">Attach it to which song?</label>
                <Select
                  value={songId}
                  onChange={setSongId}
                  options={[
                    { value: '', label: 'No song — file it loose' },
                    ...(songs?.data ?? []).map((s) => ({ value: s._id, label: s.title, hint: s.artistName })),
                  ]}
                  ariaLabel="Which song does it belong to"
                />
              </div>
            )}
          </label>
        ))}
      </div>
    </Modal>
  );
}
