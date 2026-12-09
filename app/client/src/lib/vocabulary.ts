import { useQuery } from '@tanstack/react-query';
import { ApiError, api, qs } from './api';
import type { AssetTypeDef, Family, FolderOption, TagSuggestion } from './types';

export function useAssetTypes() {
  return useQuery({
    queryKey: ['asset-types'],
    queryFn: () => api<{ data: AssetTypeDef[]; families: Family[]; builtinCount: number; customCount: number }>('/asset-types'),
    staleTime: 60_000,
  });
}

export function useFolderOptions() {
  return useQuery({
    queryKey: ['folder-options'],
    queryFn: () => api<FolderOption[]>('/folders/lookup/options'),
    staleTime: 30_000,
  });
}

export const fetchSimilarTags = (name: string) =>
  api<{ exact: TagSuggestion | null; suggestions: TagSuggestion[] }>(`/tags/similar${qs({ name })}`);

export const registerTag = (name: string, force = false, group = '') =>
  api<TagSuggestion>('/tags', { method: 'POST', body: { name, force, group } }).catch(() => null);

/** What happened when somebody asked for a new section. */
export type SectionOutcome =
  | { ok: true; section: string }
  /** The name is one there already is, however it is spelt: use that one. */
  | { ok: false; kind: 'exists'; section: string; message: string }
  /** The name comes close to sections there are: ask which was meant. */
  | { ok: false; kind: 'similar'; suggestions: string[]; message: string }
  | { ok: false; kind: 'error'; message: string };

/**
 * Adds a tag section for everybody. A name already in use, or one close to a
 * section there is ("Format" beside "Format / use"), comes back to be asked
 * about rather than quietly making a second heading for one thing. `force`
 * creates a near one anyway; an exact one never is.
 */
export async function createTagSection(name: string, { force = false } = {}): Promise<SectionOutcome> {
  try {
    const row = await api<{ group: string }>('/tags/sections', { method: 'POST', body: { name, ...(force ? { force: true } : {}) } });
    return { ok: true, section: row.group };
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Could not add the section.';
    const details = e instanceof ApiError ? e.details : {};
    if (typeof details.section === 'string') return { ok: false, kind: 'exists', section: details.section, message };
    const suggestions = Array.isArray(details.suggestions) ? details.suggestions.filter((x): x is string => typeof x === 'string') : [];
    if (suggestions.length) return { ok: false, kind: 'similar', suggestions, message };
    return { ok: false, kind: 'error', message };
  }
}

export interface TagSection {
  group: string;
  names: string[];
  searchable: boolean;
  /** False for Custom: where a tag with no section lands, not a section to file a new one into. */
  fileable?: boolean;
  /** Added by somebody here rather than built in. */
  added?: boolean;
}

/**
 * The sections behind the tag chips. Served rather than bundled: Song, Artist and
 * Event run to hundreds of names between them, they are filled from the content
 * sheets, and a name filed into one through the Custom tag box has to appear for
 * everybody without a redeploy.
 */
export function useTagSections() {
  return useQuery({
    queryKey: ['tag-sections'],
    queryFn: () => api<{ sections: TagSection[] }>('/tags'),
    staleTime: 300_000,
    select: (d) => d.sections ?? [],
  });
}


export const normaliseTag = (s: string) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '');

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
}

export interface TagMatch {
  name: string;
  usageCount: number | null;
  source: 'library' | 'session';
  applied: boolean;
  confidence: number;
}

export function isSameTag(a: string, b: string): boolean {
  return normaliseTag(a) === normaliseTag(b);
}

export function isNearTag(candidate: string, other: string): boolean {
  const x = normaliseTag(candidate);
  const y = normaliseTag(other);
  if (!x || !y || x === y) return false;
  if (y.includes(x) || x.includes(y)) return true;
  const longest = Math.max(x.length, y.length);
  return levenshtein(x, y) <= Math.max(1, Math.round(longest * 0.28));
}

export function nearTagConfidence(candidate: string, other: string): number {
  const x = normaliseTag(candidate);
  const y = normaliseTag(other);
  const longest = Math.max(x.length, y.length) || 1;
  return Math.max(0, 1 - levenshtein(x, y) / longest);
}

export const fetchSimilarTypes = (type: string) =>
  api<{ exact: AssetTypeDef | null; suggestions: AssetTypeDef[] }>(`/asset-types/similar${qs({ type })}`);

export function groupTypes(types: AssetTypeDef[]): [Family, AssetTypeDef[]][] {
  const families: Family[] = ['Audio', 'Video', 'Image', 'Document'];
  return families
    .map((f) => [f, types.filter((t) => t.family === f).sort((a, b) => Number(a.custom) - Number(b.custom))] as [Family, AssetTypeDef[]])
    .filter(([, list]) => list.length > 0);
}

export function useLanguages() {
  return useQuery({
    queryKey: ['vocabulary-languages'],
    queryFn: () => api<{ languages: string[]; moods: string[] }>('/tags'),
    staleTime: 300_000,
    select: (d) => d.languages ?? [],
  });
}
