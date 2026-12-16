import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Copy, Loader2, Trash2, Link2, Layers, EyeOff, RefreshCw, AlertTriangle,
  CheckCircle2, Info, ExternalLink, Sparkles, HardDrive, ChevronDown,
} from 'lucide-react';
import { api, auth, qs, stepUp } from '../../lib/api';
import { EmptyState, Modal, PasswordInput, Skeleton, useToast } from '../../components/ui';
import { Select } from '../../components/Select';
import { LIST_PAGE_SIZES, Pagination, usePaged } from '../../components/Pagination';
import { bytes, date, pluralise, relative } from '../../lib/format';
import { useSession } from '../../app/session';
import { AssetDrawer } from '../assets/AssetDrawer';
import type { DuplicateGroup, DuplicateMember, DuplicateReport } from '../../lib/types';
import { InfoTip } from '../../components/InfoTip';

function ScanResultDialog({ report, onClose }: { report: DuplicateReport; onClose: () => void }) {
  const certain = report.groups.filter((g) => g.kind === 'IDENTICAL').length;
  const suspected = report.groups.length - certain;
  const clean = certain === 0 && suspected === 0;

  return (
    <Modal
      title={clean ? 'Everything is up to date' : 'Scan finished'}
      subtitle={`${report.assetsScanned} files compared in ${report.durationMs}ms`}
      onClose={onClose}
      footer={<button className="btn btn-primary" onClick={onClose}>Close</button>}
    >
      <div className={`note ${clean ? 'ok' : 'warn'}`}>
        {clean ? <CheckCircle2 size={16} /> : <Copy size={16} />}
        <div>
          {clean ? (
            <>
              <b>No duplicates in the library.</b> Every file has a distinct checksum, and nothing
              looks like a re-export of anything else. There is nothing to clean up.
            </>
          ) : (
            <>
              {certain > 0 && (
                <>
                  <b>{pluralise(certain, 'group')} of byte-identical copies</b>, holding{' '}
                  {bytes(report.totals.certainReclaimableBytes)} that could be freed.
                </>
              )}
              {certain > 0 && suspected > 0 && ' '}
              {suspected > 0 && (
                <>{pluralise(suspected, 'further set')} look similar and are worth a glance.</>
              )}
            </>
          )}
        </div>
      </div>
      <div className="t-small" style={{ marginTop: 12 }}>
        The comparison runs against checksums Google computed when each file arrived in Drive, so it
        needs no Drive calls and can be re-run as often as you like.
      </div>
    </Modal>
  );
}

const KIND: Record<string, {
  label: string;
  certainty: string;
  colour: string;
  icon: typeof Copy;
  canLink: boolean;
  defaultAction: 'trash' | 'version' | null;
}> = {
  IDENTICAL: {
    label: 'The same file, stored more than once',
    certainty: 'Certain',
    colour: 'var(--danger)',
    icon: Copy,
    canLink: true,
    defaultAction: 'trash',
  },
  PERCEPTUAL: {
    label: 'The same footage, encoded differently',
    certainty: 'Very likely',
    colour: 'var(--mismatch)',
    icon: Sparkles,
    canLink: false,
    defaultAction: null,
  },
  SAME_MEDIA: {
    label: 'Probably one video, exported twice',
    certainty: 'Likely',
    colour: 'var(--mismatch)',
    icon: Layers,
    canLink: false,
    defaultAction: null,
  },
  SAME_NAME: {
    label: 'Named alike — worth a look',
    certainty: 'Unconfirmed',
    colour: 'var(--info)',
    icon: EyeOff,
    canLink: false,
    defaultAction: null,
  },
};

export function Dedupe() {
  const [level, setLevel] = useState<'exact' | 'near' | 'all'>('all');
  const [family, setFamily] = useState('');
  const [resolving, setResolving] = useState<DuplicateGroup | null>(null);
  const [openAsset, setOpenAsset] = useState<string | null>(null);
  const can = useSession((s) => s.can);
  const qc = useQueryClient();
  const toast = useToast();

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['dedupe', level, family],
    queryFn: () => api<DuplicateReport>(`/dedupe/scan${qs({ level, family })}`),
  });

  const [scanning, setScanning] = useState(false);
  const [scanReport, setScanReport] = useState<DuplicateReport | null>(null);

  const runScan = async () => {
    setScanning(true);
    try {
      const r = await refetch();
      if (r.data) setScanReport(r.data);
    } finally {
      setScanning(false);
    }
  };

  const paged = usePaged(data?.groups ?? [], { initialSize: 12, resetKey: `${level}|${family}` });

  const buildHashes = useMutation({
    mutationFn: () => api<{ total: number }>('/dedupe/perceptual/build', { method: 'POST' }),
    onSuccess: (r) => toast({
      kind: 'info',
      title: 'Reading files back from Drive',
      body: `Hashing ${pluralise(r.total, 'file')}. This reads every one of them out of Google Drive, so it takes a while — the results appear as they land.`,
    }),
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not start', body: e.message }),
  });

  if (isLoading || !data) {
    return <div className="page stack-3"><Skeleton h={32} w="34%" /><Skeleton h={120} /><Skeleton h={300} /></div>;
  }

  const certain = data.groups.filter((g) => g.kind === 'IDENTICAL');
  const uncertain = data.groups.filter((g) => g.kind !== 'IDENTICAL');

  return (
    <div className="page stack-5">
      <div className="spread page-head" style={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: 14 }}>
        <div className="title-row">
          <h1 className="t-h1">Duplicates</h1>
          <InfoTip label="About duplicates">
            <p>Files stored more than once in Google Drive, found from the checksums Google computes when a file arrives — no file is read to do it.</p>
            <p>Scanned {data.assetsScanned} files in {data.durationMs}ms.</p>
          </InfoTip>
        </div>
        <button className="btn btn-secondary" disabled={scanning || isFetching} onClick={runScan}>
          {scanning || isFetching ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />}
          {scanning || isFetching ? 'Scanning…' : 'Scan again'}
        </button>
      </div>

      <div className={`note ${certain.length ? 'warn' : 'ok'}`}>
        {certain.length ? <Copy size={16} /> : <CheckCircle2 size={16} />}
        <div>
          {certain.length ? (
            <>
              <b>
                {bytes(data.totals.certainReclaimableBytes)} of Google Drive is holding files it
                already has.
              </b>{' '}
              <InfoTip label="More about this" className="sm" size={12}>
                <p>
                  {pluralise(certain.length, 'group')} of byte-identical copies, confirmed by the
                  checksum Google itself computed when the file arrived.
                  {data.totals.crossFolderGroups > 0 && (
                    <> {pluralise(data.totals.crossFolderGroups, 'group spans', 'groups span')} more than one folder.</>
                  )}
                </p>
              </InfoTip>
            </>
          ) : (
            <>
              <b>No file is stored twice.</b>
              {uncertain.length > 0 && <> {pluralise(uncertain.length, 'set')} below look similar.</>}
            </>
          )}
        </div>
      </div>

      <div className="toolbar">
        <div className="seg">
          {([['all', 'Everything'], ['exact', 'Identical only'], ['near', 'Identical + same media']] as const).map(([v, label]) => (
            <button key={v} className={level === v ? 'on' : ''} onClick={() => setLevel(v)} aria-pressed={level === v}>{label}</button>
          ))}
        </div>
        <Select
          style={{ maxWidth: 190 }}
          value={family}
          onChange={setFamily}
          options={[
            { value: '', label: 'Every kind of file' },
            ...['Video', 'Audio', 'Image', 'Document'].map((f) => ({ value: f, label: `${f} only` })),
          ]}
          ariaLabel="Filter by kind of file"
        />
      </div>

      {data.groups.length > 0 && (
        <div className="tiles as-list">
          {Object.entries(data.byKind).map(([kind, v]) => {
            const meta = KIND[kind];
            return (
              <div key={kind} className="stat plain" style={{ borderLeft: `3px solid ${meta?.colour ?? 'var(--line)'}` }}>
                <div className="eyebrow" style={{ marginBottom: 6, color: meta?.colour }}>{meta?.certainty ?? kind}</div>
                <div className="stat-v" style={{ fontSize: 25 }}>{v.groups}</div>
                <div className="stat-n" style={{ whiteSpace: 'normal' }}>
                  {meta?.label ?? kind} · {pluralise(v.files, 'file')}
                  {v.reclaimableBytes > 0 && <> · {bytes(v.reclaimableBytes)}</>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {data.groups.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 size={26} />}
          title="Nothing is duplicated"
          body="Every file in the library is distinct."
        />
      ) : (
        <div className="stack-4">
          {paged.rows.map((group) => (
            <GroupCard
              key={group._id}
              group={group}
              canResolve={can('asset:delete')}
              onResolve={() => setResolving(group)}
              onOpenAsset={setOpenAsset}
            />
          ))}
          <Pagination {...paged.bind} noun="group" sizes={LIST_PAGE_SIZES} />
        </div>
      )}

      <section className="panel">
        <div className="panel-head">
          <span className="t-h3 row-tight">
            <Sparkles size={15} color="var(--ink-3)" /> Find the same footage at different resolutions
            <InfoTip label="About finding the same footage" className="sm" size={12}>
              <p>
                Checksums, sizes and names cannot tell a 1080p master from its 720p re-encode — every byte
                differs. Perceptual hashing can: it samples frames from each file, reduces them to their broad
                light-and-dark structure, and compares those.
              </p>
              <p>
                It reads every video back out of Google Drive and decodes it, so it is slow and costs
                bandwidth, and it needs ffmpeg on the server. Results are cached against each file until that
                file changes.
              </p>
            </InfoTip>
          </span>
        </div>
        <div className="panel-body stack-3">
          {data.perceptualEnabled ? (
            <div>
              <button className="btn btn-secondary" disabled={buildHashes.isPending} onClick={() => buildHashes.mutate()}>
                {buildHashes.isPending ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}
                Build the hashes
              </button>
            </div>
          ) : (
            <div className="note neutral">
              <Info size={15} />
              <div>
                Turned off.{' '}
                <InfoTip label="How to turn it on" className="sm" size={12}>
                  <p>Set DEDUPE_PERCEPTUAL=true in app/.env and install ffmpeg. The other three tiers work without it.</p>
                </InfoTip>
              </div>
            </div>
          )}
        </div>
      </section>

      {can('asset:purge') && <EmptyTrashPanel />}

      {scanReport && <ScanResultDialog report={scanReport} onClose={() => setScanReport(null)} />}
      {resolving && <ResolveDialog group={resolving} onClose={() => setResolving(null)} />}
      {openAsset && <AssetDrawer assetId={openAsset} onClose={() => setOpenAsset(null)} />}
    </div>
  );
}


function GroupCard({
  group, canResolve, onResolve, onOpenAsset,
}: {
  group: DuplicateGroup;
  canResolve: boolean;
  onResolve: () => void;
  onOpenAsset: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(group.kind === 'IDENTICAL');
  const meta = KIND[group.kind] ?? KIND.SAME_NAME;
  const Icon = meta.icon;

  return (
    <div className="panel" style={{ borderLeft: `3px solid ${meta.colour}` }}>
      <div className="panel-body stack-3">
        <div className="spread" style={{ alignItems: 'flex-start', gap: 14, flexWrap: 'wrap' }}>
          <div className="grow" style={{ minWidth: 'min(260px, 100%)' }}>
            <div className="row-tight" style={{ marginBottom: 4 }}>
              <Icon size={14} color={meta.colour} />
              <span className="eyebrow" style={{ color: meta.colour }}>{meta.certainty}</span>
              {group.spansFolders && (
                <span className="tag">across {pluralise(group.folders.length, 'folder')}</span>
              )}
            </div>
            <div className="row-tight" style={{ fontWeight: 700, fontSize: 17 }}>
              {meta.label}
              {group.reason && (
                <InfoTip label="Why these are grouped" className="sm" size={12}><p>{group.reason}</p></InfoTip>
              )}
            </div>
          </div>

          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 21.5, fontWeight: 700 }}>{bytes(group.reclaimableBytes)}</div>
            <div className="t-small">
              {group.reclaimableBytes > 0 ? 'recoverable' : 'already shared'} · {pluralise(group.count, 'file')}
            </div>
          </div>
        </div>

        <button className="btn btn-ghost btn-sm" style={{ paddingLeft: 0 }} onClick={() => setExpanded((v) => !v)}>
          <ChevronDown size={14} style={{ transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform 150ms' }} />
          {expanded ? 'Hide the files' : `Show all ${group.count} files`}
        </button>

        {expanded && (
          <div className="stack-2">
            {group.members.map((m) => (
              <MemberRow
                key={m.assetId}
                member={m}
                isKeeper={m.assetId === group.suggestedKeepId}
                onOpen={() => onOpenAsset(m.assetId)}
              />
            ))}
          </div>
        )}

        {canResolve && (
          <div className="row-tight" style={{ flexWrap: 'wrap' }}>
            <button className="btn btn-primary btn-sm" onClick={onResolve}>Decide what to do</button>
            {group.kind !== 'IDENTICAL' && (
              <span className="t-small" style={{ maxWidth: '52ch' }}>
                These are not confirmed duplicates. Open a couple and compare them before removing
                anything.
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function MemberRow({ member, isKeeper, onOpen }: { member: DuplicateMember; isKeeper: boolean; onOpen: () => void }) {
  return (
    <div
      className="panel"
      style={{
        boxShadow: 'none',
        background: isKeeper ? 'var(--ok-soft, var(--surface-2))' : 'var(--surface-2)',
        borderColor: isKeeper ? 'var(--ok)' : 'var(--line)',
      }}
    >
      <div className="panel-body spread" style={{ padding: 12, gap: 12, flexWrap: 'wrap' }}>
        <div className="grow" style={{ minWidth: 220 }}>
          <div className="row-tight">
            {isKeeper && <span className="tag ok">suggested keep</span>}
            {member.isLinkedCopy && <span className="tag">shares its file</span>}
            <button className="btn btn-ghost btn-sm" style={{ padding: 0, fontWeight: 700 }} onClick={onOpen}>
              {member.displayName}
            </button>
          </div>
          <div className="t-small" style={{ marginTop: 3 }}>
            {member.folderName ?? 'Library root'}
            {member.songTitle && <> · {member.songTitle}</>}
            {member.artistName && <> · {member.artistName}</>}
          </div>
          <div className="t-small">
            {bytes(member.sizeBytes)}
            {member.durationSec != null && <> · {Math.round(member.durationSec)}s</>}
            {member.dimensions && <> · {member.dimensions}</>}
            {' · '}added {relative(member.createdAt)}{member.origin === 'DRIVE' ? ' in Google Drive' : ` by ${member.uploadedByName}`}
          </div>
        </div>
        {member.webViewLink && (
          <a className="btn btn-ghost btn-sm" href={member.webViewLink} target="_blank" rel="noreferrer">
            <ExternalLink size={13} /> Drive
          </a>
        )}
      </div>
    </div>
  );
}


function ResolveDialog({ group, onClose }: { group: DuplicateGroup; onClose: () => void }) {
  const meta = KIND[group.kind] ?? KIND.SAME_NAME;
  const [keepId, setKeepId] = useState(group.suggestedKeepId);
  const [action, setAction] = useState<string | null>(meta.defaultAction);
  const qc = useQueryClient();
  const toast = useToast();

  const resolve = useMutation({
    mutationFn: () => api<{ note: string; bytesReclaimed: number; failed?: string[] }>('/dedupe/resolve', {
      method: 'POST',
      body: { groupId: group._id, action, keepId },
    }),
    onSuccess: (r) => {
      qc.invalidateQueries();
      // Some can be refused by Google Drive while the rest go through.
      if (r.failed?.length) {
        toast({
          kind: 'warn',
          title: `Google Drive would not bin ${r.failed.length === 1 ? 'one copy' : `${r.failed.length} copies`}`,
          body: `Still in Drive: ${r.failed.slice(0, 3).join(', ')}${r.failed.length > 3 ? ` and ${r.failed.length - 3} more` : ''}. Try again later, or bin ${r.failed.length === 1 ? 'it' : 'them'} in Google Drive.`,
        });
      } else {
        toast({ kind: 'ok', title: 'Done', body: r.note });
      }
      onClose();
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not resolve', body: e.message }),
  });

  const options = [
    meta.canLink && {
      action: 'link',
      icon: Link2,
      label: 'Make them one file, and keep everything on it',
      hint: `The ${group.count} entries become one at the next sync with Google Drive, in the folder of the one you keep. It gets the tags of the others, and every share link keeps working. The redundant copies go to the Drive bin. This is usually the right answer.`,
      recommended: true,
    },
    {
      action: 'trash',
      icon: Trash2,
      label: 'Keep one, bin the rest',
      hint: `Removes the other ${group.count - 1} from the library and moves them to the Google Drive bin — recoverable for 30 days if this turns out to be wrong.`,
      danger: true,
    },
    {
      action: 'version',
      icon: Layers,
      label: 'They are takes of one thing',
      hint: 'Not duplicates at all — different cuts or revisions. Groups them into one version history so they read as a lineage instead of clutter. Nothing is deleted.',
    },
    {
      action: 'ignore',
      icon: EyeOff,
      label: 'These are meant to be separate',
      hint: 'Dismisses this group so it stops appearing. The decision survives future scans.',
    },
  ].filter(Boolean) as { action: string; icon: typeof Copy; label: string; hint: string; danger?: boolean; recommended?: boolean }[];

  const needsKeeper = action === 'link' || action === 'trash' || action === 'version';

  return (
    <Modal
      title="Resolve these duplicates"
      subtitle={`${group.count} files · ${meta.certainty.toLowerCase()}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button
            className={`btn ${action === 'trash' ? 'btn-danger' : 'btn-primary'}`}
            disabled={!action || resolve.isPending}
            onClick={() => resolve.mutate()}
          >
            {resolve.isPending ? <Loader2 size={14} className="spin" /> : null}
            {action === 'trash' ? 'Move them to the bin' : 'Apply'}
          </button>
        </>
      }
    >
      <div className="stack-4">
        <div className={`note ${group.kind === 'IDENTICAL' ? 'neutral' : 'warn'}`}>
          {group.kind === 'IDENTICAL' ? <Info size={15} /> : <AlertTriangle size={15} />}
          <div>{group.reason}</div>
        </div>

        {needsKeeper && (
          <div className="field">
            <label className="label">Which one is the keeper?</label>
            <div className="stack-2">
              {group.members.map((m) => (
                <label
                  key={m.assetId}
                  className="panel"
                  style={{
                    display: 'block', cursor: 'pointer', padding: 12, boxShadow: 'none',
                    borderColor: keepId === m.assetId ? 'var(--indigo)' : 'var(--line)',
                    background: keepId === m.assetId ? 'var(--indigo-soft)' : 'var(--surface)',
                  }}
                >
                  <div className="check">
                    <input
                      type="radio"
                      name="keeper"
                      checked={keepId === m.assetId}
                      onChange={() => setKeepId(m.assetId)}
                      style={{ accentColor: 'var(--indigo)' }}
                    />
                    <span>
                      <span className="label">{m.displayName}</span>
                      <span className="hint">
                        {m.folderName ?? 'Library root'}
                        {m.songTitle && <> · filed under {m.songTitle}</>}
                        {' · '}{bytes(m.sizeBytes)} · added {date(m.createdAt)}
                        {m.assetId === group.suggestedKeepId && ' · best filed, and the oldest'}
                      </span>
                    </span>
                  </div>
                </label>
              ))}
            </div>
          </div>
        )}

        <div className="field">
          <label className="label">What should happen?</label>
          <div className="stack-2">
            {options.map((o) => {
              const Icon = o.icon;
              return (
                <label
                  key={o.action}
                  className="panel"
                  style={{
                    display: 'block', cursor: 'pointer', padding: 14, boxShadow: 'none',
                    borderColor: action === o.action ? 'var(--indigo)' : 'var(--line)',
                    background: action === o.action ? 'var(--indigo-soft)' : 'var(--surface)',
                  }}
                >
                  <div className="check">
                    <input
                      type="radio"
                      name="dedupe-action"
                      checked={action === o.action}
                      onChange={() => setAction(o.action)}
                      style={{ accentColor: 'var(--indigo)' }}
                    />
                    <span>
                      <span className="label row-tight" style={{ color: o.danger ? 'var(--danger-ink)' : undefined }}>
                        <Icon size={14} /> {o.label}
                        {o.recommended && <span className="tag ok">recommended</span>}
                      </span>
                      <span className="hint">{o.hint}</span>
                    </span>
                  </div>
                </label>
              );
            })}
          </div>
        </div>

        {action === 'trash' && group.kind !== 'IDENTICAL' && (
          <div className="note danger">
            <AlertTriangle size={15} />
            <div>
              <b>These files are not confirmed to be the same.</b> They were grouped because they
              look alike, not because their contents match. Open them side by side before doing this.
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

function EmptyTrashPanel() {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [password, setPassword] = useState('');
  const [wrong, setWrong] = useState<string | null>(null);
  const needsPassword = !auth.hasStepUp();
  const qc = useQueryClient();
  const toast = useToast();

  const empty = useMutation({
    mutationFn: () => api<{ bytesFreed: number | null }>('/dedupe/empty-trash', {
      method: 'POST',
      body: { confirm: 'EMPTY TRASH' },
    }),
    onSuccess: (r) => {
      qc.invalidateQueries();
      toast({
        kind: 'ok',
        title: 'Bin emptied',
        body: r.bytesFreed ? `${bytes(r.bytesFreed)} freed in Google Drive.` : 'Google Drive has released the space.',
      });
      setOpen(false);
      setTyped('');
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not empty the bin', body: e.message }),
  });

  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <span className="t-h3 row-tight">
            <HardDrive size={15} color="var(--ink-3)" /> Get the space back now
            <InfoTip label="About emptying the bin" className="sm" size={12}>
              <p>
                Removing a duplicate moves it to the Google Drive bin, where it still counts against the
                quota until Google clears it 30 days later. If the Drive is full today, emptying the bin is
                the only thing that helps today.
              </p>
            </InfoTip>
          </span>
        </div>
        <div className="panel-body stack-3">
          <div className="note">
            <AlertTriangle size={15} />
            <div>
              This empties the connected account&rsquo;s <b>entire</b> Drive bin, including files
              GCloud never touched. Nothing in it can be recovered afterwards.
            </div>
          </div>
          <div><button className="btn btn-secondary" onClick={() => setOpen(true)}>Empty the Drive bin…</button></div>
        </div>
      </section>

      {open && (
        <Modal
          title="Empty the Google Drive bin?"
          subtitle="This cannot be undone"
          onClose={() => setOpen(false)}
          footer={
            <>
              <button className="btn btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
              <button
                className="btn btn-danger"
                disabled={typed !== 'EMPTY TRASH' || (needsPassword && !password) || empty.isPending}
                onClick={async () => {
                  const refused = needsPassword ? await stepUp(password) : null;
                  if (refused) { setWrong(refused); setPassword(''); return; }
                  empty.mutate();
                }}
              >
                {empty.isPending ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
                Empty it permanently
              </button>
            </>
          }
        >
          <div className="stack-3">
            <div className="note danger">
              <AlertTriangle size={15} />
              <div>
                Everything in the bin is destroyed, including anything binned outside GCloud.
                Files deleted here today would otherwise have stayed recoverable for 30 days.
              </div>
            </div>
            <div className="field">
              <label className="label">Type <span className="keytext">EMPTY TRASH</span> to confirm</label>
              <input className="input mono" value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus />
            </div>
            {needsPassword && (
              <div className="field">
                <label className="label">Your password</label>
                <PasswordInput
                  value={password}
                  onChange={(v) => { setPassword(v); setWrong(null); }}
                  autoComplete="current-password"
                  invalid={Boolean(wrong)}
                />
                {wrong && <div className="t-meta" style={{ marginTop: 6, color: 'var(--danger, #c0392b)' }}>{wrong}</div>}
              </div>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
