// ── Links ───────────────────────────────────────────────────────────────────
// Where a file was put up for others to see: the Instagram post, the YouTube
// upload, the press kit page. Typed in Edit details, listed in the file's ⋮
// menu, so whoever needs to share it can pick the right one.
//
// Only web addresses are kept. A link is opened in a new tab from the menu, so
// anything that is not http(s) — javascript:, data:, file: — is refused here,
// not trusted to the browser.

export const LINKS_MAX = 20;
export const LINK_URL_MAX = 2000;
export const LINK_LABEL_MAX = 80;

const CONTROL = /[\x00-\x1F\x7F]/;

/**
 * One address, as somebody typed it, made into an absolute http(s) URL — or a
 * reason it cannot be one. "instagram.com/p/abc" gets https:// in front, the
 * way a browser's address bar would.
 */
export function cleanUrl(input) {
  const text = String(input ?? '').trim();
  if (!text) return { problem: 'A link needs an address.' };
  if (text.length > LINK_URL_MAX) return { problem: `A link is limited to ${LINK_URL_MAX} characters.` };
  if (CONTROL.test(text) || /\s/.test(text)) return { problem: 'A link cannot contain spaces or line breaks.' };

  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(text);
  // "localhost:3000" and "example.com:8080/x" look like a scheme. A scheme is
  // only one if it is followed by "//", or is one of the dangerous ones.
  const looksLikeHostPort = hasScheme && /^[a-z0-9.-]+:\d+(\/|$)/i.test(text);
  const candidate = hasScheme && !looksLikeHostPort ? text : `https://${text.replace(/^\/+/, '')}`;

  let url;
  try {
    url = new URL(candidate);
  } catch {
    return { problem: `“${text.slice(0, 80)}” is not a web address.` };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { problem: 'Only web links (http or https) can be added.' };
  }
  // A place on the web has a dotted name: "instagram" alone is a typo.
  if (!url.hostname.includes('.') || url.hostname.endsWith('.')) {
    return { problem: `“${text.slice(0, 80)}” is not a web address.` };
  }
  if (url.username || url.password) return { problem: 'A link cannot carry a user name or password.' };
  return { value: url.toString() };
}

/** The site a link is on, for a label nobody typed: "instagram.com". */
export function siteOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

/**
 * The links a request sends, checked and cleaned. Each may be a string or
 * { url, label }. Blank rows are dropped, repeats folded into the first. A link
 * that was already on the file keeps when, and by whom, it was added.
 */
export function cleanLinks(input, { previous = [], user = null, now = new Date().toISOString() } = {}) {
  if (input == null) return { value: [] };
  if (!Array.isArray(input)) return { problem: 'links must be a list.' };

  const before = new Map((Array.isArray(previous) ? previous : []).map((l) => [l?.url, l]));
  const out = [];
  const seen = new Set();
  for (const raw of input) {
    const entry = typeof raw === 'string' ? { url: raw } : raw;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return { problem: 'Each link must be an address, or { url, label }.' };
    }
    if (entry.url != null && typeof entry.url !== 'string') return { problem: 'A link’s address must be text.' };
    if (entry.label != null && typeof entry.label !== 'string') return { problem: 'A link’s label must be text.' };
    if (!String(entry.url ?? '').trim() && !String(entry.label ?? '').trim()) continue;

    const url = cleanUrl(entry.url);
    if (url.problem) return url;
    const label = String(entry.label ?? '').replace(/[\x00-\x1F\x7F]/g, ' ').replace(/\s+/g, ' ').trim();
    if (label.length > LINK_LABEL_MAX) return { problem: `A link’s label is limited to ${LINK_LABEL_MAX} characters.` };

    if (seen.has(url.value)) continue;
    seen.add(url.value);
    const had = before.get(url.value);
    out.push({
      url: url.value,
      label,
      addedAt: had?.addedAt ?? now,
      addedBy: had?.addedBy ?? user?.sub ?? null,
      addedByName: had?.addedByName ?? user?.name ?? null,
    });
  }
  if (out.length > LINKS_MAX) return { problem: `A file can carry at most ${LINKS_MAX} links.` };
  return { value: out };
}

/** What search reads of a file's links: the sites and the labels. */
export const linksText = (links) => (Array.isArray(links) ? links : [])
  .map((l) => `${siteOf(l?.url)} ${l?.label ?? ''}`.trim())
  .filter(Boolean)
  .join(' ');
