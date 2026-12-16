/**
 * What shipped, in the order it shipped.
 *
 * Read twice: once by the running app (to tell somebody what changed after a
 * reload), and once by the build (vite.config.ts writes the first entry into
 * dist/version.json so a *running* tab can describe an update it has not
 * loaded yet). Newest first — index 0 is the release being built.
 */
export interface ReleaseNote {
  /** Matches BUILD_TAG for that release. */
  version: string;
  /** ISO date, for display only. */
  date: string;
  headline: string;
  highlights: string[];
}

export const RELEASE_NOTES: ReleaseNote[] = [
  {
    version: 'V6.4.1',
    date: '2026-12-16',
    headline: 'A folder now has the details a file has — content type, content stage, shoot date, language, song — and every file in it starts from them.',
    highlights: [
      'Edit folder, and New folder, have Content type, Content stage, Shoot date, Language and Song beside the tags, as Edit file details does. None is required: what a folder does not say is left to each file.',
      'The files in the folder get them when you save, and so does every file put in it later: moved in here, moved in Google Drive, or added there. The folder’s tags go with them.',
      'Any of them can still be changed on one file with ⋮ → Edit file, and that file keeps its own when the folder is edited again. Edit folder says how many files have a detail of their own, and can replace those too.',
      'A content type only goes to the files it suits: a picture type to pictures, a video type to videos. A file that is already on a release stays on it.',
      'Choose where a folder’s details go: the folder alone, the files in it, or every file in its subfolders as well, now and later. Saving a change to the name or the remarks touches no file.',
      'Moving a file shows what it takes from its new folder before it moves. In Edit file details, choosing another folder fills in that folder’s details, ready to change before you save.',
      'A folder’s page shows what its files start as, and the tags spreadsheet has the content type, stage and shoot date of folders too.',
      'Signing in is safer and steadier. The code for a forgotten password only sets a password. A passcode works once. Wrong passwords count wherever one is asked for, and a locked account says it is locked. Signing in again within a minute takes the passcode already in your inbox, and several tabs opened together no longer sign each other out.',
      'A folder is only deleted once every file in it is out, so a file Google Drive will not move can no longer go into the bin with it. A link’s download limit holds when several people download at the same moment, and a deleted file can no longer be opened through an old link.',
      'Saying that a timeline is an edit of its own leaves the other versions together. Notifications you have read stay read after the server restarts, and a change that could not be saved is saved again by itself.',
    ],
  },
  {
    version: 'V6.4.0',
    date: '2026-12-15',
    headline: 'Edit timelines count which videos, audio and pictures went into each edit, and into each final video. One search box everywhere, which also answers questions.',
    highlights: [
      'Put an editor’s timeline export beside the finished video in Google Drive — Premiere or Final Cut 7 XML, FCPXML from Final Cut Pro or Resolve, an EDL or OpenTimelineIO — and the library reads it after the next sync and says so at the top of every page. A Premiere project, a Resolve project or an AAF is named, with the export to make instead.',
      'Say where a timeline’s files came from with Choose source: the folders they are in, the share link they went out on, or both. No link has to be made first. The likely ones are ticked already, and one that holds fewer than half of the files is questioned before it is attached. A timeline dropped into a shared folder attaches itself.',
      'Every video, audio file and picture has two counts in its window. Usage is the final videos it is in: it goes up when a finished video is set to final, and two versions both set to final are two. Used in edits is every version that used it, final or not. The “i” beside each says so.',
      'Final is the Content stage: choose Final approved or Published with ⋮ → Edit file, on the finished video or on the timeline file, and every video, audio file and picture in that edit gains one Usage. Set as final on Edit timelines does the same, beside the finished video it found or you chose.',
      'Files are found by name and length, or by length alone when the editor renamed one. What the library cannot place can be picked by searching for it, marked From outside (stock footage, music), or left out of the counts.',
      'A video’s or a sound’s window shows the stretches used, solid where final videos use them and light where only edits do. Edit timelines → Most used ranks files and time stamps, for everything or for videos, audio or images alone.',
      'The search box at the top of every page is now the same one as on Home: names as you type, “and” and “or”, files, folders and screens. On Home the two are one search. ⌘K, Ctrl-K or / puts the cursor in it. Both also answer questions: type “how do I export a timeline from Premiere” and the steps come first.',
      'How GCloud works starts with Frequently asked questions, among them how to export a timeline from Premiere Pro, DaVinci Resolve, Final Cut Pro, Avid, VEGAS, Filmora, Kdenlive and CapCut. Copy any answer, or send an editor the link to the export guide, which opens without signing in.',
    ],
  },
  {
    version: 'V6.3.1',
    date: '2026-12-10',
    headline: 'Production Stage is now part of Content stage; Format / use and the leftover “Imported” tags are gone; the version reads V6.3.1.',
    highlights: [
      'The Content stage dropdown in Edit details now also offers In Editing and Edited, which were tags under Production Stage. Its four stages are still there.',
      'Production Stage is no longer a tag section. Every file that carried one of its tags and had no Content stage now has the matching Content stage: Raw → Raw uploaded material, Cleaned / Sorted → Cleaned / sorted material, Approved or Final → Final approved assets, Published / Used → Published / used assets, In Editing and Edited as they are (the furthest along, when a file had more than one). Then the tags came off every file and folder.',
      'Format / use is no longer a tag section either, and Promo, Reel, Teaser, BTS, Master, Demo and Lyric Video came off every file and folder. Edit details now asks only for a Media Format tag, besides Content type, Content stage and Song.',
      'The “Imported” and “Adopted” tags that Google Drive sync used to put on files are gone from every file and folder. V6.2.7 stopped adding them but left them on what already had them, so they still showed on rows, in Filters, on Manage tags and in the tags sheet.',
      'The version no longer starts with SK: this one is V6.3.1, and What’s new lists the earlier ones the same way.',
    ],
  },
  {
    version: 'V6.3.0',
    date: '2026-12-09',
    headline: 'A link can be changed after it is sent — its files and who it is for — and Share sits beside the ⋮ on every file and folder.',
    highlights: [
      'Every link on Share links has an Edit button, and so does the window that shows what a link shares. Change which files are on it, who can open it, how long it works, downloading, the download limit, its name and the note. The address stays the same, so whoever has it sees the change straight away.',
      'Change the files opens the picker with the link’s files already ticked. Untick what should come off, or search for more files and folders to put on. A folder link given files of its own becomes a selection of exactly those.',
      'Who is this link for? is now called Manage access, when making a link and when changing one. Narrowing a link to named people gives each of them a link of their own; taking somebody off withdraws theirs and keeps everybody else’s.',
      'Share is now a button beside the ⋮ on every file and folder — in lists, at the top of a file’s window and at the top of a folder’s page — instead of an entry inside the menu.',
      'On Share links, the table can be scrolled sideways from a bar above it as well as below — the top one stays in view under the search bar while you scroll down — or by holding the right mouse button down and dragging. The Shared column stays fixed on the left while the rest scrolls.',
      'On Share links, Copy, Edit and Revoke are now in a ⋮ menu at the end of each row, as on files and folders, with See what it shares. The ⋮ stays in view on the right however far the table is scrolled.',
      'In the Share picker, the list to pick from is taller. Below it, everything picked is laid out in full: a table of the folders, then a table each for audio, video, images and documents. Scroll down to it, or press See the list. Each table can leave all its files out, or put them back, in one go.',
    ],
  },
  {
    version: 'V6.2.8',
    date: '2026-12-09',
    headline: 'The search box suggests names as you type; Share sends folders and files from a search on one link; the Song field lists every song, and Edit details asks for the details every file needs.',
    highlights: [
      'Typing in the search box on Home suggests the names it could be: an artist, a song, an event or any tag, with how many files each has. “raju sing” offers Raju Singh. Pick one with the mouse, or with ↑ ↓ and Enter.',
      'After and (or +, a comma, &) it suggests the names that are on the same files as what you typed before it, and how many files have both: “Raju Singh and ” offers the artists, songs and events Raju Singh’s files are tagged with. After or (or |) it suggests more of the same kind — other artists, for an artist. Having picked a name, “and…” and “or…” are offered to carry on.',
      'Share, beside the search on Home, opens a picker over 80% of the screen. Tick folders and files from the results — any mix of audio, video, images and documents. Ticking a folder brings every file in it. Everything picked is listed in a table at the bottom, folder by folder and by kind, where any file can be left out or put back. Then choose the usual link options, and get one link to all of it.',
      'The link opens a page listing each folder with its files, then the files picked on their own, with a preview and a download for each and Download everything. What was picked is what is shared: a file added to one of those folders later is not on the link.',
      'On Share links, clicking a link opens what it shares over 80% of the screen: its folders and every file, with its kind, type, size and whether it is in Google Drive now. Selections have a tab of their own.',
      'The Song field in Edit details lists every song on the Songs page — every tag in the Song section and every release — and can be searched. It shows that it is loading while the songs arrive. Choosing a song tags the file with it, so it shows on that song’s page; choosing another swaps the tag.',
      'Edit details now needs Content type, Content stage and Song (No song is an answer), and at least one Media Format, Format / use and Production Stage tag. Those three tag sections are listed first and marked Required; Save says what is still missing and points at it. For a file with no Media Format, it offers the one its type suggests.',
      'A dropdown that is still loading says so, with a spinner, instead of looking empty.',
    ],
  },
  {
    version: 'V6.2.7',
    date: '2026-12-08',
    headline: 'A new tag section that matches one already there asks which you meant; Imported and Adopted are no longer offered as tags.',
    highlights: [
      'Creating a section whose name is close to one that exists — “Format” beside “Format / use”, “Festivals” beside “Festival”, a typo like “Platfrom” — now asks “Did you mean…?” and offers the existing one. Pick it, or choose to add yours as a separate section. The same name, however it is written, offers the existing section. This works both in the tag picker and on Manage tags.',
      'Files and folders found in Google Drive no longer get an “Imported” or “Adopted” tag. The New badge under Review already shows that nobody has looked at them yet. Files that still carry one of these tags keep it, but neither tag is offered as a chip under Custom any more.',
    ],
  },
  {
    version: 'V6.2.6',
    date: '2026-12-07',
    headline: 'Security updates.',
    highlights: [
      'The server and the app run on patched versions of their libraries: Express and the code that reads requests, the MongoDB driver, React Router and the settings checker. Nothing changes in how anything looks or works.',
      'The container image is rebuilt on the newest Alpine packages, with no known high or critical issue left in it.',
    ],
  },
  {
    version: 'V6.2.5',
    date: '2026-12-07',
    headline: 'Click the version number to see what changed.',
    highlights: [
      'The version in the sidebar, above your name, is now a button. It opens What’s new: what this version changed, and every earlier version below it — click one to unfold it. The version on the sign-in page does the same.',
    ],
  },
  {
    version: 'V6.2.4',
    date: '2026-12-07',
    headline: 'Artists, Songs and a new Events page list every name tagged in that section and open everything about it; time stamps warn as soon as a time runs past the end, and can be copied and pasted as a list.',
    highlights: [
      'Artists lists every tag in the Artist section, and every artist in the catalogue, as a list or as blocks: choose with List and Blocks at the top, and the choice is remembered. A tag added to the Artist section shows up there straight away. Sort A to Z, Z to A, or by how many files, filter by name, and tick Only with files to hide names nothing is tagged with yet.',
      'Clicking an artist opens everything about them, the way a search does: the folders first, then the audio, video, images and documents. That is every file tagged with the name, every file inside a folder tagged with it (at any depth), every file on their release, and every file or folder with the name in it as whole words. A search box on the page searches within it, and Filters work there too.',
      'Songs does the same for the Song section, and the new Events page (in the sidebar, under Songs) for the Event section.',
      'Time stamps read the way they are written: Start at : End at - Chapter name. A start or end past the end of the audio or video is said as soon as it is typed, with how long the file is, even when its length was not known before it was played.',
      'Copy all puts every time stamp on the clipboard, one a line as 0:10 : 0:20.5 - Hook, to share. Paste list takes a list in the same form (or “0:00 Intro” lines, as in a YouTube description), shows what it read and any line to fix, and adds them all at once. Pasting one such line into the form fills all three boxes.',
      'Every dropdown lists its choices A to Z (Not set and similar stay at the top, and Add… at the bottom); lists of ways to sort keep their own order.',
      'The tag picker and Manage tags have A–Z and Z–A, which rearranges every section at once and is remembered, and a Search all tags box that searches every section together. The search box in a long section stays, to narrow that section alone.',
      'Fixed: in Firefox, the ⋮ on a file in a list could shrink to nothing and could not be seen.',
    ],
  },
  {
    version: 'V6.2.3',
    date: '2026-12-07',
    headline: 'Tags gain the sections from the Vivek sheet, a file has one Actions menu, previews open faster, files can carry links, and audio and video can be split into time stamps.',
    highlights: [
      'Every tag picker, Manage tags, Filters and the tags Excel sheet have the sections from the Vivek sheet: Media Format, Genre, Folder Tags, Goongoonalo Category, Orientation, Production Stage, Platform, Theme & Context and Festival, with every tag listed there. A tag sits in one section only. Search finds a file by any of those tags, or by the name of the section its tags are in.',
      'Every file in a list has a ⋮ menu: open it in Google Drive, show its Drive folder, rename it, edit its details, share it, move it, download it or delete it.',
      'An open file has one Actions menu at the top right in place of the row of buttons along the bottom. The close button is red, so it is not pressed by mistake, and Escape in a dialog opened from a file closes just that dialog, not the file as well.',
      'Previews open sooner. A file starts loading when the pointer rests on it, a large picture shows a preview-sized copy first (Full size opens the original), and a video shows a still while it loads.',
      'Edit file (what Edit details used to open) takes links: where the file was posted or uploaded to share. Add a link, then Add another link. The links show in the file’s details and in its ⋮ and Actions menus, with an ⓘ that says what they are for. Search finds a file by its links too.',
      'Audio and video have Time stamps: name a chapter, set where it starts and ends (type a time, or press Now at the playing position) and save it. Click a chapter to play just that part; Download cuts that part out as a file of its own, to the frame for video and to the sample for WAV and FLAC.',
    ],
  },
  {
    version: 'V6.2.2',
    date: '2026-12-05',
    headline: 'Files say where they are in their life and when they were shot, folders can be searched, and tags can be filed under new sections.',
    highlights: [
      'Audio and video show how long they play in every file list. Google Drive gives no duration for audio, so the first time a folder is opened a few kilobytes of each file are read to work it out, and the answer is kept; anything still unknown is filled in when the file is played.',
      'Every folder has its own search box. It finds what is in the folder and its subfolders, saying which subfolder each file is in, and below that what matches in other folders, grouped by folder — click one to go there, or a file to go there and open it.',
      'A file’s ⋮ menu has Edit file — its name, content type, content stage, shoot date, language, remarks, song, folder, description and tags in one place, the way Edit folder has a folder’s.',
      'Version is now Content stage: Raw uploaded material, Cleaned / sorted material, Final approved assets or Published / used assets. It shows in the file list and the file’s details, and Filters can pick files by it.',
      'Shoot date: pick the day a file was shot from a calendar. Filters has a Shoot date tab to show only files shot between two days, with Last 7 days, Last 30 days, This month, Last month and This year a click away.',
      'Remarks: an optional note on a file or a folder — who approved it, where it was used, what is still missing. Edit file and Edit folder (and New folder) have it, a folder shows its remarks at the top of its page, and search finds files and folders by them — the search results, a folder’s own search box and the folder list filter alike.',
      'Open in Drive is first in a file’s ⋮ menu and in its details, with Show in Drive folder beside it, which opens the folder the file is actually in.',
      'Adding a tag offers + New section, which every tag picker shows at once, for everybody. Manage tags has New section too, a menu beside each tag to move it to another section, and Delete section for an added one; its tags go back to where they came from.',
      'The tags Excel sheet adds Content type, Content stage, Duration, Size, Shoot date and Remarks columns — remarks for folders as well as files. The tag categories sit under one Tags heading, each in its own light colour, and the Asset name column stays in view while scrolling sideways.',
    ],
  },
  {
    version: 'V6.2.1',
    date: '2026-12-05',
    headline: 'Manage tags says how many tags are in use, and the tags themselves can be downloaded as a list.',
    highlights: [
      'Manage tags counts the tags at the top — how many there are, how many are in use and how many are on nothing — and each section says how many of its tags are in use. In use means on at least one file or folder.',
      'Show the tags In use, Not in use or All; each choice says how many that is. It replaces the “In use only” tick box, and a tag only on folders now counts as in use everywhere, as it already did in the list.',
      'Download Excel on Manage tags now asks what to download. Files with tags is the sheet as before. Tag list is the tags themselves, one row each, with their category, whether they are in use, and how many files and folders carry them — all of them, only those in use or only those not in use, for every category or the ones picked, most used first, A to Z or by category. A second sheet counts each category.',
    ],
  },
  {
    version: 'V6.2.0',
    date: '2026-12-04',
    headline: 'Search shows what a song or event has — and what it is missing — before the files, and every tag can be downloaded as an Excel sheet.',
    highlights: [
      'Search starts with a content inventory: the folders that match, how many audio, video, image and document files were found, and every kind of file — Master Audio, Song Cover, Lyrics and the rest — marked Available or Missing, with how many of them are there. The files follow, a section per kind.',
      'Searching an event or folder name now finds the files in its subfolders too, not only the ones directly inside it.',
      'Manage tags has a Download Excel button: one row per file and folder with its name, file type, Google Drive link, location (Folder 1 > Folder 2 > Folder 3) and a column for each tag category — Artist, Mood, Event and the rest. A new category gets its own column automatically; a cell is empty when there is no tag of that kind. Choose the folder, the order (folder A to Z or Z to A, name, file type), and which file types — mp3 and mp4, say, with or without the folders — and the button says how many rows that comes to.',
      'Every folder’s ⋮ menu has Download tags (Excel), for that folder, its subfolders and all their files.',
      'The sidebar closes to a bar of icons and opens when you point at it, then closes by itself. The pin at its top locks it open, and that is remembered on this device.',
      'The version number now sits in the sidebar, just above your name.',
      'Light, dark or system theme is now chosen from the profile menu at the bottom of the sidebar.',
      'The search box shares its line with everything that acts on the results — By category, Verify in Drive, sorting and Filters — and pages use the whole width of the screen. The shortcut chips under the box are gone: each one is in Filters, and Home no longer repeats the Google Drive reminder shown at the top of every screen.',
      'Fixed: a tag just added looked as though it had not taken, although searching for it found the file. Files in lists now show their tags; a tag added to a section comes first in it instead of behind “Show all”; tags put on files without a section are offered again under Custom; and pressing Enter straight after typing a new tag no longer skips the check for near spellings, which left the tag on the file but in no list.',
      'Filters: every field — tags, artists, folders, types, years and the rest — can be arranged by most files, A to Z or Z to A, and the choice is remembered on this device. Tags come one field per category — Song tags, Artist tags, Event tags, Mood tags and so on — instead of one long mixed list, and any field with more than eight values has its own search box.',
      'Search for several things at once: “Raju Singh and Sonu Nigam” (or + , &) finds the files with both; “Raju Singh + Sonu Nigam + event” the ones with both at an event, its subfolders included; “Raju Singh or Sonu Nigam” (or |) either; and “quotes” an exact phrase. The line under the box says how the search was read, and the “i” beside the title explains it all.',
      'The Artist field in Filters is now the artists the files are tagged with — before, it only knew artists set up on a release, and was usually empty. Pick two artists and choose “All of them” to see only the files with both; “Any of them” is the other way. Artist tags have moved there from the Tags list.',
      'Verify in Drive (it used to say “Verify these”) checks every file on screen in Google Drive right now — still there, not in the bin, the same size and contents — and updates its availability badge. Nothing is downloaded or changed.',
      'Fixed: an “i” explanation could stick out past the right-hand edge of a narrow screen.',
    ],
  },
  {
    version: 'V6.1.1',
    date: '2026-12-02',
    headline: 'The folders match Google Drive exactly, and every folder can be arranged by name, size or number of files.',
    highlights: [
      'Fixed: the library listed more folders and files than Google Drive has. When two copies of the app synced the same library — a laptop and the live site — each added what it found in Drive, so folders and files were listed twice or more. Copies are now combined into one, keeping every tag put on either, and the two can no longer make new ones.',
      'Fixed: folders deleted in Drive, folders that were never in Drive, and folders listed at the top level when Drive has them inside another folder are put right on the first sync after the update. A folder still in Drive that had been taken off the lists here comes back, tags and all.',
      'Files in the Drive bin or deleted from Drive are no longer listed in folders or in search, the same as in Drive. Their tags are kept for the day they come back. To find them, search by status, or open Storage health.',
      'The Folders page shows the top of your Drive as Drive does: its folders, and the files beside them.',
      'Arrange any folder: name A to Z or Z to A, biggest or smallest first, most or fewest files, or most recently updated. Files can be arranged by name, size, date or type. Inside a folder, All lists its folders first and then its files, like Drive. Your choice is remembered on this device.',
      'A folder’s size and number of files now include everything in its subfolders.',
      'A file moved to another folder in Drive is marked “Moved” and listed under Changed on the Review page, even if nobody had reviewed it yet. Tidying up the library, as above, is not marked for review.',
      'The app no longer creates a “Quarantine” folder at the top of your Drive.',
      'Cleaner screens: the explanations under page titles, in boxes and under form fields have moved behind a small “i”. Hover it — or tap it on a phone — to read them; move away, tap elsewhere or press Escape to close. Warnings and errors still show in full.',
      'Folders and files picked up from Drive no longer all say “Found in Google Drive and added automatically.” A description shows only when somebody wrote one.',
    ],
  },
  {
    version: 'V6.1.0',
    date: '2026-12-02',
    headline: 'Files are added in Google Drive now, and the library keeps up with every change made there.',
    highlights: [
      'Uploading from the app is gone. Put files and folders in Google Drive — the website, the desktop app or a phone — and they appear here within a couple of minutes, in the same folders. “Add in Drive” at the top opens it.',
      'Fixed: folders and files rearranged in Google Drive were not followed. A folder moved into a newly made folder stayed where it was, a folder brought in from elsewhere arrived empty, and a file moved into a folder the library had not seen yet was never moved at all. All of these now land where Drive has them on the next pass.',
      'Folders binned, deleted or moved out of the library in Drive leave the folder lists, and their files are marked; put them back in Drive and they return by themselves, tags and all. A file or folder deleted here and restored from the Drive bin comes back too.',
      'New Review page. Everything added in Drive, and everything renamed, moved or replaced there since somebody tagged it, waits there with what changed — check its type, song and tags, or mark it right as it is. A reminder appears on every screen while things are waiting, and everybody is notified.',
      'A file can now be put on a song from Edit details, so files from Drive show on their release and search finds them by song and artist.',
      'Changes are saved before the sync moves on, so a restart mid-sync no longer loses them, and the whole Drive is re-checked every six hours instead of once a day.',
      'Fixed: the sync button at the top did not seem to do anything. It ran a quick check and said nothing unless something had changed, kept quiet when it failed, and could be greyed out by a sync running in the background. Every sync button now shares one run.',
      'Pressing sync — at the top, on Storage health or on Review — shows a popup in the bottom-right corner that stays until the sync is finished: what it is doing, how many folders and files it has read, and for how long; then what changed, or that nothing had.',
      'The top bar says when the library last synced. Click it for the sync history: every sync that brought something in, and every one somebody asked for, with the files and folders it added, renamed, moved or removed.',
      'Sharing, renaming, moving, search, duplicates and storage health work exactly as before.',
    ],
  },
  {
    version: 'V6.0.1',
    date: '2026-10-27',
    headline: 'Opening Duplicates no longer makes the whole app unavailable.',
    highlights: [
      'Fixed: opening Duplicates could make the app say the server was not available, for everybody, for as long as the check ran. Finding similar files compared every file with every other one — about twenty seconds for a library this size, with nothing else answered meanwhile.',
      'Duplicates now opens in about a quarter of a second, and finds exactly the same groups as before.',
    ],
  },
  {
    version: 'V6.0.0',
    date: '2026-10-27',
    headline: 'Folders open instantly, and the crashes caused by the server running out of memory are fixed.',
    highlights: [
      'Fixed: the server could run out of memory and restart, taking everybody’s screen with it. The biggest cause was the folder lists, which went through the whole library once for every folder — at 2,000 folders that took up to 15 seconds a time, and a few people opening Folders at once was enough to bring the server down.',
      'Folders, the folder pickers on the upload screen and in Move, and the “New” folder list now open in a fraction of a second.',
      'The server holds a lot less in memory, all the time — about a fifth less on a library this size — so there is room left over when it is busy.',
      'Files put straight into Google Drive still appear within a couple of minutes. The app no longer re-reads the whole Drive every time it restarts; it asks Drive what changed, and goes through everything once a day, together with the nightly check.',
      'Fixed: a change saved at the exact moment the library was being written to the database could be lost. It is now always saved.',
      'Storage health lists the 500 most serious findings of a run, most serious first, and says how many more there are, so one bad night cannot stop the library from saving.',
      'Finding duplicate videos by their content uses much less memory. It takes longer to run.',
    ],
  },
  {
    version: 'V5.3.0',
    date: '2026-10-05',
    headline: 'Uploading huge files no longer freezes the page — and a single file can now be up to 750 GB.',
    highlights: [
      'Fixed: adding large files (10 GB and up) made the browser say the page was unresponsive. The duplicate check read every byte of every file on the page itself, and started over for each file still being read whenever anything in the queue changed. It now runs in the background, and the page stays usable at any file size.',
      'Upload no longer waits for that check. Press it as soon as the type and tags are chosen; the check fills in meanwhile, and only warns about a duplicate if it finished before the upload started.',
      'A single file can now be up to 750 GB, and an account can send 750 GB a day — Google Drive’s own daily limit. It was 25 GB and 50 GB.',
      'Very large files go up in bigger pieces, so a 150 GB file makes about 1,200 trips to Google instead of 19,200.',
      'A dropped connection waits to come back instead of failing, a connection that stalls for a minute is retried, and closing the tab while an upload is running asks first.',
      'Pause works after leaving the upload screen and coming back, and the speed shown for a resumed upload is the real one.',
    ],
  },
  {
    version: 'V5.2.0',
    date: '2026-09-29',
    headline: 'A folder can hand its tags to the files inside it, and every folder list can be searched.',
    highlights: [
      'Editing a folder asks where its tags go: the folder only, the folder and the files in it, or every file down through its subfolders. Tagging a folder dropped into Drive tags its files in the same step.',
      'Folders has a New button beside its heading. It lights up while folders added straight to Google Drive wait for review and stays grey otherwise; hover or tap to see what it means, press it to open the new folder, or the list of them.',
      'The folder list says when a folder holds files added straight to Drive that nobody has reviewed.',
      'Every folder picker can be searched — each file’s folder on the upload screen, Edit details and Move — with New folder at the top, named after whatever you typed.',
      'The upload queue has Clear queue, and a bar pinned to the bottom of the screen with Upload in it, so a long queue never means scrolling back to the top.',
      '“Show all” under the tags now looks like the button it is, not like one more tag to pick.',
    ],
  },
  {
    version: 'V5.1.0',
    date: '2026-09-29',
    headline: 'Uploading many files shows where they are all going, and anything added straight to Drive is marked New.',
    highlights: [
      '“Apply to every file” now shows what the whole queue shares: the folder they are all going into, spelt out in a line you can check, and the tags every file carries, lit up and listed.',
      'Putting a queue in a folder works like the tags: every folder is a chip, a search box narrows them, and a new folder can be made right there. A folder made by uploading a whole folder shows up already chosen.',
      'Fixed: picking a second tag under “Tag them all” replaced every file’s tags with that one tag. It now adds or removes just the tag you clicked, and leaves each file’s own tags alone.',
      'Fixed: the “Language for all” box could not be typed in, and leaving it cleared every file’s language.',
      'Files and folders put straight into Google Drive carry a New badge until somebody reviews and tags them. Home counts them, and “New from Drive” finds them in search and in Folders.',
      'The empty “Harness folder …” and “Harness tags …” folders in Drive were made by the automated tests, which were using the live Drive. The tests are now cut off from it, and Storage health removes the leftovers in one click.',
    ],
  },
  {
    version: 'V5.0.1',
    date: '2026-09-28',
    headline: 'Text now sizes itself to the device, and nothing needs scrolling sideways.',
    highlights: [
      'Type scales smoothly with the screen instead of stepping down once at 720px \u2014 a 360px phone and a 700px tablet no longer get the same size.',
      'The app now respects the default font size set in your browser or phone, which a fixed size had been overriding. That is why it read as too large on one device and too small on the next.',
      'Nothing scrolls sideways: wide images, long file ids and headings without spaces are all contained.',
      'Tapping a search or text field on an iPhone no longer zooms the page in and leaves it there.',
      'The update notice keeps its dismiss button on screen no matter how long the note is, and its text scrolls instead of the card growing past the top of the screen.',
      'Dialogs use the full width of a phone screen rather than 80% of it.',
      'Menus, the date picker and toasts fit within the narrowest screens.',
    ],
  },
  {
    version: 'V5.0.0',
    date: '2026-09-28',
    headline: 'Tags can now be renamed and deleted across every file at once — and searching is four to seventeen times faster.',
    highlights: [
      'New: Manage tags, under Administration. Every tag by section, with the number of files carrying it beside it. Click one to see those files.',
      'Renaming a tag rewrites it on every file and folder at once, and settles two spellings of one tag into one. Deleting a tag takes it off everything \u2014 no file is deleted, moved or re-uploaded.',
      'Search now answers in 18\u201373ms where it took 259\u2013335ms. The folder lookup behind every result was scanning the whole folder list once per file \u2014 39 million comparisons for one search.',
      'Opening a screen no longer waits up to six seconds for a Drive sync. The sync still runs; the screen arrives first.',
      'The Song, Artist and Event tag lists are rebuilt straight from the content sheets: 133 songs, 98 artists, 12 events. Sixteen song titles carried an invisible character or a stray comma that made them a second tag matching nothing.',
      'Storage health\u2019s space bar now covers the whole allowance \u2014 what is used, then free space as its own labelled slice \u2014 instead of leaving the free space as an unlabelled gap.',
      'Search results can be paged by cursor, so a page no longer repeats or skips files while a Drive sync is changing the catalogue underneath it.',
      'The catalogue is measured rather than guessed: `npm run measure` reports its size, memory and search latency, and Storage health warns before it outgrows the current design.',
    ],
  },
  {
    version: 'V4.8.1',
    date: '2026-09-28',
    headline: 'The Song, Artist and Event tag lists are rebuilt from the content sheets.',
    highlights: [
      'Six song titles carried an invisible trailing comma, which made them a second tag that matched nothing. Ten more carried a hidden character from the spreadsheet. Both are gone.',
      '133 songs, 98 artists and 12 events, generated straight from the sheets in doc/ rather than transcribed.',
      'The tag picker now says when the Song, Artist and Event lists are still loading, or failed to \u2014 before, it quietly showed two sections where there are five.',
    ],
  },
  {
    version: 'V4.8.0',
    date: '2026-09-28',
    headline: 'Search is four to seventeen times faster, and the Drive space bar reads as free space.',
    highlights: [
      'Search now answers in 18\u201373ms where it took 259\u2013335ms \u2014 the folder lookup behind every result was scanning the whole folder list once per file.',
      'Opening a screen no longer waits up to six seconds for a Drive sync. The sync still runs; the screen arrives first.',
      'The bar on Storage health covers the whole allowance: every used slice, then free space as its own labelled slice.',
      'What the library itself takes up is shown again \u2014 it had been missing, so a full Drive could draw as an empty bar.',
      'Bin space is no longer counted twice, and each slice carries its own share of the allowance.',
    ],
  },
  {
    version: 'V4.7.2',
    date: '2026-09-18',
    headline: 'Sign-in fixes: new accounts work straight away, and Google comes back to the right address.',
    highlights: [
      'Somebody added by an administrator can sign in immediately, on whichever instance answers them.',
      'A passcode now reaches every account that exists, rather than only the ones the answering instance had seen.',
      '"Continue with Google" returns to the address people actually visited.',
      'A deployment configured to talk to itself now refuses to start, instead of failing quietly at sign-in.',
    ],
  },
  {
    version: 'V4.7.1',
    date: '2026-09-17',
    headline: 'Songs, artists and events are now tags you pick, not names you retype.',
    highlights: [
      'The tag picker has three new sections — Song, Artist and Event — filled from the Goongoonalo content sheets.',
      'Long sections are searched rather than scrolled, and anything already on the file stays pinned at the front.',
      'The Custom tag box can file a new tag into a section, so it joins that list for everyone instead of standing alone.',
    ],
  },
  {
    version: 'V4.7.0',
    date: '2026-09-16',
    headline: 'Links that never lapse, results grouped by kind, and updates that announce themselves.',
    highlights: [
      'Share links can now be set to never expire — and revoking one is still instant, everywhere.',
      'Search groups its results: songs and audio first, then videos, images, documents and anything else.',
      'Folders, songs, share links, duplicates and people are all paged now, with a rows-per-page picker.',
      'The app tells you when a new version is live, says what changed, and reloads on one press.',
      'The master log has been retired — search and the folder views cover it.',
    ],
  },
];

export const CURRENT_RELEASE: ReleaseNote | null = RELEASE_NOTES[0] ?? null;

export const releaseFor = (version: string): ReleaseNote | null =>
  RELEASE_NOTES.find((r) => r.version === version) ?? null;
