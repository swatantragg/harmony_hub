// What the server says about editors' timelines and the clips they use
// (server/src/services/usage.js, routes/timelines.js).

import { formatTime } from './timecode';

export type TimelineState =
  | 'PENDING' | 'NEEDS_LINK' | 'NEEDS_ATTENTION' | 'LINKED' | 'SUPERSEDED'
  | 'UNSUPPORTED' | 'UNREADABLE' | 'TOO_LARGE' | 'EMPTY';

export type Range = [number, number];

export interface LinkBrief {
  shareId: string;
  name: string;
  target: 'ASSET' | 'FOLDER' | 'BUNDLE';
  audience: string;
  recipients: string[];
  createdAt: string | null;
  createdByName: string | null;
  live: boolean;
  revoked: boolean;
  fileCount: number;
  /** In suggestions: how many of the timeline's files this link accounts for. */
  covers?: number;
  /** In suggestions: the timeline sits in a folder this link shares. */
  sameFolder?: boolean;
  /** In usage: downloads of this file through the link. */
  downloads?: number;
  addedAt?: string | null;
  removedAt?: string | null;
}

/** A folder a timeline's files are in. */
export interface FolderBrief {
  folderId: string;
  name: string;
  path: string;
  fileCount: number | null;
  /** Gone from the library since it was chosen; what it held is remembered. */
  missing: boolean;
  /** In suggestions: how many of the timeline's files are in it. */
  covers?: number;
}

/** The finished video that came back with a timeline. Final here is its own content stage. */
export interface FinishedVideo {
  assetId: string;
  name: string | null;
  stage: string | null;
  final: boolean;
  deleted: boolean;
}

/** Where a timeline's files came from: folders, links, or both. */
export interface SourceChoice { folderIds: string[]; shareIds: string[] }

export interface TimelineStats {
  total: number;
  matched: number;
  ambiguous: number;
  unmatched: number;
  external: number;
  ignored: number;
  candidates: number;
  matchRate: number;
  /** Matched or ambiguous: found in the links at all. What the wrong-link check reads. */
  foundRate: number;
}

export interface FileBrief {
  assetId: string;
  name: string;
  family: string | null;
  durationSec: number | null;
  folderId?: string | null;
  /** Where it lives, to tell two files of one name apart. */
  folderName?: string | null;
  /** The attached links that carried it. */
  linkNames?: string[];
}

export interface TimelineSummary {
  assetId: string;
  displayName: string;
  folderId: string | null;
  kind: string | null;
  kindLabel: string | null;
  sequenceName: string | null;
  state: TimelineState;
  stateLabel: string;
  problem: string | null;
  refCount: number;
  clipCount: number;
  shareIds: string[];
  links: LinkBrief[];
  folderIds?: string[];
  folders?: FolderBrief[];
  /** Attached to folders or links, so what it uses is counted. */
  hasSources?: boolean;
  stats: TimelineStats | null;
  deliverableId: string;
  supersededBy: string | null;
  outputAssetId: string | null;
  output?: FinishedVideo | null;
  /** False when a newer version has claimed that video: it counts for that one, not for this. */
  ownsOutput?: boolean;
  /** The timeline file's own content stage. */
  stage?: string | null;
  /** Final, by its finished video's stage or its own: what it uses counts as Usage. */
  final?: boolean;
  arrivedAt: string | null;
  scannedAt: string | null;
  revisedAt: string | null;
  linkedAt: string | null;
  linkedByName: string | null;
  /** 'same_folder' when it was attached on its own; 'suggested' or 'manual' when a person did it. */
  attachedBy?: string | null;
  folderName?: string | null;
}

export type RefStatus = 'matched' | 'ambiguous' | 'unmatched' | 'external' | 'ignored';

export interface MatchedRef {
  key: string;
  name: string;
  names: string[];
  mediaDurationSec: number | null;
  timelineRanges: Range[];
  tracks: string[];
  status: RefStatus;
  method?: 'name_duration' | 'name' | 'chapter_clip' | 'duration' | 'manual';
  sourceAssetId?: string;
  sourceName?: string;
  viaClip?: boolean;
  offsetSec?: number;
  note?: string | null;
  inLinks?: boolean;
  ranges?: Range[];
  rangeKnown?: boolean;
  rangeProblem?: string | null;
  /** A picture: used, with no stretch of it to show. */
  still?: boolean;
  candidates?: FileBrief[];
  suggestions?: (FileBrief & { why: string })[];
  decidedBy?: string | null;
}

export interface TimelineDetail {
  timeline: TimelineSummary;
  fps: number | null;
  refs: MatchedRef[] | null;
  stats: TimelineStats | null;
  suggestions: {
    totalRefs: number;
    /** Links: how many files the recommended ones account for. */
    coveredRefs: number; recommended: string[]; links: LinkBrief[];
    /** Folders: the same. */
    coveredByFolders: number; recommendedFolders: string[]; folders: FolderBrief[];
    /** Which of them to tick. */
    pick: SourceChoice;
  } | null;
  preview: (SourceChoice & { refs: MatchedRef[]; stats: TimelineStats }) | null;
  mayLink: boolean;
  lowMatch: number;
  output: (FileBrief & FinishedVideo) | null;
  deliveryFiles: FileBrief[];
  versions: (FileBrief & { arrivedAt: string | null; supersededBy: string | null; current: boolean; output?: FinishedVideo | null; final?: boolean })[];
  otherTimelines: (FileBrief & { sameName: boolean; arrivedAt: string | null })[];
  deliverableManual: boolean;
}

export interface TimelineList {
  data: TimelineSummary[];
  total: number;
  counts: Partial<Record<TimelineState, number>>;
}

/** A stretch of a file: how many versions of edits use it, and how many final videos. */
export interface UsageSegment { startSec: number; endSec: number; count: number; finals: number }

/** One version of an edit that used a file. */
export interface UsageVersion {
  versionKey: string;
  timelineAssetId: string;
  timelineName: string;
  kind: string | null;
  kindLabel: string | null;
  deliverableId: string;
  output: FinishedVideo | null;
  final: boolean;
  arrivedAt: string | null;
  versionNo: number;
  versionCount: number;
  ranges: Range[];
  rangeKnown: boolean;
  rangeProblem: string | null;
  methods: string[];
}

export interface AssetUsage {
  assetId: string;
  family: string | null;
  /** A picture: no strip, no stretches. */
  still: boolean;
  durationSec: number | null;
  /** Final videos it is in. */
  usage: number;
  /** Versions of edits that used it, final or not. */
  edits: number;
  timelines: number;
  editsWithoutRanges: number;
  finalSec: number;
  usedSec: number;
  segments: UsageSegment[];
  peak: number;
  peakFinals: number;
  chapters: { id: string; title: string; startSec: number; endSec: number; usage: number; edits: number }[];
  hotZones: UsageSegment[];
  versions: UsageVersion[];
}

export interface TopUsage {
  files: {
    assetId: string; name: string; family: string; still: boolean; usage: number; edits: number;
    finalSec: number; usedSec: number; durationSec: number | null; timelines: number;
  }[];
  chapters: { assetId: string; fileName: string; id: string; title: string; startSec: number; endSec: number; usage: number; edits: number }[];
}

/** How a file was matched, said plainly. */
export const METHOD_LABEL: Record<string, string> = {
  name_duration: 'name and length',
  name: 'name',
  chapter_clip: 'a time stamp download',
  duration: 'length — renamed',
  manual: 'chosen by hand',
};

/** "1:05–1:32" */
export const rangeText = ([a, b]: Range) => `${formatTime(a)}–${formatTime(b)}`;

/** "1:05–1:32, 2:10–2:15 and 3 more" */
export function rangesText(ranges: Range[] | undefined, max = 3): string {
  const list = ranges ?? [];
  if (!list.length) return '';
  const shown = list.slice(0, max).map(rangeText).join(', ');
  return list.length > max ? `${shown} and ${list.length - max} more` : shown;
}

/** The colour family of a state, for its badge. */
export const STATE_TONE: Record<TimelineState, 'indigo' | 'warn' | 'ok' | 'neutral' | 'danger'> = {
  PENDING: 'neutral',
  // Amber: waiting on a person — its folders or link, or a decision about a file.
  NEEDS_LINK: 'warn',
  NEEDS_ATTENTION: 'warn',
  LINKED: 'ok',
  SUPERSEDED: 'ok',
  UNSUPPORTED: 'danger',
  UNREADABLE: 'danger',
  TOO_LARGE: 'danger',
  EMPTY: 'neutral',
};
