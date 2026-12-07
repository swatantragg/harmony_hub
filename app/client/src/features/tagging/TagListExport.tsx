import { useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '../../lib/api';
import { Select } from '../../components/Select';
import { InfoTip } from '../../components/InfoTip';

// ── The tag list download ───────────────────────────────────────────────────
// One row per tag — not per file — with its category, whether it is in use,
// and how many files and folders carry it. Offered beside the files sheet in
// the download dialog on Manage tags.

export interface ManagedTag {
  _id: string | null;
  key: string;
  name: string;
  group: string;
  controlled: boolean;
  /** Every spelling of this tag currently in circulation. More than one is a problem. */
  variants: string[];
  fileCount: number;
  folderCount: number;
}
export interface TagSectionRow {
  group: string;
  tags: ManagedTag[];
  /** Added by somebody here, so it can be deleted again. */
  added?: boolean;
}
export interface ManageResponse {
  sections: TagSectionRow[];
  totals: { tags: number; inUse?: number; unused: number };
}

/** On at least one file or folder. Matches `inUse` in server/src/services/tags.js. */
export const tagInUse = (t: ManagedTag) => t.fileCount > 0 || t.folderCount > 0;

export type TagStatus = 'used' | 'unused' | 'all';
export const TAG_STATUSES: [TagStatus, string][] = [['used', 'In use'], ['unused', 'Not in use'], ['all', 'All']];

export const statusFilter = (status: TagStatus) => (t: ManagedTag) =>
  status === 'all' || (status === 'used') === tagInUse(t);

/** Counted from the tags themselves, so a server without `inUse` still gets it right. */
export function tagTotals(sections: TagSectionRow[]) {
  const all = sections.flatMap((s) => s.tags);
  const inUse = all.filter(tagInUse).length;
  return { tags: all.length, inUse, unused: all.length - inUse };
}

export type TagListOrder = 'usage' | 'name' | 'group';
const ORDERS: [TagListOrder, string][] = [
  ['usage', 'Most used first'],
  ['name', 'Tag name — A to Z'],
  ['group', 'By category'],
];

/** The address of the tag list for these choices. Categories hold commas, so a bar between them. */
export function tagListPath({ status, groups, order }: { status: TagStatus; groups: string[]; order: TagListOrder }) {
  return `/tags/list.xlsx${qs({ status, order, groups: groups.length ? groups.join('|') : undefined })}`;
}

export const useManagedTags = (enabled = true) => useQuery({
  queryKey: ['tags-manage'],
  queryFn: () => api<ManageResponse>('/tags/manage'),
  enabled,
});

/**
 * The choices for the tag list — which tags, which categories, what order —
 * and how many rows they come to. The dialog owns the footer, so this hands
 * back the fields and what the download button needs rather than a dialog.
 */
export function useTagListExport(enabled: boolean): {
  fields: ReactNode;
  rows: number | null;
  path: string;
  describe: string;
} {
  const [status, setStatus] = useState<TagStatus>('all');
  const [groups, setGroups] = useState<string[]>([]);
  const [order, setOrder] = useState<TagListOrder>('usage');
  const { data } = useManagedTags(enabled);

  const sections = data?.sections ?? [];
  const inScope = useMemo(
    () => sections.filter((s) => groups.length === 0 || groups.includes(s.group)),
    [sections, groups],
  );
  const scoped = tagTotals(inScope);
  const rows = data ? (status === 'all' ? scoped.tags : status === 'used' ? scoped.inUse : scoped.unused) : null;

  const toggle = (group: string) =>
    setGroups((g) => (g.includes(group) ? g.filter((x) => x !== group) : [...g, group]));

  const which = status === 'all' ? 'Every tag' : status === 'used' ? 'Only tags in use' : 'Only tags not on anything';
  const describe = `${which}, ${groups.length ? `in ${groups.join(', ')}` : 'in every category'}.`;

  const fields = (
    <div className="stack-4">
      <div className="field">
        <div className="label-row">
          <span className="label" id="tag-list-status">Which tags</span>
          <InfoTip label="About in use" className="sm" size={12}>
            <p>In use means on at least one file or folder. The built-in lists — Song, Artist, Event and the rest — are listed even when nothing carries them, which is what Not in use finds.</p>
          </InfoTip>
        </div>
        <div className="seg" role="radiogroup" aria-labelledby="tag-list-status">
          {TAG_STATUSES.map(([value, label]) => {
            const n = value === 'all' ? scoped.tags : value === 'used' ? scoped.inUse : scoped.unused;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={status === value}
                className={status === value ? 'on' : ''}
                onClick={() => setStatus(value)}
              >
                {label} {data && <span className="count">{n.toLocaleString()}</span>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="field">
        <div className="label-row">
          <span className="label" id="tag-list-groups">Categories</span>
          <InfoTip label="About categories" className="sm" size={12}>
            <p>Pick one or more to download only their tags. Nothing picked is every category. Each count is how many of its tags are in use, of how many there are.</p>
          </InfoTip>
        </div>
        <div className="wrap-gap type-chips" role="group" aria-labelledby="tag-list-groups">
          <button type="button" className={`chip ${groups.length === 0 ? 'on' : ''}`} aria-pressed={groups.length === 0} onClick={() => setGroups([])}>
            Every category
          </button>
          {sections.map((s) => {
            const t = tagTotals([s]);
            return (
              <button
                key={s.group}
                type="button"
                className={`chip ${groups.includes(s.group) ? 'on' : ''}`}
                aria-pressed={groups.includes(s.group)}
                onClick={() => toggle(s.group)}
                title={`${t.inUse} of ${t.tags} ${s.group} tags in use`}
              >
                {s.group} <span className="count">{t.inUse}/{t.tags}</span>
              </button>
            );
          })}
        </div>
        <div className="hint">{describe}</div>
      </div>

      <div className="field">
        <label className="label" htmlFor="tag-list-order">Order</label>
        <Select
          id="tag-list-order"
          value={order}
          onChange={(v) => setOrder(v as TagListOrder)}
          options={ORDERS.map(([value, label]) => ({ value, label }))}
          ariaLabel="Order of the tags"
          keepOrder
        />
      </div>

      <div className="field">
        <span className="label">Columns</span>
        <div className="wrap-gap" aria-label="Columns in the tag list">
          {['Tag', 'Category', 'Status', 'Files', 'Folders', 'Built-in', 'Other spellings'].map((c) => (
            <span key={c} className="tag">{c}</span>
          ))}
        </div>
        <div className="hint">A second sheet counts each category: tags, in use, not in use.</div>
      </div>
    </div>
  );

  return { fields, rows, path: tagListPath({ status, groups, order }), describe };
}
