import type { ReactNode } from 'react';
import { ExternalLink, Link2 } from 'lucide-react';
import type { RowAction } from '../../components/RowMenu';
import type { Asset } from '../../lib/types';

/** Matches the server's LINKS_MAX (server/src/services/links.js). */
export const LINKS_MAX = 20;

/** What the "i" beside a file's links says, in Edit details and in its ⋮ menu. */
export const LINK_INFO: ReactNode = (
  <p>
    These are the links where this file was uploaded or posted — an Instagram post, a YouTube
    video, a press page. Share one of them when somebody needs to see the file as it went out,
    instead of the file itself. Add or change them in Edit file.
  </p>
);

/** The site a link is on: "instagram.com". */
export function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

/**
 * Why an address typed in Edit details will not be accepted, before Save —
 * the same rules the server applies. Blank is fine: blank rows are dropped.
 */
export function linkProblem(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  if (/\s/.test(text)) return 'A link cannot contain spaces.';
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[a-z0-9.-]+:\d+(\/|$)/i.test(text);
  let url: URL;
  try {
    url = new URL(hasScheme ? text : `https://${text.replace(/^\/+/, '')}`);
  } catch {
    return 'That is not a web address.';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'Only web links (http or https) can be added.';
  if (!url.hostname.includes('.') || url.hostname.endsWith('.')) return 'That is not a web address.';
  if (url.username || url.password) return 'A link cannot carry a user name or password.';
  return null;
}

/** Only ever an http(s) address — never a javascript: or data: one — opened from a menu. */
const safeHref = (url: string) => (/^https?:\/\//i.test(url) ? url : null);

/** A file's links, as entries for its ⋮ menu: a heading with its "i", then one per link. */
export function linkMenuEntries(asset: Asset | null): RowAction[] {
  const links = (asset?.links ?? []).filter((l) => safeHref(l.url));
  if (!links.length) return [];
  return [
    {
      key: 'links-heading',
      label: links.length === 1 ? 'Link' : `Links (${links.length})`,
      heading: true,
      icon: <Link2 size={14} />,
      info: LINK_INFO,
    },
    ...links.map((l, i) => ({
      key: `link-${i}-${l.url}`,
      label: l.label || siteOf(l.url),
      hint: l.label ? siteOf(l.url) : l.url.replace(/^https?:\/\/(www\.)?/i, '').slice(0, 60),
      icon: <ExternalLink size={16} />,
      href: safeHref(l.url) ?? undefined,
    })),
  ];
}
