// The questions people ask, and the answers. Read in four places: How GCloud
// works lists them all, both search boxes answer from them, Home shows one above
// its results, and the guide an editor is sent is the export part of it.

export interface FaqItem {
  id: string;
  group: FaqGroup;
  q: string;
  /** What to do, in order. */
  steps?: string[];
  /** The answer when it is not something to do, or what comes before the steps. */
  text?: string;
  /** What goes wrong, or what to know besides. */
  note?: string;
  /** Other words people use for this: searched with the question, never shown. */
  keywords?: string;
  /** An editing app's own steps, for the guide an editor is sent. */
  app?: string;
}

export type FaqGroup = 'export' | 'usage' | 'find' | 'share' | 'delete';

export const FAQ_GROUPS: { key: FaqGroup; title: string; about: string }[] = [
  {
    key: 'export',
    title: 'Exporting the timeline from an editing app',
    about: 'For whoever cuts the video. Send them the guide: it opens without signing in.',
  },
  { key: 'usage', title: 'Timelines and usage', about: 'How files used in an edit are found and counted.' },
  { key: 'find', title: 'Finding and adding files', about: 'Searching, Google Drive and Review.' },
  { key: 'share', title: 'Sharing', about: 'Links, who they are for, and ending them.' },
  { key: 'delete', title: 'Deleting and space', about: 'What goes, what stays, and what can come back.' },
];

export const FAQ: FaqItem[] = [
  // ── Exporting ─────────────────────────────────────────────────────────────
  {
    id: 'export-timeline',
    group: 'export',
    q: 'How does an editor export the timeline and send it back?',
    steps: [
      'Finish the edit and export the video as usual.',
      'From the same sequence, export the timeline too. The steps for each editing app are below.',
      'Give both files the same name, with the version in it: Promo v1.mp4 and Promo v1.xml.',
      'Put both in the Google Drive folder you were given, side by side — or send both to whoever gave you the footage.',
    ],
    note: 'The timeline is a small file that lists the clips used, and from where to where. It is not the project file: .prproj, .drp and .aaf files cannot be read.',
    keywords: 'timeline edit editor send share usage xml edl otio fcpxml sequence guide video editing software app',
  },
  {
    id: 'export-premiere',
    group: 'export',
    app: 'Premiere Pro',
    q: 'How do I export the timeline from Premiere Pro?',
    steps: [
      'Click the sequence of the finished video, in the Timeline or the Project panel.',
      'Choose File → Export → Final Cut Pro XML.',
      'Name it the same as the video and save. You get a .xml file.',
    ],
    note: 'Send the .xml, not the .prproj project. Recent versions also have File → Export → OpenTimelineIO, which works as well.',
    keywords: 'adobe pr premiere timeline xml export prproj',
  },
  {
    id: 'export-resolve',
    group: 'export',
    app: 'DaVinci Resolve',
    q: 'How do I export the timeline from DaVinci Resolve?',
    steps: [
      'Open the finished timeline on the Edit page.',
      'Choose File → Export → Timeline.',
      'As the file type choose OpenTimelineIO (.otio), or FCPXML (.fcpxml).',
      'Name it the same as the video and save.',
    ],
    note: 'OpenTimelineIO needs Resolve 18.5 or later; on an older one choose FCPXML. Do not choose .otioz, and do not send the .drp project: neither can be read.',
    keywords: 'davinci resolve blackmagic timeline otio fcpxml export drp',
  },
  {
    id: 'export-final-cut',
    group: 'export',
    app: 'Final Cut Pro',
    q: 'How do I export the timeline from Final Cut Pro?',
    steps: [
      'Select the finished project in the browser, or open it in the timeline.',
      'Choose File → Export XML.',
      'Under XML version, choose the previous version, so the file ends in .fcpxml.',
      'Name it the same as the video and save.',
    ],
    note: 'If the file ends in .fcpxmld it cannot be read as it is. Control-click it → Show Package Contents, copy out Info.fcpxml, and rename that to match the video.',
    keywords: 'fcp fcpx apple mac final cut timeline xml fcpxml fcpxmld export',
  },
  {
    id: 'export-avid',
    group: 'export',
    app: 'Avid Media Composer',
    q: 'How do I export the timeline from Avid Media Composer?',
    steps: [
      'Open the finished sequence.',
      'Choose Tools → List Tool.',
      'Load the sequence, make an EDL with all the video tracks, and save it as one .edl file.',
      'Name it the same as the video.',
    ],
    note: 'An AAF cannot be read. An EDL names the clips but not how long each file is, so a file the editor renamed has to be picked by hand.',
    keywords: 'avid media composer edl aaf timeline export list tool',
  },
  {
    id: 'export-vegas',
    group: 'export',
    app: 'VEGAS Pro',
    q: 'How do I export the timeline from VEGAS Pro?',
    steps: [
      'Open the finished project.',
      'Choose File → Export → Final Cut Pro 7 / DaVinci Resolve (.xml).',
      'Name it the same as the video and save.',
    ],
    keywords: 'vegas sony magix timeline xml export',
  },
  {
    id: 'export-filmora',
    group: 'export',
    app: 'Filmora',
    q: 'How do I export the timeline from Filmora?',
    steps: [
      'Open the finished project.',
      'In the export menu, look for Final Cut Pro XML, or XML.',
      'Name it the same as the video and save.',
    ],
    note: 'The menu is in a different place in each version, and older ones do not have it. If it is not there, the timeline cannot be exported.',
    keywords: 'wondershare filmora timeline xml export',
  },
  {
    id: 'export-kdenlive',
    group: 'export',
    app: 'Kdenlive',
    q: 'How do I export the timeline from Kdenlive?',
    steps: [
      'Open the finished project.',
      'Choose File → OpenTimelineIO Export.',
      'Type the name with its ending, the same as the video: Promo v1.otio. Then save.',
    ],
    keywords: 'kdenlive linux otio opentimelineio timeline export',
  },
  {
    id: 'export-capcut',
    group: 'export',
    app: 'CapCut',
    q: 'Can I export the timeline from CapCut?',
    text: 'No. CapCut has no timeline export, so an edit made only in CapCut cannot be counted. For edits that need counting, cut in Premiere Pro, DaVinci Resolve (it has a free version) or Final Cut Pro, and use CapCut for the finishing touches.',
    keywords: 'capcut mobile phone timeline export xml inshot',
  },
  {
    id: 'export-other',
    group: 'export',
    app: 'Another app',
    q: 'What if my editing app is not listed?',
    text: 'Look in its File → Export menu for one of these, best first: Final Cut Pro XML (.xml), FCPXML (.fcpxml), OpenTimelineIO (.otio), and last EDL (.edl). Any of them can be read, up to 25 MB.',
    keywords: 'other app software format edl xml otio timeline export supported formats',
  },
  {
    id: 'export-rules',
    group: 'export',
    q: 'What should an editor watch out for, so every clip is counted?',
    steps: [
      'Keep the names of the footage, music and pictures as they were when you downloaded them.',
      'Export the timeline from the sequence the video was made from, not from an earlier one.',
      'For a new version, export both again and change the number: Promo v2.mp4 and Promo v2.xml.',
      'Put pictures and music straight on the timeline. What is inside a Photoshop file or an After Effects composition does not show in a timeline.',
    ],
    keywords: 'rules rename footage clips missing mistakes tips editor timeline',
  },

  // ── Timelines and usage ───────────────────────────────────────────────────
  {
    id: 'usage-meaning',
    group: 'usage',
    q: 'What is the difference between Usage and Used in edits?',
    text: 'Usage is how many final videos a file is in. It goes up by one when an edit that uses the file is set to final, and two versions both set to final are two. Used in edits is how many versions used the file, final or not: v1, v2 and v3 are three. Both are in the file’s window, for videos, audio and pictures.',
    keywords: 'usage count counted counter edits versions final number track tracking',
  },
  {
    id: 'choose-source',
    group: 'usage',
    q: 'Do I need a share link before usage can be tracked?',
    text: 'No. Say where the files came from in either way: the folders they are in, or the share link they went out on. You can use both for one timeline.',
    steps: [
      'Put the finished video and its timeline in Google Drive, and wait a couple of minutes or press the sync button at the top.',
      'Press Choose source on the timeline: at the top of the page, on its row, or under Edit timelines.',
      'Tick the folders or links. The likely ones are ticked already.',
      'Check how many files were found, and attach.',
    ],
    keywords: 'folder link choose source attach timeline map mapping track usage necessary',
  },
  {
    id: 'set-final',
    group: 'usage',
    q: 'How do I set a video to final?',
    steps: [
      'On the finished video, or on its timeline file, choose ⋮ → Edit file.',
      'As Content stage choose Final approved, or Published, and save.',
      'Usage goes up by one on every video, audio file and picture in that edit. Any other stage takes it off again.',
    ],
    note: 'Or open the timeline under Edit timelines and press Set as final. Not final there takes it back.',
    keywords: 'final approved approve published finished video content stage set usage increase timeline',
  },
  {
    id: 'usage-zero',
    group: 'usage',
    q: 'Why does a file show no usage?',
    steps: [
      'Look at Used in edits first. If that has a number, the edit is counted but not set to final yet: choose Final approved or Published as its Content stage.',
      'If both are 0, open Edit timelines and check that the timeline arrived. Without one, a video alone does not say what it used.',
      'If the timeline needs its source, choose its folders or link.',
      'If it is attached, open it and look for the file under Not found: pick the right one there.',
    ],
    keywords: 'zero 0 nothing missing not counted usage wrong empty timeline',
  },
  {
    id: 'file-not-found',
    group: 'usage',
    q: 'A timeline says a file was not found. What do I do?',
    steps: [
      'Open the timeline under Edit timelines.',
      'Beside the file press Pick the file, and find it by its name here.',
      'If it never came from this library — stock footage, music from elsewhere — mark it From outside.',
    ],
    note: 'Your choice is remembered, and is kept when the timeline is read again.',
    keywords: 'unmatched not found missing ambiguous pick decision needs timeline file',
  },
  {
    id: 'renamed-files',
    group: 'usage',
    q: 'What happens to usage if a file is renamed?',
    text: 'Nothing is lost. Files are first found by name and length; once found, usage follows the file itself, so renaming it here or in Google Drive changes nothing. If the editor renamed their own copy, it is found by its length. When two files have the same length, you are asked which one it is.',
    keywords: 'rename renamed name changed change filename usage tracking',
  },
  {
    id: 'images-tracked',
    group: 'usage',
    q: 'Are audio and pictures tracked as well as videos?',
    text: 'Yes. Videos, audio and pictures on a timeline all get Usage and Used in edits. For videos and audio you also see which stretches were used. Edit timelines → Most used can show one kind at a time.',
    keywords: 'audio image images pictures photos music songs track usage',
  },

  // ── Finding and adding ────────────────────────────────────────────────────
  {
    id: 'search-several',
    group: 'find',
    q: 'How do I search for several things at once?',
    text: 'Join them. “Raju Singh and Sonu Nigam” — or + , & — finds files with both. “Raju Singh or Sonu Nigam”, or |, finds files with either. Put “quotes” around words that belong together. Filters, beside the search box on Home, narrows it by kind, tag, date and more.',
    keywords: 'search find filter operators and or both combine files artist',
  },
  {
    id: 'add-files',
    group: 'find',
    q: 'How do I add or upload files?',
    steps: [
      'Open Google Drive with Add in Drive, at the top right.',
      'Put the files in the folder they belong in.',
      'They show here within a couple of minutes. The sync button at the top checks straight away.',
      'Open Review, and give them their type and tags, so search finds them.',
    ],
    keywords: 'upload add new files drive import put sync',
  },
  {
    id: 'file-missing',
    group: 'find',
    q: 'Why can’t I see a file I added in Google Drive?',
    steps: [
      'Press the sync button at the top, and wait for it to finish.',
      'Press the time beside it to see what the last sync brought in.',
      'Check in Google Drive that the file is inside the library’s folder, not next to it.',
      'Look under Review: new files wait there for their type and tags.',
    ],
    keywords: 'missing not showing appear sync drive added upload see find',
  },
  {
    id: 'badges',
    group: 'find',
    q: 'What do the coloured badges on files mean?',
    text: 'They say whether the file is really in Google Drive right now. Green, Available, means it was checked and is there. Every other badge says what is wrong and what to do; they are all explained further down this page.',
    keywords: 'badge badges status available unverified missing mismatch trashed green colour color',
  },

  // ── Sharing ───────────────────────────────────────────────────────────────
  {
    id: 'share-files',
    group: 'share',
    q: 'How do I share files with somebody outside?',
    steps: [
      'Press Share on a file or a folder. For several at once, search on Home and press Share beside the search box.',
      'Under Manage access choose who it is for: anyone with the link, editors who sign in, or only the people you name.',
      'Choose how long it works, and whether files can be downloaded.',
      'Make the link and copy it.',
    ],
    keywords: 'share link send client partner external outside download give',
  },
  {
    id: 'stop-link',
    group: 'share',
    q: 'How do I change or stop a share link?',
    text: 'Open Share links. In the ⋮ menu at the end of the link’s row, Edit changes its files, who it is for and how long it works, without changing its address. Revoke ends it at once.',
    keywords: 'revoke stop cancel end edit change link expire expiry access',
  },

  // ── Deleting ──────────────────────────────────────────────────────────────
  {
    id: 'delete-used',
    group: 'delete',
    q: 'Can I delete a file after it was used in a video?',
    text: 'You can, but a footage file’s usage goes with it, because usage belongs to the file. The finished video can be deleted: the files it used keep their counts. Keep the timeline export — it is tiny, and deleting it uncounts that version.',
    note: 'To save space, start under Edit timelines → Most used to see what matters, and delete finished videos you keep somewhere else.',
    keywords: 'delete remove used file save space storage source footage usage',
  },
  {
    id: 'delete-restore',
    group: 'delete',
    q: 'Can I get a deleted file back?',
    text: 'Yes, for 30 days. Delete moves a file to the Google Drive bin; open it and press Restore from the Drive bin, or restore it in Google Drive. Purge is different: it destroys the file at once and cannot be undone, so only an Admin can do it, after typing the file’s name.',
    keywords: 'restore recover undo deleted bin trash purge back 30 days',
  },
  {
    id: 'free-space',
    group: 'delete',
    q: 'I deleted files. Why is there no more space?',
    text: 'Files in the bin still take up space in Google Drive until the bin is emptied, or for 30 days. Empty it from the Duplicates page or in Google Drive. After that they cannot come back.',
    keywords: 'space storage quota full bin empty free delete duplicates',
  },
];

export const faqById = (id: string | null | undefined) => FAQ.find((f) => f.id === id) ?? null;
/** The steps for each editing app, in the order they are offered. */
export const EXPORT_APPS = FAQ.filter((f) => f.app);

// ── Finding an answer ───────────────────────────────────────────────────────

const STOP = new Set(('a an and any are as at be been but by can cant could did do does dont for from get give go got had has have '
  + 'how i if in into is it its let lets like me my need no not of off on one or our out please should so some tell that the their '
  + 'them then there these they this those to us use want was way we were what when where which who whom whose why will with would '
  + 'you your about after again all also am im u r ya ka ki ke kaise kya hai').split(' '));
// On their own these are searches for files, not questions.
const EVERYDAY = new Set(('video videos audio image images picture pictures photo photos music song songs file files folder folders '
  + 'artist artists event events tag tags name final version versions edit edits master reel reels teaser promo link links guide new '
  + 'back day days light green phone apple mobile list tool number type search find send wrong change changed').split(' '));

const QUESTION_START = /^(how|what|whats|why|where|when|which|who|can|cant|cannot|could|do|does|did|is|are|should|will|explain|help)\b/i;

/** "how do I…", "why is…", "…?" — somebody asking, rather than naming a file. */
export const looksLikeQuestion = (text: string) => {
  const t = text.trim().replace(/[’']/g, '');
  return t.length >= 6 && (/\?\s*$/.test(t) || (QUESTION_START.test(t) && /\s/.test(t)) || /\bhow (to|do|can)\b/i.test(t));
};

const words = (text: string) => text.toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9]+/).filter(Boolean);

/** Small typing slips: "edport", "timelein". */
function near(a: string, b: string) {
  const most = a.length >= 8 ? 2 : a.length >= 5 ? 1 : 0;
  if (!most || Math.abs(a.length - b.length) > most) return false;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length] <= most;
}

const INDEX = FAQ.map((item) => ({
  item,
  title: new Set(words(`${item.q} ${item.app ?? ''}`).filter((w) => !STOP.has(w))),
  strong: new Set(words(`${item.q} ${item.keywords ?? ''} ${item.app ?? ''}`).filter((w) => !STOP.has(w))),
  weak: new Set(words(`${item.text ?? ''} ${(item.steps ?? []).join(' ')} ${item.note ?? ''}`).filter((w) => !STOP.has(w))),
}));

/** How well one typed word fits an answer: 1 is in its question, less is a keyword, a guess or the body. */
function fit(token: string, entry: (typeof INDEX)[number], loose: boolean): number {
  if (entry.title.has(token)) return 1;
  if (entry.strong.has(token)) return 0.92;
  if (token.length >= 4) {
    for (const w of entry.strong) if (w.startsWith(token) || (w.length >= 4 && token.startsWith(w))) return 0.88;
  }
  if (loose) for (const w of entry.strong) if (near(token, w)) return 0.75;
  return loose && entry.weak.has(token) ? 0.35 : 0;
}

/**
 * The answers to what was typed, best first. A question may have a word that
 * fits nothing; a plain search is answered only when every word of it does, so
 * looking for files does not bring up help nobody asked for.
 */
export function findAnswers(text: string, limit = 3): FaqItem[] {
  const asking = looksLikeQuestion(text);
  const tokens = [...new Set(words(text))].filter((w) => !STOP.has(w) && w.length > 1);
  if (!tokens.length || (!asking && !tokens.some((t) => !EVERYDAY.has(t) && t.length >= 3))) return [];

  const fits = INDEX.map((entry) => tokens.map((t) => fit(t, entry, asking)));
  // A word few answers have says more about which one is wanted: "premiere" over "timeline".
  const weight = tokens.map((_, i) => Math.log(1 + INDEX.length / (1 + fits.filter((f) => f[i] > 0.35).length)));
  const whole = weight.reduce((n, w) => n + w, 0);

  return INDEX
    .map((entry, n) => ({
      item: entry.item,
      score: fits[n].reduce((sum, f, i) => sum + f * weight[i], 0) / whole,
      strong: fits[n].filter((f) => f > 0.35).length,
      n,
    }))
    .filter((r) => (asking ? r.strong > 0 && r.score >= 0.5 : r.strong === tokens.length && r.score >= 0.85))
    .sort((a, b) => b.score - a.score || a.n - b.n)
    .filter((r, _, all) => r.score >= all[0].score * 0.7)
    .slice(0, limit)
    .map((r) => r.item);
}

// ── Passing an answer on ────────────────────────────────────────────────────

/** An answer as plain text, for a chat or an email. */
export const faqAsText = (item: FaqItem) => [
  item.q,
  item.text,
  item.steps?.map((s, i) => `${i + 1}. ${s}`).join('\n'),
  item.note && `Note: ${item.note}`,
].filter(Boolean).join('\n');

/** The whole export guide as plain text: the general steps, the rules, then each app. */
export const editorGuideAsText = () => [
  ...FAQ.filter((f) => f.group === 'export' && !f.app),
  ...EXPORT_APPS,
].map(faqAsText).join('\n\n');

/** The guide's own page, which opens without signing in. Straight to one app's steps when given one. */
export const editorGuideUrl = (id?: string) => `${window.location.origin}${window.location.pathname}#/editor-guide${id ? `?app=${id}` : ''}`;
