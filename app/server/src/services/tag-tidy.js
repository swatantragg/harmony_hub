import { db, allAssets, persist } from '../db.js';
import {
  CONTENT_STAGES, CONTROLLED_TAGS, PRODUCTION_STAGES, RETIRED_TAG_SECTIONS, STAGE_FOR_PRODUCTION_TAG, TAG_SECTIONS,
} from '../catalogue.js';
import { normalise } from './vocabulary.js';
import { isPlaceholderTag } from './placeholder-tags.js';

// ── Tags that should not be on anything any more ────────────────────────────
// Two kinds, tidied at boot:
//
//  • "Imported" and "Adopted": stamped by the Drive sync on everything it
//    adopted, until V6.2.7 stopped it. That release only stopped stamping and
//    stopped offering them, so every row adopted before kept the tag, and it
//    went on showing on rows, in Filters, on Manage tags and in the tags sheet.
//    Nobody chose them; they come off everything, every boot (cheap, and a
//    copy of an old row brought back by a restore is caught too).
//
//  • The tags of a retired section (RETIRED_TAG_SECTIONS): Format / use and
//    Production Stage, taken out in V6.3.1. Once only — the tidy is marked
//    done in the library's meta — so a name somebody types in afterwards as a
//    tag of their own ("Master" under Custom, say) is left alone. Before a
//    Production Stage tag comes off a file with no Content stage, the file's
//    Content stage is set from it: the furthest along, when it has several,
//    as the stage it stands for (Final → Final approved assets).
//
// And a Content stage set to one of those tag names (Raw, Final, …) — offered
// in the dropdown for a moment before it was cut back — becomes the stage the
// name stands for, every boot.
//
// A name moved into a section still in use (on Manage tags) is that section's
// now, and stays. So does a name another section lists.

export const RETIRED_TIDY_MARK = 'tagTidyV631';

const stageRank = new Map(PRODUCTION_STAGES.map((s, i) => [normalise(s), i]));

/** key → the retired section that name was in, for names that should come off. */
function retiredNames() {
  const out = new Map();
  for (const [section, names] of Object.entries(RETIRED_TAG_SECTIONS)) {
    for (const name of names) out.set(normalise(name), section);
  }
  // A tag somebody filed into one of those sections, off the built-in list.
  for (const tag of db.tags) {
    if (Object.hasOwn(RETIRED_TAG_SECTIONS, tag.group)) out.set(normalise(tag.name), tag.group);
  }
  // Moved into a section still in use, or listed by one: that section's now.
  for (const tag of db.tags) {
    if (tag.sectionMovedAt && !Object.hasOwn(RETIRED_TAG_SECTIONS, tag.group)) out.delete(normalise(tag.name));
  }
  for (const section of TAG_SECTIONS) for (const name of CONTROLLED_TAGS[section]) out.delete(normalise(name));
  out.delete('');
  return out;
}

/**
 * Takes the tags above off every file and folder, the files in the bin too.
 * Returns what it did; changes nothing it does not count. Safe to run twice.
 */
export function tidyTags({ retired = true } = {}) {
  const drop = retired ? retiredNames() : new Map();
  const goes = (name) => isPlaceholderTag(name) || drop.has(normalise(name));
  const counts = {
    files: 0, folders: 0, stagesSet: 0, stagesRenamed: 0, placeholders: 0, retiredTags: 0, registryRows: 0, sections: 0,
  };

  const strip = (holder) => {
    const tags = Array.isArray(holder.tags) ? holder.tags : [];
    if (!tags.some(goes)) return false;
    for (const t of tags) {
      if (isPlaceholderTag(t)) counts.placeholders += 1;
      else if (goes(t)) counts.retiredTags += 1;
    }
    holder.tags = tags.filter((t) => !goes(t));
    return true;
  };

  for (const { asset } of allAssets({ includeDeleted: true })) {
    if (retired && !asset.contentStage) {
      // The furthest along of the Production Stage tags it carries.
      let best = null;
      for (const t of asset.tags ?? []) {
        const key = normalise(t);
        if (drop.get(key) !== 'Production Stage' || !stageRank.has(key)) continue;
        if (best == null || stageRank.get(key) > stageRank.get(best)) best = key;
      }
      if (best != null) {
        asset.contentStage = STAGE_FOR_PRODUCTION_TAG[PRODUCTION_STAGES[stageRank.get(best)]];
        counts.stagesSet += 1;
      }
    }
    const stage = asset.contentStage;
    if (stage && !CONTENT_STAGES.includes(stage)) {
      const same = Object.keys(STAGE_FOR_PRODUCTION_TAG).find((n) => normalise(n) === normalise(stage));
      if (same) { asset.contentStage = STAGE_FOR_PRODUCTION_TAG[same]; counts.stagesRenamed += 1; }
    }
    if (strip(asset)) counts.files += 1;
  }
  for (const folder of db.folders) if (strip(folder)) counts.folders += 1;

  // The tag registry: the names themselves, so no picker, sheet or Manage
  // tags screen rebuilds a section out of them.
  const before = db.tags.length;
  db.tags = db.tags.filter((t) => !goes(t.name));
  counts.registryRows = before - db.tags.length;

  // A section somebody added by hand under one of the retired names.
  if (retired) {
    const at = new Date().toISOString();
    for (const s of db.tagSections ?? []) {
      if (!s.deletedAt && Object.hasOwn(RETIRED_TAG_SECTIONS, s.name)) { s.deletedAt = at; counts.sections += 1; }
    }
  }

  const changed = counts.files + counts.folders + counts.registryRows + counts.sections + counts.stagesSet + counts.stagesRenamed > 0;
  if (changed) persist();
  return { changed, ...counts };
}

/** One line for the boot log and the activity log. */
export function describeTidy(r) {
  const parts = [];
  if (r.stagesSet) parts.push(`set the Content stage of ${r.stagesSet} file${r.stagesSet === 1 ? '' : 's'} from a Production Stage tag`);
  if (r.stagesRenamed) parts.push(`moved ${r.stagesRenamed} file${r.stagesRenamed === 1 ? '' : 's'} off a stage the dropdown no longer has, onto the one it stands for`);
  if (r.retiredTags) parts.push(`took ${r.retiredTags} Format / use and Production Stage tag${r.retiredTags === 1 ? '' : 's'} off`);
  if (r.placeholders) parts.push(`took ${r.placeholders} “Imported” / “Adopted” tag${r.placeholders === 1 ? '' : 's'} off`);
  const where = `${r.files} file${r.files === 1 ? '' : 's'} and ${r.folders} folder${r.folders === 1 ? '' : 's'}`;
  return parts.length ? `${parts.join('; ')} — across ${where}` : 'nothing to tidy';
}
