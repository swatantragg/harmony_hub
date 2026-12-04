import { db } from '../db.js';
import { folderListed } from './listing.js';

/**
 * The folder tree as the library lists it — folders in Drive only — with each
 * folder's chain of ancestors, built once for a whole request.
 *
 * A cycle in the parent links, which a half-finished move can leave behind,
 * ends the walk instead of hanging it. A folder whose parent is not listed is
 * treated as sitting at the top, which is where the folder pages show it.
 */
export function folderPaths() {
  const byId = new Map();
  for (const folder of db.folders) {
    if (!folderListed(folder) || byId.has(folder._id)) continue;
    byId.set(folder._id, folder);
  }

  const children = new Map();
  for (const folder of byId.values()) {
    const parent = folder.parentId && byId.has(folder.parentId) ? folder.parentId : null;
    const list = children.get(parent);
    if (list) list.push(folder);
    else children.set(parent, [folder]);
  }

  const chains = new Map();
  /** The folders from the top of the library down to this one, itself last. */
  const chainOf = (folderId) => {
    if (!folderId || !byId.has(folderId)) return [];
    const cached = chains.get(folderId);
    if (cached) return cached;
    const chain = [];
    const seen = new Set();
    let cursor = folderId;
    while (cursor && byId.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor);
      const folder = byId.get(cursor);
      chain.unshift(folder);
      cursor = folder.parentId;
    }
    chains.set(folderId, chain);
    return chain;
  };

  /** Folder names from the top down to this one. */
  const pathOf = (folderId) => chainOf(folderId).map((f) => f.name);

  /** This folder and every listed folder below it. */
  const subtree = (folderId) => {
    const ids = new Set();
    const queue = [folderId];
    while (queue.length) {
      const id = queue.pop();
      if (ids.has(id)) continue;
      ids.add(id);
      for (const child of children.get(id) ?? []) queue.push(child._id);
    }
    return ids;
  };

  return { byId, chainOf, pathOf, subtree, childrenOf: (id) => children.get(id ?? null) ?? [] };
}
