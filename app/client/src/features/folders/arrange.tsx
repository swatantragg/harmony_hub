import { useState } from 'react';
import { ArrowUpDown } from 'lucide-react';
import { Select, pairs } from '../../components/Select';
import type { Asset, Folder } from '../../lib/types';

// ── Arranging what is inside a folder ───────────────────────────────────────
// The same choices Google Drive offers, for folders and for files, wherever a
// folder's contents are listed. The choice is remembered on this device, so a
// library arranged biggest-first stays that way from one folder to the next.

export const FOLDER_SORTS = [
  ['name', 'Name — A to Z'],
  ['nameDesc', 'Name — Z to A'],
  ['largest', 'Biggest first'],
  ['smallest', 'Smallest first'],
  ['files', 'Most files first'],
  ['filesAsc', 'Fewest files first'],
  ['newest', 'Recently updated'],
  ['oldest', 'Least recently updated'],
] as const;
export type FolderSort = typeof FOLDER_SORTS[number][0];

export const FILE_SORTS = [
  ['name', 'Name — A to Z'],
  ['nameDesc', 'Name — Z to A'],
  ['largest', 'Biggest first'],
  ['smallest', 'Smallest first'],
  ['newest', 'Newest first'],
  ['oldest', 'Oldest first'],
  ['type', 'By type'],
] as const;
export type FileSort = typeof FILE_SORTS[number][0];

// "Track 2" before "Track 10", and "abc" beside "ABC" — as Drive sorts names.
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const byName = (a: string, b: string) => collator.compare(a ?? '', b ?? '');
const time = (v: string | null | undefined) => (v ? Date.parse(v) || 0 : 0);

/** Everything a folder holds, its subfolders included: what "biggest" and "most files" mean. */
export const folderFiles = (f: Folder) => f.totalAssetCount ?? f.assetCount ?? 0;
export const folderBytes = (f: Folder) => f.totalBytesDeep ?? f.totalBytes ?? 0;

const FOLDER_ORDER: Record<FolderSort, (a: Folder, b: Folder) => number> = {
  name: (a, b) => byName(a.name, b.name),
  nameDesc: (a, b) => byName(b.name, a.name),
  largest: (a, b) => folderBytes(b) - folderBytes(a) || byName(a.name, b.name),
  smallest: (a, b) => folderBytes(a) - folderBytes(b) || byName(a.name, b.name),
  files: (a, b) => folderFiles(b) - folderFiles(a) || byName(a.name, b.name),
  filesAsc: (a, b) => folderFiles(a) - folderFiles(b) || byName(a.name, b.name),
  newest: (a, b) => time(b.updatedAt) - time(a.updatedAt) || byName(a.name, b.name),
  oldest: (a, b) => time(a.updatedAt) - time(b.updatedAt) || byName(a.name, b.name),
};

const FAMILY_RANK: Record<string, number> = { Audio: 0, Video: 1, Image: 2, Document: 3 };
const fileBytes = (a: Asset) => a.drive?.sizeBytes ?? 0;
// When the file last changed in Drive, falling back to when it reached the library.
const fileTime = (a: Asset) => time(a.drive?.modifiedAt) || time(a.drive?.createdAt) || time(a.createdAt);

const FILE_ORDER: Record<FileSort, (a: Asset, b: Asset) => number> = {
  name: (a, b) => byName(a.displayName, b.displayName),
  nameDesc: (a, b) => byName(b.displayName, a.displayName),
  largest: (a, b) => fileBytes(b) - fileBytes(a) || byName(a.displayName, b.displayName),
  smallest: (a, b) => fileBytes(a) - fileBytes(b) || byName(a.displayName, b.displayName),
  newest: (a, b) => fileTime(b) - fileTime(a) || byName(a.displayName, b.displayName),
  oldest: (a, b) => fileTime(a) - fileTime(b) || byName(a.displayName, b.displayName),
  type: (a, b) => (FAMILY_RANK[a.family] ?? 9) - (FAMILY_RANK[b.family] ?? 9)
    || byName(a.type, b.type) || byName(a.displayName, b.displayName),
};

export const arrangeFolders = (rows: Folder[], sort: FolderSort) => [...rows].sort(FOLDER_ORDER[sort] ?? FOLDER_ORDER.name);
export const arrangeFiles = (rows: Asset[], sort: FileSort) => [...rows].sort(FILE_ORDER[sort] ?? FILE_ORDER.name);

const KEY = { folders: 'gcloud.arrange.folders', files: 'gcloud.arrange.files' } as const;

function remembered<T extends string>(kind: keyof typeof KEY, allowed: readonly (readonly [T, string])[], fallback: T): T {
  try {
    const v = localStorage.getItem(KEY[kind]);
    return allowed.some(([k]) => k === v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

function useRemembered<T extends string>(kind: keyof typeof KEY, allowed: readonly (readonly [T, string])[], fallback: T) {
  const [value, setValue] = useState<T>(() => remembered(kind, allowed, fallback));
  const set = (next: T) => {
    setValue(next);
    try { localStorage.setItem(KEY[kind], next); } catch { /* private mode: this page only */ }
  };
  return [value, set] as const;
}

export const useFolderSort = () => useRemembered<FolderSort>('folders', FOLDER_SORTS, 'name');
export const useFileSort = () => useRemembered<FileSort>('files', FILE_SORTS, 'name');

/** The dropdown that arranges one list. */
export function ArrangeSelect<T extends string>({
  kind, value, onChange,
}: { kind: 'folders' | 'files'; value: T; onChange: (v: T) => void }) {
  return (
    <span className="arrange">
      <ArrowUpDown size={14} aria-hidden className="arrange-icon" />
      <Select
        className="arrange-select"
        style={{ width: 'auto' }}
        value={value}
        onChange={(v) => onChange(v as T)}
        options={pairs(kind === 'folders' ? FOLDER_SORTS : FILE_SORTS)}
        ariaLabel={kind === 'folders' ? 'Arrange folders' : 'Arrange files'}
        keepOrder
      />
    </span>
  );
}
