import {
  CalendarDays, Clapperboard, Copy, Disc3, Folder, HelpCircle, Home, Inbox, ScrollText, Share2, ShieldCheck, Tags, UserCog, Users,
} from 'lucide-react';

/** The screens a search can jump to, with the other words people use for each. */
export const DESTINATIONS: { to: string; label: string; also: string; icon: typeof Home; perm?: string }[] = [
  { to: '/', label: 'Home', also: 'dashboard start library', icon: Home },
  { to: '/review', label: 'Review', also: 'new files changed check inbox', icon: Inbox },
  { to: '/timelines', label: 'Edit timelines', also: 'usage most used edits final videos', icon: Clapperboard },
  { to: '/folders', label: 'Folders', also: '', icon: Folder },
  { to: '/shares', label: 'Share links', also: 'sharing revoke', icon: Share2, perm: 'share:create' },
  { to: '/artists', label: 'Artists', also: 'singers', icon: Users },
  { to: '/songs', label: 'Songs', also: 'releases', icon: Disc3 },
  { to: '/events', label: 'Events', also: 'shows', icon: CalendarDays },
  { to: '/dedupe', label: 'Duplicates', also: 'copies dedupe bin', icon: Copy },
  { to: '/admin/storage', label: 'Storage health', also: 'space drive quota', icon: ShieldCheck, perm: 'admin:storage' },
  { to: '/admin/tags', label: 'Manage tags', also: 'sections', icon: Tags, perm: 'catalogue:edit' },
  { to: '/admin/activity', label: 'Activity log', also: 'history audit', icon: ScrollText, perm: 'admin:activity' },
  { to: '/admin/users', label: 'People', also: 'users accounts roles', icon: UserCog, perm: 'admin:users' },
  { to: '/help', label: 'How GCloud works', also: 'help questions faq guide', icon: HelpCircle },
];

/** The screens whose name, or another word for it, starts with what was typed. */
export function screensFor(text: string, can: (permission: string) => boolean, limit = 3) {
  const t = text.trim().toLowerCase();
  if (t.length < 2) return [];
  const starts = (words: string) => words.toLowerCase().split(/\s+/).some((w) => w.startsWith(t));
  return DESTINATIONS
    .filter((d) => (!d.perm || can(d.perm)) && (d.label.toLowerCase().startsWith(t) || starts(d.label) || starts(d.also)))
    .slice(0, limit);
}
