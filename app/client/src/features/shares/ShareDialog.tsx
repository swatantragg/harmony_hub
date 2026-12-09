import { useEffect, useState, type MutableRefObject } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Check, Link2, ShieldCheck, Globe, PenLine, UserCheck, X, Eye, Infinity as InfinityIcon, ArrowLeft, Layers, Loader2, Save,
} from 'lucide-react';
import { Modal, CopyButton, useToast } from '../../components/ui';
import { FilePreview } from '../preview/FilePreview';
import { api } from '../../lib/api';
import { bytes, countdown, pluralise } from '../../lib/format';
import type { Asset, Folder, Share, ShareAudience } from '../../lib/types';
import { InfoTip } from '../../components/InfoTip';

const DURATIONS = [
  ['1h', '1 hour'], ['24h', '24 hours'], ['7d', '7 days'], ['30d', '30 days'],
  ['never', 'Never expires'],
] as const;

const AUDIENCES: { value: ShareAudience; label: string; icon: typeof Globe; blurb: string }[] = [
  {
    value: 'PUBLIC',
    label: 'Open to all',
    icon: Globe,
    blurb: 'No account, no sign-in.',
  },
  {
    value: 'EDITOR',
    label: 'Editor',
    icon: PenLine,
    blurb: 'Signs in first, then gets edit rights — not just a download.',
  },
  {
    value: 'RESTRICTED',
    label: 'Specific allocation',
    icon: UserCheck,
    blurb: 'Only the people named below, after signing in.',
  },
];

/** Folders and files picked from a search, to go out on one link. */
export interface BundleDraft {
  /** What the link is called on Share links and on the page it opens. */
  name: string;
  /** The search they were picked from. */
  query: string;
  /** Each picked folder, with the files of it that are going. */
  folders: { folderId: string; assetIds: string[] }[];
  /** Files picked on their own. */
  assetIds: string[];
  fileCount: number;
  folderCount?: number;
  totalBytes: number;
}

/** What the link options say, kept while the files are being changed. */
export interface ShareForm {
  name: string;
  audience: ShareAudience;
  emails: string[];
  expiresIn: string;
  canDownload: boolean;
  capped: boolean;
  maxDownloads: number;
  note: string;
}

/** The options as a link already has them, for changing it. */
function formOf(share: Share): ShareForm {
  const active = (share.recipients ?? []).filter((r) => !r.revokedAt).map((r) => r.email);
  return {
    name: share.targetName ?? share.assetName ?? '',
    audience: share.audience ?? 'PUBLIC',
    emails: share.audience === 'RESTRICTED' ? (active.length ? active : share.allowedEmails ?? []) : [],
    expiresIn: 'keep',
    canDownload: share.canDownload,
    capped: share.maxDownloads != null,
    maxDownloads: share.maxDownloads ?? 10,
    note: share.note ?? '',
  };
}

type Target =
  | { kind: 'asset'; asset: Asset }
  | { kind: 'folder'; folder: Folder }
  | { kind: 'bundle'; bundle: BundleDraft };

export function ShareDialog({
  asset, folder, bundle, onClose, onBack, editing, filesChanged = false, filesReady = true, onEditFiles, remember,
}: {
  asset?: Asset;
  folder?: Folder;
  bundle?: BundleDraft;
  onClose: () => void;
  /** A selection's way back to the picker, with everything still picked. */
  onBack?: () => void;
  /** A link that has gone out, to change: its files, who it is for, the rest. */
  editing?: Share;
  /** Whether the files picked differ from the ones on the link now. */
  filesChanged?: boolean;
  /** False while the link's files are still being read. */
  filesReady?: boolean;
  /** Opens the picker on the link's files. */
  onEditFiles?: () => void;
  /** Where the options are kept while the picker is open, so none are lost. */
  remember?: MutableRefObject<ShareForm | null>;
}) {
  const target: Target | null = asset ? { kind: 'asset', asset }
    : folder ? { kind: 'folder', folder }
      : bundle ? { kind: 'bundle', bundle } : null;
  const [initial] = useState<ShareForm>(() => remember?.current ?? (editing ? formOf(editing) : {
    name: bundle?.name ?? '', audience: 'PUBLIC', emails: [], expiresIn: '7d',
    canDownload: true, capped: true, maxDownloads: 10, note: '',
  }));
  const [bundleName, setBundleName] = useState(initial.name);

  const [audience, setAudience] = useState<ShareAudience>(initial.audience);
  const [emails, setEmails] = useState<string[]>(initial.emails);
  const [emailDraft, setEmailDraft] = useState('');
  const [expiresIn, setExpiresIn] = useState<string>(initial.expiresIn);
  const [canDownload, setCanDownload] = useState(initial.canDownload);
  const [capped, setCapped] = useState(initial.capped);
  const [maxDownloads, setMax] = useState(initial.maxDownloads);
  const [note, setNote] = useState(initial.note);
  const [created, setCreated] = useState<Share | null>(null);
  useEffect(() => {
    if (remember) remember.current = { name: bundleName, audience, emails, expiresIn, canDownload, capped, maxDownloads, note };
  });
  /** A selection now, or about to be one: it has a name of its own. */
  const namedLink = target?.kind === 'bundle' && (!editing || editing.target === 'BUNDLE' || filesChanged);
  const [previewing, setPreviewing] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const qc = useQueryClient();
  const toast = useToast();

  const create = useMutation({
    mutationFn: () =>
      api<Share>('/shares', {
        method: 'POST',
        body: {
          ...(target?.kind === 'bundle'
            ? {
              target: 'BUNDLE',
              name: bundleName.trim() || target.bundle.name,
              query: target.bundle.query,
              folders: target.bundle.folders,
              assetIds: target.bundle.assetIds,
            }
            : {
              target: target?.kind === 'folder' ? 'FOLDER' : 'ASSET',
              targetId: target?.kind === 'folder' ? target.folder._id : target?.kind === 'asset' ? target.asset.assetId : undefined,
            }),
          audience,
          allowedEmails: audience === 'RESTRICTED' ? emails : [],
          expiresIn,
          canDownload,
          maxDownloads: capped ? maxDownloads : null,
          note,
        },
      }),
    onSuccess: (s) => {
      setCreated(s);
      qc.invalidateQueries();
      toast({
        kind: 'ok',
        title: 'Link created',
        body: s.audience === 'PUBLIC'
          ? 'Anyone with the link can open it — no account needed.'
          : 'The recipient must sign in before the link resolves.',
      });
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not create the link', body: e.message }),
  });

  const save = useMutation({
    mutationFn: () => api<Share>(`/shares/${editing?._id}`, {
      method: 'PATCH',
      body: {
        audience,
        allowedEmails: audience === 'RESTRICTED' ? emails : [],
        ...(expiresIn !== 'keep' ? { expiresIn } : {}),
        canDownload,
        maxDownloads: capped ? maxDownloads : null,
        note,
        ...(namedLink && bundleName.trim() ? { name: bundleName.trim() } : {}),
        ...(filesChanged && target?.kind === 'bundle'
          ? { files: { folders: target.bundle.folders, assetIds: target.bundle.assetIds }, query: target.bundle.query }
          : {}),
      },
    }),
    onSuccess: (s) => {
      setCreated(s);
      qc.invalidateQueries();
      toast({ kind: 'ok', title: 'Link updated', body: 'Same address as before — the change applies to everyone who has it, straight away.' });
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'The link was not changed', body: e.message }),
  });

  const openPreview = async () => {
    setPreviewing(true);
    if (previewUrl || target?.kind !== 'asset') return;
    try {
      const r = await api<{ url: string }>(`/assets/${target.asset.assetId}/preview`, { method: 'POST' });
      setPreviewUrl(r.url);
    } catch {
    }
  };

  const addEmail = () => {
    const value = emailDraft.trim().toLowerCase();
    if (!value) return;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) {
      toast({ kind: 'warn', title: 'That does not look like an email address', body: value });
      return;
    }
    if (!emails.includes(value)) setEmails([...emails, value]);
    setEmailDraft('');
  };

  if (!target) return null;
  const name = target.kind === 'folder' ? target.folder.name
    : target.kind === 'bundle' ? target.bundle.name : target.asset.displayName;
  const folderFiles = target.kind === 'folder'
    ? target.folder.totalAssetCount ?? target.folder.assetCount
    : target.kind === 'bundle' ? target.bundle.fileCount : 0;
  const folderBytes = target.kind === 'folder'
    ? target.folder.totalBytesDeep ?? target.folder.totalBytes
    : target.kind === 'bundle' ? target.bundle.totalBytes : 0;
  const nested = target.kind === 'folder' ? folderFiles - target.folder.assetCount : 0;
  const bundleFolders = target.kind === 'bundle' ? target.bundle.folders.length : 0;
  const subtitle = target.kind === 'folder'
    ? `${folderFiles} files · ${bytes(folderBytes)}`
    : target.kind === 'bundle'
      ? `${pluralise(folderFiles, 'file')}${bundleFolders ? ` from ${pluralise(bundleFolders, 'folder')} and the search` : ''} · ${bytes(folderBytes)}`
      : name;

  if (previewing && target.kind === 'asset') {
    return (
      <Modal
        title="Check before you send"
        subtitle={name}
        width="wide"
        onClose={() => setPreviewing(false)}
        footer={<button className="btn btn-primary" onClick={() => setPreviewing(false)}>Back to the link options</button>}
      >
        <FilePreview
          url={previewUrl}
          file={{
            displayName: target.asset.displayName,
            mimeType: target.asset.mimeType,
            sizeBytes: target.asset.drive.sizeBytes,
            durationSec: target.asset.durationSec,
            dimensions: target.asset.dimensions,
            seed: target.asset.assetId,
          }}
          height={380}
        />
      </Modal>
    );
  }

  if (created) {
    return (
      <Modal
        title={editing ? 'Link updated' : 'Link ready'}
        info={(
          <>
            <p>Send this to your recipient. You can revoke it at any moment from Share links.</p>
            <p>It is a GCloud address, not a storage address. Every open is recorded with time and IP address, and the link checks that the file is still really in storage before handing anything over.</p>
          </>
        )}
        onClose={onClose}
        footer={<button className="btn btn-primary" onClick={onClose}>Done</button>}
      >
        <div className="stack-3">
          <div className="note ok">
            <Check size={15} />
            <div>
              <b>{created.audienceLabel}</b> · {created.neverExpires || !created.expiresAt
                ? 'never expires — revoke it when you are done'
                : `expires ${new Date(created.expiresAt).toLocaleString()}`}
              {created.maxDownloads ? ` · capped at ${created.maxDownloads} downloads` : ' · unlimited downloads'}
              {created.canDownload ? '' : ' · preview only'}
              {created.target === 'FOLDER' || created.target === 'BUNDLE' ? ` · ${pluralise(created.fileCount, 'file')}` : ''}
            </div>
          </div>
          {created.audience !== 'RESTRICTED' && (
            <div className="field">
              <label className="label">Share link</label>
              <div className="row-tight">
                <input className="input mono" readOnly value={created.url} onFocus={(e) => e.target.select()} />
                <CopyButton value={created.url} label="Copy" />
              </div>
            </div>
          )}
          {created.audience === 'RESTRICTED' && (
            <div className="stack-2">
              <div className="note neutral">
                <UserCheck size={15} />
                <div>
                  Each person has a link of their own.{' '}
                  <InfoTip label="More about this" className="sm" size={12}>
                    <p>Send each one only to the address beside it — opening someone else’s is refused. Any one of them can be withdrawn later without affecting the rest.</p>
                  </InfoTip>
                </div>
              </div>
              {(created.recipients ?? []).filter((r) => !r.revokedAt).map((r) => (
                <div className="field" key={r._id}>
                  <label className="label">{r.email}</label>
                  <div className="row-tight">
                    <input className="input mono" readOnly value={r.url} onFocus={(e) => e.target.select()} />
                    <CopyButton value={r.url} label="Copy" />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title={editing ? 'Edit the link'
        : target.kind === 'folder' ? 'Share this folder outside GCloud'
          : target.kind === 'bundle' ? 'Share these files outside GCloud' : 'Share outside GCloud'}
      subtitle={editing ? `${editing.targetName ?? editing.assetName} · same address, changed in place` : subtitle}
      onClose={onClose}
      footer={editing ? (
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button
            className="btn btn-primary"
            disabled={save.isPending || !filesReady || (audience === 'RESTRICTED' && emails.length === 0)
              || (target.kind === 'bundle' && filesChanged && target.bundle.fileCount === 0)}
            onClick={() => save.mutate()}
          >
            {save.isPending ? <Loader2 size={14} className="spin" /> : <Save size={14} />} Save changes
          </button>
        </>
      ) : (
        <>
          {onBack
            ? <button className="btn btn-ghost" onClick={onBack}><ArrowLeft size={14} /> Back to the picking</button>
            : <button className="btn btn-ghost" onClick={onClose}>Cancel</button>}
          {target.kind === 'asset' && (
            <button className="btn btn-secondary" onClick={openPreview}><Eye size={14} /> Preview first</button>
          )}
          <button
            className="btn btn-primary"
            disabled={create.isPending || (audience === 'RESTRICTED' && emails.length === 0)
              || (target.kind === 'bundle' && target.bundle.fileCount === 0)}
            onClick={() => create.mutate()}
          >
            <Link2 size={14} /> Create link
          </button>
        </>
      )}
    >
      <div className="stack-4">
        {namedLink && (
          <div className="field">
            <label className="label" htmlFor="bundle-name">Name of the link</label>
            <input
              id="bundle-name"
              className="input"
              value={bundleName}
              maxLength={120}
              onChange={(e) => setBundleName(e.target.value)}
              placeholder={target.kind === 'bundle' ? target.bundle.name : ''}
            />
            <div className="hint">The heading on the page it opens, and its name on Share links.</div>
          </div>
        )}
        {editing && (
          <div className="field">
            <label className="label">Files on the link</label>
            <div className="edit-files">
              <span className="search-section-icon pick-icon" data-family="Other" aria-hidden><Layers size={14} /></span>
              <span className="grow">
                {!filesReady || target.kind !== 'bundle' ? (
                  <span className="t-small"><Loader2 size={12} className="spin" style={{ verticalAlign: -1 }} /> Reading the files on it…</span>
                ) : (
                  <>
                    <b>{pluralise(target.bundle.fileCount, 'file')}</b>
                    {target.bundle.folders.length > 0 && <> · {pluralise(target.bundle.folders.length, 'folder')}</>}
                    {' · '}{bytes(target.bundle.totalBytes)}
                    {filesChanged && <span className="tag new-tag" style={{ marginLeft: 8 }}>changed</span>}
                  </>
                )}
              </span>
              <button type="button" className="btn btn-secondary btn-sm" disabled={!filesReady} onClick={onEditFiles}>
                <PenLine size={13} /> Change the files
              </button>
            </div>
            <div className="hint">
              {editing.target === 'FOLDER'
                ? 'Right now it shows whatever is in the folder. Changing the files fixes it to the ones picked.'
                : 'Take files off, put them back, or search for more to add.'}
            </div>
          </div>
        )}

        <div className="field">
          <label className="label">Manage access</label>
          <div className="hint" style={{ marginTop: -2, marginBottom: 8 }}>Who can open this link.</div>
          <div className="stack-2">
            {AUDIENCES.map(({ value, label, icon: Icon, blurb }) => (
              <button
                key={value}
                className={`choice ${audience === value ? 'on' : ''}`}
                onClick={() => setAudience(value)}
                type="button"
              >
                <span className="choice-mark"><Icon size={15} /></span>
                <span>
                  <span className="label">{label}</span>
                  <span className="hint">{blurb}</span>
                </span>
              </button>
            ))}
          </div>
        </div>

        {audience === 'RESTRICTED' && (
          <div className="field">
            <label className="label">Who exactly?</label>
            <div className="row-tight">
              <input
                className="input"
                value={emailDraft}
                onChange={(e) => setEmailDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addEmail(); } }}
                placeholder="name@label.com"
                aria-label="Recipient email"
              />
              <button className="btn btn-secondary" type="button" onClick={addEmail}>Add</button>
            </div>
            {emails.length > 0 && (
              <div className="wrap-gap" style={{ marginTop: 8 }}>
                {emails.map((e) => (
                  <span key={e} className="tag">
                    {e}
                    <button
                      className="btn btn-ghost btn-icon"
                      style={{ width: 16, height: 16, marginLeft: 4 }}
                      onClick={() => setEmails(emails.filter((x) => x !== e))}
                      aria-label={`Remove ${e}`}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="hint">Each opens with their own account, so the log names them.</div>
          </div>
        )}

        {target.kind === 'bundle' && (
          <div className="note indigo">
            <ShieldCheck size={15} />
            <div>
              <b>{pluralise(folderFiles, 'file')} on one link, each preview-able and downloadable on its own.</b>{' '}
              <InfoTip label="More about this" className="sm" size={12}>
                <p>
                  What you picked is what is shared. A file added to one of these folders later is not on the link,
                  and a file you left out stays out. Nothing is zipped or copied.
                </p>
              </InfoTip>
            </div>
          </div>
        )}

        {target.kind === 'folder' && (
          <div className="note indigo">
            <ShieldCheck size={15} />
            <div>
              <b>{folderFiles} files, each preview-able and downloadable on its own.</b>{' '}
              <InfoTip label="More about this" className="sm" size={12}>
                <p>
                  {nested > 0 && (
                    <>
                      {nested} of them {nested === 1 ? 'sits' : 'sit'} in a folder inside this one — a link
                      covers the whole tree.{' '}
                    </>
                  )}
                  Nothing is zipped or copied — the link always shows what is in the folder right now.
                </p>
              </InfoTip>
            </div>
          </div>
        )}

        <div className="field">
          <div className="label-row">
            <label className="label">How long should it work?</label>
            <InfoTip label="About how long it works" className="sm" size={12}>
              <p>
                {expiresIn === 'never'
                  ? 'This one keeps working until you revoke it. Revoking is instant and applies everywhere, including to anyone who already has the page open.'
                  : expiresIn === 'keep' ? 'It keeps the expiry it has.'
                    : editing ? 'A new choice counts from now.' : 'The link stops working on its own.'}
              </p>
            </InfoTip>
          </div>
          <div className="wrap-gap">
            {editing && (
              <button type="button" className={`chip ${expiresIn === 'keep' ? 'on' : ''}`} onClick={() => setExpiresIn('keep')}>
                {editing.expired ? 'As it is — expired'
                  : editing.neverExpires || editing.remainingMs == null ? 'As it is — never expires'
                    : `As it is — ${countdown(editing.remainingMs)} left`}
              </button>
            )}
            {DURATIONS.map(([v, l]) => (
              <button
                key={v}
                type="button"
                className={`chip ${expiresIn === v ? 'on' : ''}`}
                onClick={() => setExpiresIn(v)}
              >
                {v === 'never' && <InfinityIcon size={12} style={{ verticalAlign: -1, marginRight: 4 }} />}
                {l}
              </button>
            ))}
          </div>
        </div>

        {expiresIn === 'never' && (
          <div className="note warn">
            <ShieldCheck size={15} />
            <div>
              <b>Nothing will lapse this link for you.</b>{' '}
              <InfoTip label="More about this" className="sm" size={12}>
                <p>It stays open until somebody revokes it from Share links. Every open is still logged, the download cap below still applies, and revoking cuts it off immediately.</p>
              </InfoTip>
            </div>
          </div>
        )}

        <label className="check">
          <input type="checkbox" checked={canDownload} onChange={(e) => setCanDownload(e.target.checked)} />
          <span>
            <span className="label">Allow downloading</span>
            <span className="hint">Off = preview only, no copy kept.</span>
          </span>
        </label>

        <label className="check">
          <input type="checkbox" checked={capped} onChange={(e) => setCapped(e.target.checked)} />
          <span>
            <span className="label">Limit the number of downloads</span>
            <span className="hint">
              {target.kind !== 'asset' ? 'Counts files, not clicks.' : 'Stops working once the cap is reached.'}
            </span>
          </span>
        </label>

        {capped && (
          <div className="field" style={{ maxWidth: 160 }}>
            <label className="label">Maximum downloads</label>
            <input
              className="input"
              type="number"
              min={1}
              max={999}
              value={maxDownloads}
              onChange={(e) => setMax(Number(e.target.value))}
            />
          </div>
        )}

        <div className="field">
          <label className="label">Note to yourself (optional)</label>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Sent to Spotify editorial" />
          <div className="hint">Only you see this.</div>
        </div>
      </div>
    </Modal>
  );
}
