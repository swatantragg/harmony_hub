import {
  SONG_TAGS, ARTIST_TAGS, EVENT_TAGS, MOOD_TAGS, SHEET_SECTIONS,
} from './tag-vocabulary.js';

// V6.3.1: Production Stage stopped being a tag section — where a file is in
// its life is its Content stage, one field, not a tag beside it. The sheet
// still lists the column (tag-vocabulary.js is generated from it), so it is
// left out here rather than there.
const { 'Production Stage': SHEET_PRODUCTION_STAGE, ...SHEET_TAG_SECTIONS } = SHEET_SECTIONS;

/** The Production Stage tag names, in the order work moves through them. */
export const PRODUCTION_STAGES = ['Raw', 'Cleaned / Sorted', 'In Editing', 'Edited', 'Approved', 'Final', 'Published / Used'];

/**
 * The Content stage each Production Stage tag stands for. Five of them say the
 * same as a stage the dropdown already had, so they are that stage; In Editing
 * and Edited are stages of their own.
 */
export const STAGE_FOR_PRODUCTION_TAG = {
  Raw: 'Raw uploaded material',
  'Cleaned / Sorted': 'Cleaned / sorted material',
  'In Editing': 'In Editing',
  Edited: 'Edited',
  Approved: 'Final approved assets',
  Final: 'Final approved assets',
  'Published / Used': 'Published / used assets',
};

/**
 * Tag sections taken out, with every name each listed. Their tags come off
 * every file and folder once (services/tag-tidy.js); a Production Stage tag
 * fills in the file's Content stage first, when it has none.
 */
export const RETIRED_TAG_SECTIONS = {
  'Format / use': ['Promo', 'Reel', 'Teaser', 'BTS', 'Master', 'Demo', 'Lyric Video'],
  'Production Stage': [...new Set([...PRODUCTION_STAGES, ...(SHEET_PRODUCTION_STAGE ?? [])])],
};

export const FAMILIES = ['Audio', 'Video', 'Image', 'Document'];

export const ASSET_TYPES = [
  { type: 'Master Audio', family: 'Audio', tier: 'WARM', formats: ['WAV', 'FLAC'] },
  { type: 'Demo / Scratch', family: 'Audio', tier: 'HOT', formats: ['WAV', 'MP3'] },
  { type: 'Instrumental', family: 'Audio', tier: 'WARM', formats: ['WAV'] },
  { type: 'Audio Snippet', family: 'Audio', tier: 'HOT', formats: ['MP3'] },
  { type: 'Song Snippet', family: 'Audio', tier: 'HOT', formats: ['MP3'] },
  { type: 'Horizontal Video', family: 'Video', tier: 'WARM', formats: ['16:9'] },
  { type: 'Lyrics Video Reel', family: 'Video', tier: 'WARM', formats: ['9:16'] },
  { type: 'Reel - BTS/MV', family: 'Video', tier: 'WARM', formats: ['9:16'] },
  { type: 'Artist / Investor Reel', family: 'Video', tier: 'WARM', formats: ['9:16'] },
  { type: 'BTS - Unedited Footage', family: 'Video', tier: 'COLD', formats: ['16:9'] },
  { type: 'BTS of Song', family: 'Video', tier: 'COLD', formats: ['16:9'] },
  { type: 'Event Video', family: 'Video', tier: 'COLD', formats: ['16:9'] },
  { type: 'Review Video', family: 'Video', tier: 'COLD', formats: ['16:9'] },
  { type: 'Song Cover', family: 'Image', tier: 'HOT', formats: ['1:1'] },
  { type: 'Square Cover', family: 'Image', tier: 'WARM', formats: ['1:1'] },
  { type: 'Banner Image', family: 'Image', tier: 'HOT', formats: ['16:9'] },
  { type: 'Banner + Video', family: 'Image', tier: 'WARM', formats: ['16:9'] },
  { type: 'Post on Artist Page', family: 'Image', tier: 'HOT', formats: ['4:5'] },
  { type: 'Artist Photo', family: 'Image', tier: 'HOT', formats: ['1:1'] },
  { type: 'Lyrics', family: 'Document', tier: 'HOT', formats: ['TXT', 'PDF'] },
  { type: 'Credits / Metadata Sheet', family: 'Document', tier: 'HOT', formats: ['PDF'] },
];

export const TYPE_INDEX = Object.fromEntries(ASSET_TYPES.map((t) => [t.type, t]));

export const familyOf = (type) => TYPE_INDEX[type]?.family || 'Document';
export const tierOf = (type) => TYPE_INDEX[type]?.tier || 'HOT';

export const LANGUAGE_FAMILIES = ['Audio', 'Video'];
export const carriesLanguage = (family) => LANGUAGE_FAMILIES.includes(family);

/** Two tags with one key are the same tag: case, accents and punctuation do not count. */
export const tagKey = (s) => String(s ?? '').toLowerCase().normalize('NFKD')
  .replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '');

// Sections whose lists overlap the others by design: "Theme & Context" lists
// Diwali, Birthday and Dance, which the Festival, Event and Mood columns of the
// same sheet list too. A tag is in one section, so these give way.
export const CATCH_ALL_SECTIONS = ['Theme & Context'];

/**
 * Every built-in list, each name in exactly one section. A tag is filed under
 * one section everywhere — picker, Filters, Manage tags, the spreadsheet — so
 * a name two lists share goes to the first that claims it: the sections in
 * order, with the catch-all ones last. Repeats inside one list go too.
 */
export function claimOnce(lists, catchAll = CATCH_ALL_SECTIONS) {
  const order = [
    ...Object.keys(lists).filter((s) => !catchAll.includes(s)),
    ...Object.keys(lists).filter((s) => catchAll.includes(s)),
  ];
  const claimed = new Set();
  const kept = {};
  for (const section of order) {
    kept[section] = [];
    for (const name of lists[section] ?? []) {
      const key = tagKey(name);
      if (!key || claimed.has(key)) continue;
      claimed.add(key);
      kept[section].push(name);
    }
  }
  // Shown in the order the lists were given, not the order they claimed in.
  return Object.fromEntries(Object.keys(lists).map((s) => [s, kept[s]]));
}

export const CONTROLLED_TAGS = claimOnce({
  // The sheet's "Mood" column joins this list rather than starting a second
  // mood section beside it.
  'Mood / theme': ['Romantic', 'Sad', 'Party', 'Acoustic', 'Viral', 'Festive', 'Devotional', ...MOOD_TAGS],
  // 'Format / use' was here until V6.3.1: see RETIRED_TAG_SECTIONS.
  Song: SONG_TAGS,
  Artist: ARTIST_TAGS,
  Event: EVENT_TAGS,
  // Media Format, Genre, Folder Tags, Goongoonalo Category, Orientation,
  // Platform, Theme & Context, Festival — one per column of the label's sheet
  // of tag sections (Production Stage is Content stage now). See
  // scripts/build-tag-vocabulary.mjs.
  ...SHEET_TAG_SECTIONS,
});

// The three above are long enough that the picker searches them rather than
// listing them flat. Anything over this many names gets a filter box.
export const SEARCHABLE_TAG_GROUP = 14;

export const TAG_SECTIONS = Object.keys(CONTROLLED_TAGS);

export const LANGUAGES = ['Hindi', 'Punjabi', 'English', 'Tamil', 'Telugu', 'Marathi', 'Bengali'];
export const MOODS = ['Romantic', 'Sad', 'Party', 'Acoustic', 'Festive', 'Devotional', 'Motivational'];
export const VERSION_LABELS = ['V1', 'V2', 'V3', 'Final', 'Final Master'];

// Where a file is in its life, from the shoot to the post. Shown where the
// version label used to be: "V1" on every file said nothing, this says what
// can be done with it. Unset until somebody chooses.
export const CONTENT_STAGES = [
  'Raw uploaded material',
  'Cleaned / sorted material',
  'Final approved assets',
  'Published / used assets',
  // V6.3.1: the two Production Stage tags that were not a stage already.
  'In Editing',
  'Edited',
];

/** What "Set as final" gives a finished video, and what taking that back leaves it at. */
export const FINAL_STAGE = 'Final approved assets';
export const NOT_FINAL_STAGE = 'Edited';
/** A video at one of these is final: signed off, or signed off and out in the world. */
export const FINAL_STAGES = [FINAL_STAGE, 'Published / used assets'];

/** A shoot date is a calendar day, written YYYY-MM-DD. */
export const SHOOT_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function validShootDate(value) {
  const m = SHOOT_DATE.exec(String(value ?? ''));
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1900 || y > 2200) return false;
  const at = new Date(Date.UTC(y, mo - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === mo - 1 && at.getUTCDate() === d;
}

/** How long remarks on one file may run. */
export const REMARKS_MAX = 2000;

export const AVAILABILITY = ['AVAILABLE', 'UNVERIFIED', 'TRASHED', 'RESTORING', 'MISSING', 'MISMATCH'];

export const FINDING_KINDS = [
  'MISSING_IN_DRIVE', 'TRASHED_IN_DRIVE', 'UNTRACKED_IN_DRIVE', 'UNTRACKED_FOLDER',
  'SIZE_MISMATCH', 'CHECKSUM_MISMATCH', 'PARENT_DRIFT', 'NAME_DRIFT',
];

export const ROLES = ['Admin', 'User'];

const SHARED = [
  'asset:read', 'asset:download',
  'asset:upload', 'asset:edit', 'asset:rename', 'asset:delete', 'asset:restore',
  'share:create', 'share:revoke', 'catalogue:edit', 'admin:storage',
];

export const PERMISSIONS = {
  Admin: [...SHARED, 'asset:purge', 'admin:users', 'admin:activity'],
  User: [...SHARED],
};

export const normaliseRole = (role) => (ROLES.includes(role) ? role : 'User');

export const can = (role, permission) => PERMISSIONS[normaliseRole(role)].includes(permission);
