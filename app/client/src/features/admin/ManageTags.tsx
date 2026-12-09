import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Tags, Search, Pencil, Trash2, ExternalLink, Loader2, AlertTriangle, Merge, FileSpreadsheet,
  FolderPlus, X,
} from 'lucide-react';
import { Select } from '../../components/Select';
import { createTagSection, useTagSections } from '../../lib/vocabulary';
import { TagExportDialog } from '../tagging/TagExportDialog';
import {
  TAG_STATUSES, statusFilter, tagTotals, useManagedTags,
  type ManagedTag, type TagStatus,
} from '../tagging/TagListExport';
import { ApiError, api } from '../../lib/api';
import { ConfirmDialog, EmptyState, Modal, Skeleton, useToast } from '../../components/ui';
import { AssetList } from '../assets/AssetCard';
import { AssetDrawer } from '../assets/AssetDrawer';
import { pluralise } from '../../lib/format';
import type { Asset } from '../../lib/types';
import { InfoTip } from '../../components/InfoTip';
import { TagOrderToggle, orderTags, useTagOrder } from '../tagging/tagOrder';
import { SectionClashNote, sectionClash, type SectionClash } from '../tagging/SectionClash';

/** Above this many tags a section gets a search box of its own. */
const SECTION_SEARCH_AT = 14;

/** How many files the inline preview pulls before it points at the search page. */
const PREVIEW = 24;

/** A count that reads as a count — round, monospaced, and zero is not hidden. */
function Count({ n }: { n: number }) {
  return (
    <span
      aria-label={`${n} ${n === 1 ? 'file' : 'files'}`}
      style={{
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        minWidth: 22, height: 22, padding: '0 6px', borderRadius: 999,
        fontFamily: 'var(--mono)', fontSize: 13, fontWeight: 600, lineHeight: 1,
        background: n > 0 ? 'var(--indigo)' : 'var(--surface-2)',
        color: n > 0 ? 'var(--on-accent)' : 'var(--ink-3)',
        border: n > 0 ? 'none' : '1px solid var(--line-2)',
        flex: 'none',
      }}
    >
      {n}
    </span>
  );
}

function RenameDialog({
  tag, onClose,
}: { tag: ManagedTag; onClose: () => void }) {
  const [name, setName] = useState(tag.name);
  const [merge, setMerge] = useState<{ into: string; files: number } | null>(null);
  const qc = useQueryClient();
  const toast = useToast();

  const save = useMutation({
    mutationFn: (confirmMerge: boolean) =>
      api<{ name: string; previousName: string; files: number; folders: number; merged: boolean }>(
        `/tags/manage/${encodeURIComponent(tag.key)}`,
        { method: 'PATCH', body: { name: name.trim(), merge: confirmMerge } },
      ),
    onSuccess: (r) => {
      qc.invalidateQueries();
      toast({
        kind: 'ok',
        title: r.merged ? 'Tags merged' : 'Tag renamed',
        body: `${r.previousName} → ${r.name}, across ${pluralise(r.files, 'file')}${
          r.folders ? ` and ${pluralise(r.folders, 'folder')}` : ''}.`,
      });
      onClose();
    },
    onError: (e: Error) => {
      // 409 is not a failure here, it is a question: the name is taken, and
      // going ahead means merging. Ask it rather than reporting an error.
      const offer = e instanceof ApiError
        ? (e.details.merge as { into: string; files: number } | undefined)
        : undefined;
      if (offer) { setMerge(offer); return; }
      toast({ kind: 'danger', title: 'Could not rename', body: e.message });
    },
  });

  const changed = name.trim() && name.trim() !== tag.name;

  return (
    <Modal
      title="Rename tag"
      subtitle={tag.name}
      onClose={onClose}
      width="narrow"
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button
            className={`btn ${merge ? 'btn-danger-solid' : 'btn-primary'}`}
            disabled={!changed || save.isPending}
            onClick={() => save.mutate(Boolean(merge))}
          >
            {save.isPending ? <Loader2 size={14} className="spin" /> : null}
            {merge ? `Merge into “${merge.into}”` : 'Rename everywhere'}
          </button>
        </>
      }
    >
      <div className="stack-3">
        <div className="field">
          <label className="label" htmlFor="tag-rename">New name</label>
          <input
            id="tag-rename"
            className="input"
            value={name}
            autoFocus
            onChange={(e) => { setName(e.target.value); setMerge(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && changed) save.mutate(Boolean(merge)); }}
          />
        </div>

        <div className="hint">
          Updates {pluralise(tag.fileCount, 'file')}
          {tag.folderCount > 0 && <> and {pluralise(tag.folderCount, 'folder')}</>} in one go.
        </div>

        {tag.variants.length > 1 && (
          <div className="note">
            <Merge size={15} />
            <div>
              <b>{tag.variants.length} spellings of this tag are in use:</b>{' '}
              {tag.variants.map((v) => `“${v}”`).join(', ')}.{' '}
              <InfoTip label="What renaming does" className="sm" size={12}>
                <p>Renaming settles all of them on the one name, which is usually the reason to do it.</p>
              </InfoTip>
            </div>
          </div>
        )}

        {merge && (
          <div className="note danger">
            <AlertTriangle size={15} />
            <div>
              <b>“{merge.into}” already exists</b>, on {pluralise(merge.files, 'file')}. Going
              ahead merges the two into one tag, and they cannot be told apart again.
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

/** The files carrying one tag, pulled through the ordinary search API. */
function TagFiles({ tag, onOpen }: { tag: ManagedTag; onOpen: (id: string) => void }) {
  const { data, isPending } = useQuery({
    queryKey: ['tag-files', tag.name, PREVIEW],
    queryFn: () => api<{ data: Asset[]; total: number }>(
      `/search?tags=${encodeURIComponent(tag.name)}&limit=${PREVIEW}&sort=updated`,
    ),
  });

  if (isPending) return <div className="stack-2" style={{ marginTop: 12 }}><Skeleton h={54} /><Skeleton h={54} /></div>;
  if (!data?.data.length) {
    return (
      <div className="hint" style={{ marginTop: 12 }}>Nothing carries this tag.</div>
    );
  }

  return (
    <div style={{ marginTop: 12 }}>
      <AssetList assets={data.data} onOpen={(a) => onOpen(a.assetId)} dense />
      {data.total > data.data.length && (
        <Link
          className="btn btn-ghost btn-sm"
          style={{ marginTop: 10 }}
          to={`/?tags=${encodeURIComponent(tag.name)}`}
        >
          <ExternalLink size={13} /> See all {data.total} in search
        </Link>
      )}
    </div>
  );
}

function TagRow({
  tag, open, onToggle, onRename, onDelete, onOpenAsset, sectionOptions, onMove, moving,
}: {
  tag: ManagedTag;
  open: boolean;
  onToggle: () => void;
  onRename: () => void;
  onDelete: () => void;
  onOpenAsset: (id: string) => void;
  sectionOptions: { value: string; label: string }[];
  onMove: (group: string) => void;
  moving: boolean;
}) {
  return (
    <div
      className="panel"
      style={{ boxShadow: 'none', borderColor: open ? 'var(--indigo)' : 'var(--line)' }}
    >
      <div className="panel-body" style={{ padding: '11px 13px' }}>
        <div className="spread" style={{ gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="row-tight grow"
            onClick={onToggle}
            aria-expanded={open}
            style={{
              background: 'none', border: 0, padding: 0, cursor: 'pointer',
              textAlign: 'left', minWidth: 190, color: 'inherit', gap: 9,
            }}
          >
            <Count n={tag.fileCount} />
            <span style={{ fontWeight: 600, wordBreak: 'break-word' }}>{tag.name}</span>
            {tag.variants.length > 1 && (
              <span className="t-small" style={{ color: 'var(--warn-ink)' }}>
                · {tag.variants.length} spellings
              </span>
            )}
            {tag.folderCount > 0 && (
              <span className="t-small">· {pluralise(tag.folderCount, 'folder')}</span>
            )}
          </button>

          <div className="row-tight" style={{ flexWrap: 'wrap' }}>
            <Select
              className="tag-move"
              value={tag.group}
              onChange={(group) => { if (group !== tag.group) onMove(group); }}
              options={sectionOptions}
              ariaLabel={`Section for ${tag.name}`}
              disabled={moving}
              searchable={sectionOptions.length > 8}
              searchPlaceholder="Find a section"
            />
            <button className="btn btn-ghost btn-sm" onClick={onRename}>
              <Pencil size={13} /> Rename
            </button>
            <button className="btn btn-ghost btn-sm" onClick={onDelete}>
              <Trash2 size={13} /> Delete
            </button>
          </div>
        </div>

        {open && <TagFiles tag={tag} onOpen={onOpenAsset} />}
      </div>
    </div>
  );
}

export function ManageTags() {
  const [term, setTerm] = useState('');
  const [sectionTerms, setSectionTerms] = useState<Record<string, string>>({});
  const [order, setOrder] = useTagOrder();
  const [status, setStatus] = useState<TagStatus>('used');
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<ManagedTag | null>(null);
  const [deleting, setDeleting] = useState<ManagedTag | null>(null);
  const [openAsset, setOpenAsset] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [addingSection, setAddingSection] = useState(false);
  const [sectionName, setSectionName] = useState('');
  const [sectionError, setSectionError] = useState('');
  const [clash, setClash] = useState<SectionClash | null>(null);
  const [droppingSection, setDroppingSection] = useState<string | null>(null);
  const qc = useQueryClient();
  const toast = useToast();

  const { data, isPending } = useManagedTags();
  const { data: pickerSections } = useTagSections();

  // Every section a tag can be filed under, Custom included — the picker's
  // list, plus any the manage list knows of that it does not.
  const sectionOptions = useMemo(() => {
    const names: string[] = [];
    const add = (n: string) => { if (n && !names.includes(n)) names.push(n); };
    for (const s of pickerSections ?? []) add(s.group);
    for (const s of data?.sections ?? []) if (s.group !== 'Custom') add(s.group);
    add('Custom');
    return names.map((n) => ({ value: n, label: n }));
  }, [pickerSections, data]);

  const refreshSections = () => {
    qc.invalidateQueries({ queryKey: ['tags-manage'] });
    qc.invalidateQueries({ queryKey: ['tag-sections'] });
    qc.invalidateQueries({ queryKey: ['tag-categories'] });
    qc.invalidateQueries({ queryKey: ['search'] });
  };

  const move = useMutation({
    mutationFn: ({ tag, group }: { tag: ManagedTag; group: string }) =>
      api<{ name: string; from: string; to: string; moved: boolean }>(
        `/tags/manage/${encodeURIComponent(tag.key)}/section`, { method: 'PATCH', body: { group } },
      ),
    onSuccess: (r) => {
      refreshSections();
      if (r.moved) {
        toast({ kind: 'ok', title: 'Tag moved', body: `${r.name} is now under ${r.to}, for everybody. No file changed.` });
      }
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not move the tag', body: e.message }),
  });

  const closeAddSection = () => {
    setAddingSection(false);
    setSectionName('');
    setSectionError('');
    setClash(null);
  };

  const addSection = useMutation({
    mutationFn: async ({ force = false }: { force?: boolean } = {}) => {
      const typed = sectionName.trim();
      const r = await createTagSection(typed, { force });
      if (r.ok) return { section: r.section, clash: null };
      // The same name, or a near one: asked about below, not an error.
      const found = sectionClash(typed, r);
      if (!found) throw new Error(r.message);
      return { section: null, clash: found };
    },
    onSuccess: ({ section, clash: found }) => {
      if (found) { setClash(found); return; }
      refreshSections();
      closeAddSection();
      setStatus('all');
      toast({ kind: 'ok', title: 'Section ready', body: `${section} is in every tag picker now. Move tags into it here, or file new ones into it.` });
    },
    onError: (e: Error) => setSectionError(e.message),
  });

  // Somebody meant a section there already is: nothing to make.
  const takeSection = (existing: string) => {
    closeAddSection();
    setStatus('all');
    toast({ kind: 'ok', title: `Using “${existing}”`, body: `No new section made. Move tags into ${existing} with the section menu beside each tag.` });
  };

  const dropSection = useMutation({
    mutationFn: (name: string) =>
      api<{ section: string; moved: number }>(`/tags/sections/${encodeURIComponent(name)}`, { method: 'DELETE' }),
    onSuccess: (r) => {
      refreshSections();
      toast({
        kind: 'ok',
        title: 'Section deleted',
        body: r.moved
          ? `${pluralise(r.moved, 'tag')} went back to their own section or Custom. No tag was deleted.`
          : 'It held no tags.',
      });
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not delete the section', body: e.message }),
  });

  const remove = useMutation({
    mutationFn: (tag: ManagedTag) =>
      api<{ name: string; files: number; folders: number }>(
        `/tags/manage/${encodeURIComponent(tag.key)}`, { method: 'DELETE' },
      ),
    onSuccess: (r) => {
      qc.invalidateQueries();
      toast({
        kind: 'ok',
        title: 'Tag deleted',
        body: r.files || r.folders
          ? `Removed from ${pluralise(r.files, 'file')}${r.folders ? ` and ${pluralise(r.folders, 'folder')}` : ''}. No file was deleted.`
          : 'It was not on anything.',
      });
    },
    onError: (e: Error) => toast({ kind: 'danger', title: 'Could not delete', body: e.message }),
  });

  const sections = useMemo(() => {
    const q = term.trim().toLowerCase();
    return (data?.sections ?? [])
      .map((s) => {
        const own = (sectionTerms[s.group] ?? '').trim().toLowerCase();
        return {
          ...s,
          all: tagTotals([s]),
          own,
          tags: orderTags(
            s.tags.filter((t) => {
              const name = t.name.toLowerCase();
              return statusFilter(status)(t) && (!q || name.includes(q)) && (!own || name.includes(own));
            }),
            order,
            (t) => t.name,
          ),
        };
      })
      // An added section shows while empty, so tags can be moved into it; so
      // does one whose own search found nothing, so that search can be undone.
      .filter((s) => s.tags.length > 0 || (s.added && !q) || s.own);
  }, [data, term, status, order, sectionTerms]);

  if (isPending) {
    return <div className="page stack-3"><Skeleton h={32} w="30%" /><Skeleton h={90} /><Skeleton h={260} /></div>;
  }

  const shown = sections.reduce((n, s) => n + s.tags.length, 0);
  // Counted here from the tags, the way the filter below counts them.
  const totals = tagTotals(data?.sections ?? []);
  const countOf = (value: TagStatus) => (value === 'all' ? totals.tags : value === 'used' ? totals.inUse : totals.unused);

  return (
    <div className="page stack-5">
      <div className="spread page-head" style={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: 14 }}>
        <div>
          <div className="title-row">
            <h1 className="t-h1">Manage tags</h1>
            <InfoTip label="About tags">
              <p><b>A tag is a label copied onto every file that carries it, not a folder.</b></p>
              <p>
                Renaming one here rewrites it on every file and folder at once, and deleting one takes it off
                them — no file is ever deleted, moved or re-uploaded.
              </p>
              <p>The number beside each tag is counted from the files themselves; click it to see them.</p>
              <p>In use means on at least one file or folder. The built-in lists — Song, Artist, Event and the rest — are listed even when nothing carries them yet.</p>
            </InfoTip>
          </div>
          <div className="hint tag-totals" style={{ marginTop: 4 }}>
            <b>{totals.tags.toLocaleString()}</b> tags · <b>{totals.inUse.toLocaleString()}</b> in use
            {' '}· <b>{totals.unused.toLocaleString()}</b> not in use
            {' '}<span className="t-small">— across {pluralise((data?.sections ?? []).length, 'section')}</span>
          </div>
        </div>
        <div className="row-tight" style={{ flexWrap: 'wrap' }}>
          <button className="btn btn-primary" onClick={() => setExporting(true)}>
            <FileSpreadsheet size={15} /> Download Excel
          </button>
          <button className="btn btn-secondary" onClick={() => { setAddingSection(true); setSectionError(''); setClash(null); }}>
            <FolderPlus size={15} /> New section
          </button>
          <div className="row-tight">
            <Search size={14} color="var(--ink-3)" />
            <input
              className="input"
              style={{ maxWidth: 220 }}
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder="Search all tags…"
              aria-label="Search all tags"
            />
          </div>
          <TagOrderToggle order={order} onChange={setOrder} />
          <div className="seg" role="radiogroup" aria-label="Which tags to show">
            {TAG_STATUSES.map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={status === value}
                className={status === value ? 'on' : ''}
                onClick={() => setStatus(value)}
              >
                {label} <span className="count">{countOf(value).toLocaleString()}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {addingSection && (
        <div className="panel" style={{ boxShadow: 'none' }}>
          <div className="panel-body stack-2" style={{ padding: '12px 14px' }}>
            <label className="label" htmlFor="new-tag-section">New tag section</label>
            <div className="section-new">
              <input
                id="new-tag-section"
                className="input"
                value={sectionName}
                maxLength={40}
                autoFocus
                placeholder="e.g. Location"
                onChange={(e) => { setSectionName(e.target.value); setSectionError(''); setClash(null); }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && sectionName.trim()) addSection.mutate({});
                  if (e.key === 'Escape') closeAddSection();
                }}
              />
              <button
                className="btn btn-primary btn-sm"
                disabled={!sectionName.trim() || addSection.isPending}
                onClick={() => addSection.mutate({})}
              >
                {addSection.isPending ? <Loader2 size={13} className="spin" /> : <FolderPlus size={13} />} Create section
              </button>
              <button className="btn btn-ghost btn-sm" onClick={closeAddSection} aria-label="Cancel new section">
                <X size={13} /> Cancel
              </button>
            </div>
            {clash && (
              <SectionClashNote
                clash={clash}
                onUse={takeSection}
                onCreateAnyway={() => addSection.mutate({ force: true })}
                busy={addSection.isPending}
              />
            )}
            {sectionError
              ? <div className="hint" style={{ color: 'var(--danger-ink)' }} role="alert">{sectionError}</div>
              : <div className="hint">Everybody sees it in the tag picker straight away. Move tags into it with the section menu beside each tag.</div>}
          </div>
        </div>
      )}

      {shown === 0 && !sections.some((s) => s.added || s.own) ? (
        <EmptyState
          icon={<Tags size={26} />}
          title={term.trim() ? `Nothing matches “${term.trim()}”`
            : status === 'unused' ? 'Every tag is in use' : 'No tags in use yet'}
          body={
            status === 'used' && totals.unused > 0
              ? `${totals.unused} tags exist but are not on any file or folder. Choose “Not in use” or “All” to see them.`
              : status === 'unused' ? 'Each tag is on at least one file or folder.'
                : 'Tags are added when a file from Google Drive is reviewed or edited.'
          }
        />
      ) : (
        sections.map((section) => (
          <section key={section.group}>
            <div className="spread" style={{ marginBottom: 11, gap: 10, flexWrap: 'wrap' }}>
              <h2 className="t-h2">{section.group}</h2>
              <div className="row-tight" style={{ flexWrap: 'wrap' }}>
                {section.all.tags > SECTION_SEARCH_AT && (
                  <span className="row-tight">
                    <Search size={13} color="var(--ink-3)" aria-hidden />
                    <input
                      className="input"
                      style={{ maxWidth: 190, padding: '6px 9px' }}
                      value={sectionTerms[section.group] ?? ''}
                      onChange={(e) => setSectionTerms((m) => ({ ...m, [section.group]: e.target.value }))}
                      placeholder={`Search ${section.group.toLowerCase()}…`}
                      aria-label={`Search ${section.group} tags`}
                    />
                  </span>
                )}
                <span className="t-small">
                  {status === 'all' && !term.trim() && !section.own
                    ? `${section.all.inUse} of ${pluralise(section.all.tags, 'tag')} in use`
                    : `${pluralise(section.tags.length, 'tag')} shown · ${section.all.inUse} of ${section.all.tags} in use`}
                </span>
                {section.added && (
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => setDroppingSection(section.group)}
                    aria-label={`Delete the section ${section.group}`}
                  >
                    <Trash2 size={13} /> Delete section
                  </button>
                )}
              </div>
            </div>
            {section.tags.length === 0 && (
              <div className="hint">
                {section.all.tags === 0
                  ? 'No tags yet. Use the section menu beside any tag to move it here, or file a new tag into it from the tag picker.'
                  : 'None of its tags match what is shown.'}
              </div>
            )}
            <div className="stack-2">
              {section.tags.map((tag) => (
                <TagRow
                  key={tag.key}
                  tag={tag}
                  open={openKey === tag.key}
                  onToggle={() => setOpenKey(openKey === tag.key ? null : tag.key)}
                  onRename={() => setRenaming(tag)}
                  onDelete={() => setDeleting(tag)}
                  onOpenAsset={setOpenAsset}
                  sectionOptions={sectionOptions}
                  onMove={(group) => move.mutate({ tag, group })}
                  moving={move.isPending && move.variables?.tag.key === tag.key}
                />
              ))}
            </div>
          </section>
        ))
      )}

      {renaming && <RenameDialog tag={renaming} onClose={() => setRenaming(null)} />}
      {exporting && <TagExportDialog offerTagList onClose={() => setExporting(false)} />}

      {deleting && (
        <ConfirmDialog
          title="Delete this tag?"
          danger
          confirmLabel={`Remove from ${pluralise(deleting.fileCount, 'file')}`}
          requireTyped={deleting.fileCount >= 25 ? deleting.name : undefined}
          body={
            <>
              <b>“{deleting.name}”</b> comes off {pluralise(deleting.fileCount, 'file')}
              {deleting.folderCount > 0 && <> and {pluralise(deleting.folderCount, 'folder')}</>}.
              The files stay exactly where they are — this removes the label, nothing else.
              {' '}Anyone searching for this tag afterwards will find nothing, and putting it
              back means tagging each file again.
              {deleting.fileCount >= 25 && (
                <> Type the tag name below to confirm.</>
              )}
            </>
          }
          onConfirm={() => remove.mutate(deleting)}
          onClose={() => setDeleting(null)}
        />
      )}

      {droppingSection && (
        <ConfirmDialog
          title="Delete this section?"
          danger
          confirmLabel="Delete section"
          body={
            <>
              <b>“{droppingSection}”</b> goes from every tag picker. Its tags are kept: each goes back
              to the section it came from, or to Custom. No file changes.
            </>
          }
          onConfirm={() => dropSection.mutate(droppingSection)}
          onClose={() => setDroppingSection(null)}
        />
      )}

      {openAsset && <AssetDrawer assetId={openAsset} onClose={() => setOpenAsset(null)} />}
    </div>
  );
}
