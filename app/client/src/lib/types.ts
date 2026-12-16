export type Availability = 'AVAILABLE' | 'UNVERIFIED' | 'TRASHED' | 'RESTORING' | 'MISSING' | 'MISMATCH';
export type Family = 'Audio' | 'Video' | 'Image' | 'Document';
export type Role = 'Admin' | 'User';

export interface User {
  _id: string;
  name: string;
  email: string;
  role: Role;
  status: string;
  lastLoginAt: string | null;
  mustChangePassword: boolean;
  permissions: string[];
  createdAt?: string | null;
  passwordChangedAt?: string | null;
  createdBy?: string | null;
  createdByName?: string | null;
  minPasswordLength?: number;
  google?: { linkedAt: string; email: string; lastSignInAt: string | null } | null;
  googleSignInAvailable?: boolean;
  canSetPasswordWithoutCurrent?: boolean;
  /** Present only on the super administrator's own profile. */
  superAdmin?: boolean;
}

export interface AuthProviders {
  password: boolean;
  google: { enabled: boolean; hostedDomain: string | null };
}

export interface DriveBinding {
  fileId: string;
  name: string;
  parentId: string | null;
  driveId: string | null;
  path: string | null;
  revisionId: string | null;
  sizeBytes: number;
  md5: string | null;
  sha256: string | null;
  sha1: string | null;
  mimeType: string;
  webViewLink: string | null;
  thumbnailLink: string | null;
  trashed: boolean;
  googleNative: boolean;
  createdAt: string | null;
  modifiedAt: string | null;
  uploadedAt: string;
  durationSec: number | null;
  dimensions: string | null;
  appProperties?: Record<string, string>;
}

export interface AvailabilityBlock {
  status: Availability;
  lastCheckedAt: string | null;
  lastVerifiedAt: string | null;
  checkMethod: string | null;
  detail: string | null;
}

export interface Asset {
  assetId: string;
  displayName: string;
  originalName: string;
  description: string;
  type: string;
  family: Family;
  format: string;
  drive: DriveBinding;
  availability: AvailabilityBlock;
  versionGroupId: string;
  version: string;
  isCurrent: boolean;
  supersedes: string | null;
  mimeType: string;
  durationSec: number | null;
  dimensions: string | null;
  tags: string[];
  uploadedBy: string;
  uploadedByName: string;
  createdAt: string;
  updatedAt: string;
  renamedAt: string | null;
  deletedAt: string | null;
  permanentlyLost?: boolean;
  isLinkedCopy?: boolean;
  linkedTo?: string | null;
  driveWebViewLink?: string | null;
  /** The Google Drive folder the file is in right now. */
  driveFolderLink?: string | null;
  /** Raw uploaded material, Cleaned / sorted material, Final approved assets or Published / used assets. */
  contentStage?: string | null;
  /** The day it was shot, YYYY-MM-DD. */
  shootDate?: string | null;
  /** Notes anyone can search by. */
  remarks?: string;
  /** Where the file was put up for others to see — a post, an upload, a page. */
  links?: AssetLink[];
  /** Named stretches of an audio or video file, in the order they play. */
  chapters?: Chapter[];
  perceptual?: { frames: string[]; sampledFrames: number; computedAt: string } | null;
  songId: string | null;
  songTitle: string | null;
  /** The details its folder gave it. One that still has that value follows the folder. */
  fromFolder?: Partial<Record<'type' | 'contentStage' | 'shootDate' | 'language' | 'songId', string>>;
  folderId: string | null;
  folderName: string | null;
  folderTags: string[];
  artistId: string | null;
  artistName: string | null;
  language: string | null;
  languageSource: 'file' | 'release' | null;
  mood: string | null;
  releaseDate: string | null;
  releaseYear: number | null;
  verificationStale: boolean;
  verificationAgeHours: number | null;
  versions?: VersionRow[];
  activity?: ActivityEntry[];
  shares?: AssetShareRef[];
  /** 'DRIVE' when the sync adopted it from Google Drive. */
  origin?: 'DRIVE' | null;
  reviewedAt?: string | null;
  /** New from Drive, or changed there, and nobody has looked since — shows a badge. */
  awaitingReview?: boolean;
  /** What the badge says: 'NEW' (adopted from Drive) or 'CHANGED' (renamed, moved or replaced there). */
  reviewReason?: ReviewReason;
  /** The changes made in Drive that are waiting for a look, oldest first. */
  driveChanges?: DriveChange[];
  /** Set when the file is an editor's timeline export (Edit timelines). */
  timeline?: {
    status: string;
    /** Where it stands (Edit timelines' states): NEEDS_LINK, LINKED, … */
    state?: import('./timelines').TimelineState;
    stateLabel?: string;
    kind: string | null;
    kindLabel: string | null;
    linked: boolean;
    /** 'same_folder' when it was attached on its own. */
    attachedBy?: string | null;
    refCount: number;
  } | null;
}

export type ReviewReason = 'NEW' | 'CHANGED' | null;

export interface AssetLink {
  url: string;
  label: string;
  addedAt?: string;
  addedByName?: string | null;
}

export interface Chapter {
  id: string;
  title: string;
  /** Seconds, to the millisecond. */
  startSec: number;
  endSec: number;
  createdAt?: string;
  createdByName?: string | null;
}

/** A chapter being cut out of its file to download on its own. */
export interface ClipJob {
  jobId: string;
  assetId: string;
  chapterId: string;
  status: 'queued' | 'running' | 'ready' | 'failed';
  progress: number;
  filename: string;
  sizeBytes: number | null;
  error: string | null;
  startSec: number;
  endSec: number;
  /** Present once it is ready: a short-lived link to the cut file. */
  url?: string;
}

/** One change made in Google Drive that the sync followed. */
export interface DriveChange {
  kind: 'MOVED' | 'RENAMED' | 'CONTENT' | 'RESTORED';
  /** Folder name, file name or size before; null when there was no "before". */
  from: string | number | null;
  to: string | number | null;
  at: string;
}

/**
 * The trimmed share record the asset drawer gets back with a file.
 *
 * Deliberately not a whole `Share`: the drawer only needs to say that a live
 * link exists and hand over its address, so the server sends nothing else.
 */
export interface AssetShareRef {
  _id: string;
  url: string;
  audience: ShareAudience;
  canDownload: boolean;
  downloadCount: number;
  maxDownloads: number | null;
  createdAt: string;
  expiresAt: string | null;
  neverExpires: boolean;
  note: string;
  createdByName: string;
}
export interface VersionRow {
  assetId: string;
  version: string;
  displayName: string;
  isCurrent: boolean;
  createdAt: string;
  sizeBytes: number;
}
export interface ActivityEntry {
  _id: string;
  userId: string | null;
  userName: string;
  userRole: string;
  action: string;
  entity: string;
  entityId: string;
  label: string;
  before: unknown;
  after: unknown;
  meta: Record<string, unknown> | null;
  ip: string;
  timestamp: string;
}
export type ShareAudience = 'PUBLIC' | 'EDITOR' | 'RESTRICTED';
export type ShareTarget = 'ASSET' | 'FOLDER' | 'BUNDLE';
export interface ShareRecipient {
  _id: string;
  email: string;
  url: string;
  createdAt: string;
  revokedAt: string | null;
  firstAccessedAt: string | null;
  lastAccessedAt: string | null;
  accessCount: number;
  downloadCount: number;
}
export interface Share {
  _id: string;
  target: ShareTarget;
  targetId: string;
  targetName: string;
  assetId: string | null;
  assetName: string;
  fileCount: number;
  family: Family | null;
  assetType: string | null;
  audience: ShareAudience;
  audienceLabel: string;
  allowedEmails: string[];
  recipients?: ShareRecipient[];
  hasPasscode?: boolean;
  canEdit: boolean;
  songTitle?: string | null;
  artistName?: string | null;
  token: string;
  url: string;
  createdByName: string;
  note: string;
  createdAt: string;
  /** null when the link was created with no expiry. */
  expiresAt: string | null;
  neverExpires: boolean;
  canDownload: boolean;
  maxDownloads: number | null;
  downloadCount: number;
  revokedAt: string | null;
  expired: boolean;
  exhausted: boolean;
  /** null when the link never expires — there is no remaining time to report. */
  remainingMs: number | null;
  /** A selection (BUNDLE): how many folders it holds, its size, and files per kind. */
  folderCount?: number;
  totalBytes?: number;
  summary?: Partial<Record<Family | 'folders', number>>;
  /** The search a selection was picked from, when it was. */
  query?: string | null;
}

/** A file as a link's contents list it. */
export interface SharedItem {
  assetId: string;
  displayName: string;
  type: string | null;
  family: Family | null;
  mimeType: string | null;
  sizeBytes: number;
  durationSec: number | null;
  songTitle: string | null;
  artistName: string | null;
  /** The folder it sits in directly. */
  folderName: string | null;
  availability: Availability;
  /** The picked folder it came in under; null when picked on its own. */
  folderId: string | null;
  /** Deleted from the catalogue since the link was made. */
  removed: boolean;
}
export interface SharedFolder {
  folderId: string;
  name: string;
  path: string;
  /** Files of it on the link. */
  fileCount: number;
  /** Files in it when the link was made. */
  folderFileCount: number;
}
export interface ShareContents {
  share: Share;
  folders: SharedFolder[];
  files: SharedItem[];
}

/** One name offered while a search is typed. */
export interface SearchSuggestion {
  name: string;
  kind: 'artist' | 'song' | 'event' | 'tag';
  /** The tag section it is in: Artist, Song, Event, Mood / theme… */
  section: string;
  fileCount: number;
  /** After "and": files with this and everything before it. */
  together: number | null;
}
export interface SearchSuggestResponse {
  op: 'and' | 'or' | null;
  before: string;
  partial: string;
  /** The names the new one joins, after "and" or "or". */
  with: string[];
  suggestions: SearchSuggestion[];
}
export interface FacetValue { value: string; count: number }
export interface AssetTypeDef {
  type: string;
  family: Family;
  tier: string;
  custom: boolean;
  _id?: string;
}

export interface TagSuggestion {
  _id: string;
  name: string;
  type: string;
  usageCount: number;
  distance: number;
  reason: 'near-identical' | 'similar' | 'contains';
  confidence: number;
}
/** What a file put in a folder starts from: the folder's own, or sent down to it from above. */
export interface FolderGives {
  type: string | null;
  contentStage: string | null;
  shootDate: string | null;
  language: string | null;
  songId: string | null;
  songTitle: string | null;
  tags: string[];
}

export interface Folder {
  _id: string;
  name: string;
  description: string;
  /** Notes about the folder, optional. Search finds folders by them. */
  remarks?: string;
  tags: string[];
  driveFolderId: string | null;
  driveWebViewLink: string | null;
  parentId: string | null;
  parentName: string | null;
  subfolderCount: number;
  // What its files start from; each can be changed on one file afterwards.
  type?: string | null;
  contentStage?: string | null;
  shootDate?: string | null;
  language?: string | null;
  songId: string | null;
  /** Whether files in its subfolders get those, and its tags, too. */
  detailsReach?: 'files' | 'tree';
  artistId: string | null;
  songTitle: string | null;
  artistName: string | null;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  assetCount: number;
  totalBytes: number;
  totalAssetCount: number;
  totalBytesDeep: number;
  byFamily: Record<string, number>;
  byStatus: Record<string, number>;
  needsAttention: number;
  assets?: Asset[];
  assetsByFamily?: Record<string, Asset[]>;
  breadcrumb?: { _id: string; name: string }[];
  subfolders?: Folder[];
  origin?: 'DRIVE' | null;
  reviewedAt?: string | null;
  awaitingReview?: boolean;
  reviewReason?: ReviewReason;
  driveChanges?: DriveChange[];
  /** Trashed, deleted or moved out of the library in Drive: off the lists. */
  goneFromDrive?: boolean;
  driveState?: 'TRASHED' | 'MISSING' | 'OUTSIDE' | null;
  /** Files directly inside that are new from Drive or changed there and not reviewed yet. */
  newFileCount?: number;
}

/** What is waiting for a look, counted. */
export interface ReviewCounts {
  newFiles: number;
  changedFiles: number;
  newFolders: number;
  changedFolders: number;
  files: number;
  folders: number;
  total: number;
}

/** A folder on the review list. */
export interface ReviewFolder {
  _id: string;
  name: string;
  description: string;
  tags: string[];
  parentId: string | null;
  parentName: string | null;
  driveWebViewLink: string | null;
  createdAt: string;
  updatedAt: string;
  assetCount: number;
  awaitingReview: true;
  reviewReason: ReviewReason;
  driveChanges: DriveChange[];
}

export interface ReviewQueue {
  counts: ReviewCounts;
  files: { total: number; page: number; limit: number; data: Asset[] };
  folders: { total: number; data: ReviewFolder[] };
  sync: { lastFinishedAt: string | null; running: boolean; driveReady: boolean };
  driveUrl: string | null;
}
export interface FolderOption { _id: string; name: string; path: string; depth: number; assetCount: number }
export interface FolderTreeNode {
  _id: string;
  name: string;
  assetCount: number;
  driveWebViewLink: string | null;
  children: FolderTreeNode[];
}

/** How a search with "and", "or", "+", "|", "," or quotes was read: any group, every part of it. */
export interface ParsedQuery { groups: string[][] }

export interface SearchResponse {
  /** Null for plain words. */
  parsed?: ParsedQuery | null;
  data: Asset[];
  facets: Record<string, FacetValue[]>;
  sort: string;
  page: number;
  limit: number;
  total: number;
  hasMore: boolean;
  /**
   * Keyset cursor for the page after this one, or null at the end.
   *
   * Pass it back as `?cursor=` instead of `?page=` to page without the
   * repeats and skips an offset gives while the catalogue is being synced.
   * `page` still works and is what the paged UI sends.
   */
  nextCursor: string | null;
  verifiedLive: boolean;
}
export interface SearchGroup {
  key: Family | 'Other';
  label: string;
  total: number;
  hasMore: boolean;
  /** False for the catch-all section, which is not a filter anybody can express. */
  filterable: boolean;
  data: Asset[];
}
export interface GroupedSearchResponse {
  parsed?: ParsedQuery | null;
  groups: SearchGroup[];
  facets: Record<string, FacetValue[]>;
  sort: string;
  total: number;
  perSection: number;
  q: string;
}
/** One kind of file in a search's inventory: available when the search found any. */
export interface InventoryType {
  type: string;
  family: Family | 'Other';
  custom: boolean;
  count: number;
  status: 'available' | 'missing';
}
export interface InventoryFamily {
  key: Family | 'Other';
  label: string;
  count: number;
  bytes: number;
}
export interface InventoryFolder {
  _id: string;
  name: string;
  /** Its parent folders, top down, joined with " > ". Empty at the top level. */
  path: string;
  tags: string[];
  /** 'name' when its own name or tags matched; 'files' when only files in it did. */
  matchedBy: 'name' | 'files';
  matchedFiles: number;
  /** The folder's remarks, and whether the search words were found in them. */
  remarks?: string;
  remarksMatch?: boolean;
  fileCount: number;
  subfolderCount: number;
  driveWebViewLink: string | null;
}
/** What a search found, before the files: folders, kinds of file, and what is missing. */
export interface SearchInventory {
  q: string;
  parsed?: ParsedQuery | null;
  total: number;
  /** Files matching the words that are in the Drive bin or gone from Drive. */
  gone: number;
  families: InventoryFamily[];
  types: { available: number; expected: number; rows: InventoryType[] };
  folders: { total: number; data: InventoryFolder[] };
}
export interface Artist {
  _id: string;
  name: string;
  slug: string;
  genre: string;
  label: string;
  city: string;
  bio: string;
  contact: string;
  socials: { platform: string; handle: string }[];
  imageAssetId: string | null;
  songCount: number;
  assetCount: number;
  totalBytes: number;
  byFamily: Record<string, number>;
  songs?: SongRow[];
  gallery?: Asset[];
  folders?: ArtistFolder[];
  byType?: Record<string, number>;
  looseCount?: number;
}
export interface ArtistFolder {
  _id: string;
  name: string;
  description: string;
  tags: string[];
  parentName: string | null;
  driveWebViewLink: string | null;
  assetCount: number;
}
export interface SongRow {
  _id: string;
  title: string;
  artistId?: string;
  artistName?: string;
  language: string;
  mood: string;
  isrc?: string;
  releaseDate: string;
  tags?: string[];
  assetCount: number;
  coverAssetId: string | null;
  needsAttention?: number;
}
export interface SongDetail extends SongRow {
  description: string;
  featuring: string[];
  assets: Asset[];
  assetsByFamily: Record<string, Asset[]>;
  totalBytes: number;
  recycleBin: Asset[];
  artistGenre: string | null;
}
export type FindingKind =
  | 'MISSING_IN_DRIVE'
  | 'TRASHED_IN_DRIVE'
  | 'UNTRACKED_IN_DRIVE'
  | 'UNTRACKED_FOLDER'
  | 'SIZE_MISMATCH'
  | 'CHECKSUM_MISMATCH'
  | 'PARENT_DRIFT'
  | 'NAME_DRIFT';
export interface Finding {
  _id: string;
  kind: FindingKind;
  severity: string;
  fileId: string;
  key: string;
  assetId: string | null;
  displayName: string;
  driveName?: string;
  songId?: string;
  songTitle?: string;
  detail: string;
  expected?: unknown;
  actual?: unknown;
  actualFolderName?: string | null;
  parentFolderName?: string | null;
  mimeType?: string;
  sizeBytes?: number;
  webViewLink?: string | null;
  resolvedAt: string | null;
  resolution?: { action: string; note: string; by: string };
}
export interface ReconRun {
  _id: string;
  trigger: string;
  startedBy: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  objectsScanned: number;
  foldersScanned: number;
  assetsScanned: number;
  readsIssued: number;
  counts: Record<string, number>;
  findings: Finding[];
  /** Findings beyond the 500 a run stores, least severe first. Counted in `counts`. */
  findingsOmitted?: number;
  quota: Quota | null;
  ok: boolean;
}
export interface Quota {
  limit: number | null;
  unlimited: boolean;
  usage: number;
  usageInDrive: number;
  usageInTrash: number;
  usageElsewhere: number;
  available: number | null;
  percentUsed: number;
  maxUploadSize: number | null;
  account: { name: string; email: string; photo: string | null } | null;
  sharedDriveId: string | null;
  checkedAt: string;
  libraryBytes?: number;
  libraryFileCount?: number;
  otherDriveBytes?: number;
  trashRecoverableForDays?: number;
  mode?: string;
  sharedDrive?: boolean;
  rootFolderId?: string | null;
}
export interface StorageHealth {
  totalAssets: number;
  totalBytes: number;
  byStatus: Record<Availability, number>;
  healthPct: number;
  lastRun: { _id: string; finishedAt: string; counts: Record<string, number>; objectsScanned: number; ok: boolean } | null;
  openFindings: number;
  attention: Asset[];
  byFamily: Record<string, { count: number; bytes: number }>;
  byFolder: Record<string, { count: number; bytes: number }>;
  quota: Quota | null;
  storage: {
    provider: string;
    mode: string;
    configured: boolean;
    account: { name: string; email: string; photo: string | null } | null;
    sharedDriveId: string | null;
    rootFolderId: string | null;
    folders: Record<string, string | null>;
    trashRecoverableForDays: number;
  };
  lastRunFull: ReconRun | null;
}
export type DuplicateKind = 'IDENTICAL' | 'PERCEPTUAL' | 'SAME_MEDIA' | 'SAME_NAME';
export interface DuplicateMember {
  assetId: string;
  displayName: string;
  type: string;
  family: Family;
  sizeBytes: number;
  durationSec: number | null;
  dimensions: string | null;
  mimeType: string;
  fileId: string | null;
  sha256: string | null;
  md5: string | null;
  webViewLink: string | null;
  folderId: string | null;
  folderName: string | null;
  songId: string | null;
  songTitle: string | null;
  artistName: string | null;
  tags: string[];
  createdAt: string;
  uploadedByName: string;
  /** 'DRIVE' when the sync adopted it from Google Drive. */
  origin?: 'DRIVE' | null;
  version: string;
  isLinkedCopy: boolean;
}
export interface DuplicateGroup {
  _id: string;
  kind: DuplicateKind;
  confidence: number;
  reason: string;
  count: number;
  reclaimableBytes: number;
  spansFolders: boolean;
  folders: string[];
  suggestedKeepId: string;
  members: DuplicateMember[];
  fingerprint?: string;
}
export interface DuplicateReport {
  scannedAt: string;
  durationMs: number;
  level: string;
  assetsScanned: number;
  groups: DuplicateGroup[];
  byKind: Record<string, { groups: number; files: number; reclaimableBytes: number }>;
  totals: {
    groups: number;
    files: number;
    certainReclaimableBytes: number;
    potentialReclaimableBytes: number;
    crossFolderGroups: number;
  };
  perceptualEnabled: boolean;
  thresholds: Record<string, number>;
}
export interface DuplicateComparison {
  a: Asset;
  b: Asset;
  verdict: 'SAME_DRIVE_FILE' | 'IDENTICAL' | 'DIFFERENT';
  signals: {
    sameDriveFile: boolean;
    checksumMatch: boolean;
    sizeDelta: number;
    durationDelta: number | null;
    sameDimensions: boolean;
    nameSimilarity: number;
    normalisedNames: [string, string];
  };
  explanation: string;
}
export interface Dashboard {
  greetingName: string;
  role: Role;
  health: StorageHealth;
  quota: Quota | null;
  duplicates: { groups: number; files: number; reclaimableBytes: number; crossFolderGroups: number };
  counts: {
    artists: number; songs: number; events?: number; assets: number;
    staleVerification: number; activeShares: number; openFindings: number;
    folders: number; unfiled: number; duplicateGroups: number;
    /** Missing or mismatched bytes — a storage problem. */
    needsReview: number;
    /** Added or changed in Google Drive and not yet reviewed by a person. */
    fromDrive?: ReviewCounts;
  };
  recent: Asset[];
  trendingTags: { _id: string; name: string; type: string; usageCount: number }[];
  artists: { _id: string; name: string; genre: string; imageAssetId: string | null; songCount: number; assetCount: number; totalBytes: number }[];
  /** May mark things reviewed and edit their tags. */
  canReview: boolean;
  /** The library in Google Drive — where files are added now. Null when Drive is not reachable. */
  driveUrl: string | null;
  canSeeStorage: boolean;
  activity: ActivityEntry[];
}
