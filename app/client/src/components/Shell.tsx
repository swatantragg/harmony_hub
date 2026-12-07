import { useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Home, Search, Users, Disc3, Share2, ShieldCheck, ScrollText,
  UserCog, HelpCircle, Bell, LogOut, Menu, Command, RotateCcw, Folder, Copy, UserCircle2,
  RefreshCw, Tags, Inbox, ExternalLink, X, History, Pin, PinOff, Sun, Moon, Monitor, CalendarDays,
} from 'lucide-react';
import { Brandmark, useClickOutside, useToast } from './ui';
import { useTheme, type ThemePref } from '../app/theme';
import { CommandPalette } from './CommandPalette';
import { Tour } from './Tour';
import { useSession, tour } from '../app/session';
import { api } from '../lib/api';
import { initials, relative } from '../lib/format';
import { BUILD_TAG } from '../lib/version';
import { syncStatus, useDriveSync, useSyncOnFocus, useSyncStore } from '../lib/sync';
import { pluralise } from '../lib/format';
import { SyncDock } from './SyncDock';
import { SyncHistoryPanel } from './SyncHistory';
import type { ReviewCounts } from '../lib/types';
import { InfoTip } from './InfoTip';

interface NavEntry { to: string; label: string; icon: typeof Home; perm?: string; end?: boolean }

const PRIMARY: NavEntry[] = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/review', label: 'Review', icon: Inbox },
  { to: '/folders', label: 'Folders', icon: Folder },
  { to: '/shares', label: 'Share links', icon: Share2, perm: 'share:create' },
];
const LIBRARY: NavEntry[] = [
  { to: '/artists', label: 'Artists', icon: Users },
  { to: '/songs', label: 'Songs', icon: Disc3 },
  { to: '/events', label: 'Events', icon: CalendarDays },
  { to: '/dedupe', label: 'Duplicates', icon: Copy },
];
const ADMIN: NavEntry[] = [
  { to: '/admin/storage', label: 'Storage health', icon: ShieldCheck, perm: 'admin:storage' },
  { to: '/admin/tags', label: 'Manage tags', icon: Tags, perm: 'catalogue:edit' },
  { to: '/admin/activity', label: 'Activity log', icon: ScrollText, perm: 'admin:activity' },
  { to: '/admin/users', label: 'People', icon: UserCog, perm: 'admin:users' },
];

export function Shell() {
  const { user, logout, can } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const nav = useAutoNav();
  const [showTour, setShowTour] = useState(!tour.done());
  // Files are added in Google Drive, and have no catalogue row until a sync
  // makes one — until then the library cannot show them. The server syncs on a
  // timer and lazily behind library reads; this is the same pass on demand, plus
  // a silent one whenever the tab is brought back to the front. Every sync
  // button shares one run, and the popup in the corner says how it is going.
  const sync = useDriveSync();
  useSyncOnFocus();

  // When the library last caught up with Drive — whoever or whatever ran it.
  const { data: driveSync } = useQuery({
    queryKey: ['drive-sync'],
    queryFn: syncStatus,
    refetchInterval: 30_000,
  });
  const historyOpen = useSyncStore((s) => s.historyOpen);
  const openHistory = useSyncStore((s) => s.openHistory);
  const historyRef = useClickOutside<HTMLDivElement>(() => { if (historyOpen) openHistory(false); });
  const lastSynced = driveSync?.lastSyncedAt ?? sync.lastSyncedAt;
  // Re-render once a minute so "2 min ago" keeps moving.
  const [, tick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => tick((n) => n + 1), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // What the sync added or changed that nobody has looked at. Polled, because
  // the server's own timer brings things in while nobody is pressing anything.
  const { data: pending } = useQuery({
    queryKey: ['review-count'],
    queryFn: () => api<ReviewCounts & { driveUrl: string | null }>('/review/count'),
    refetchInterval: 60_000,
  });
  const waiting = pending?.total ?? 0;

  useEffect(() => { setNavOpen(false); nav.settle(); }, [location.pathname]);

  useEffect(() => {
    if (!navOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setNavOpen(false); };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [navOpen]);

  const { data: notifications } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api<NotificationFeed>('/notifications'),
    refetchInterval: 20_000,
  });

  const { data: health } = useQuery({
    queryKey: ['health-nav'],
    queryFn: () => api<{ counts: { openFindings: number } }>('/dashboard'),
    enabled: can('admin:storage'),
    refetchInterval: 60_000,
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = ['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPaletteOpen(true); return; }
      if (typing) return;
      if (e.key === '/') { e.preventDefault(); setPaletteOpen(true); }
      if (e.key === '?') { e.preventDefault(); navigate('/help'); }
      if (e.key === 'r' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); navigate('/review'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, can]);

  const item = (entry: NavEntry) => {
    if (entry.perm && !can(entry.perm)) return null;
    const Icon = entry.icon;
    const findings = entry.to === '/admin/storage' ? health?.counts.openFindings ?? 0 : 0;
    const badge = entry.to === '/review' ? waiting : 0;
    return (
      <NavLink
        key={entry.to}
        to={entry.to}
        end={entry.end}
        className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
        onClick={() => setNavOpen(false)}
      >
        <Icon size={17} />
        <span className="nav-text">{entry.label}</span>
        {findings > 0 && <span className="badge-count">{findings}</span>}
        {badge > 0 && <span className="badge-count neutral">{badge}</span>}
        {/* The counts do not fit the narrow bar; a dot says there is one. */}
        {(findings > 0 || badge > 0) && <span className={`nav-dot ${findings > 0 ? 'danger' : ''}`} aria-hidden />}
      </NavLink>
    );
  };

  return (
    <div className={`shell ${nav.pinned ? 'nav-pinned' : ''}`}>
      {navOpen && <div className="sidebar-scrim" onClick={() => setNavOpen(false)} aria-hidden />}
      {/* On a wide screen the sidebar is a narrow bar of icons that opens
          while the pointer is over it, and closes again by itself — after a
          page is picked, or when the pointer leaves. The pin keeps it open,
          and that choice is remembered on this device. On a narrow screen it
          is the drawer behind the menu button, as before. */}
      <aside
        className={`sidebar ${navOpen ? 'open' : ''} ${nav.expanded ? 'expanded' : ''}`}
        data-tour="nav"
        onMouseEnter={nav.enter}
        onMouseLeave={nav.leave}
      >
        <div className="sidebar-brand">
          <Brandmark />
          <button
            type="button"
            className="btn btn-ghost btn-icon nav-pin"
            onClick={nav.togglePinned}
            aria-pressed={nav.pinned}
            aria-label={nav.pinned ? 'Unlock the sidebar — let it close by itself' : 'Lock the sidebar open'}
            title={nav.pinned ? 'Unlock: let the sidebar close by itself' : 'Lock the sidebar open'}
          >
            {nav.pinned ? <PinOff size={16} /> : <Pin size={16} />}
          </button>
        </div>

        <nav className="sidebar-nav">
          <div className="nav-group">{PRIMARY.map(item)}</div>
          <div className="nav-group">
            <div className="nav-group-label eyebrow">Library</div>
            {LIBRARY.map(item)}
          </div>
          {(can('admin:storage') || can('admin:activity') || can('admin:users')) && (
            <div className="nav-group">
              <div className="nav-group-label eyebrow">Administration</div>
              {ADMIN.map(item)}
            </div>
          )}
          <div className="nav-group">
            <div className="nav-group-label eyebrow">Getting started</div>
            <NavLink to="/help" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`} data-tour="help" onClick={() => setNavOpen(false)}>
              <HelpCircle size={17} />
              <span className="nav-text">How GCloud works</span>
            </NavLink>
          </div>
        </nav>

        <div className="sidebar-foot">
          {/* The version, just above whoever is signed in. */}
          <div className="build-tag" title={`GCloud ${BUILD_TAG}`}>{BUILD_TAG}</div>
          <UserMenu
            name={user?.name ?? ''}
            role={user?.role ?? ''}
            onOpenChange={nav.hold}
            onLogout={async () => { await logout(); navigate('/login'); }}
          />
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <button className="btn btn-ghost btn-icon topbar-menu" onClick={() => setNavOpen((v) => !v)} aria-label="Toggle navigation">
            <Menu size={18} />
          </button>

          <button
            className="searchbar grow topbar-search"
            data-tour="search"
            onClick={() => setPaletteOpen(true)}
          >
            <Search size={17} color="var(--ink-3)" />
            <span className="grow t-small truncate" style={{ fontWeight: 400, textAlign: 'left' }}>Search files, songs, artists…</span>
            <span className="kbd"><Command size={9} style={{ verticalAlign: -1 }} /> K</span>
          </button>

          <div className="grow" />

          {/* A large Drive takes a while to read. The spinner alone cannot say
              whether it is working or stuck, so the seconds are shown climbing —
              here and in the popup in the corner. Never disabled: pressed while a
              sync is already going (a silent one, or one from another screen),
              it joins that run and shows the popup instead of doing nothing. */}
          <div className="sync-control" ref={historyRef}>
            <button
              className={`btn btn-ghost ${sync.isPending ? 'btn-sm' : 'btn-icon'}`}
              onClick={() => sync.mutate(false)}
              title={
                sync.isPending
                  ? `Reading Google Drive — ${sync.elapsed} so far`
                  : lastSynced
                    ? `Last synced ${relative(lastSynced)}. Click to sync now.`
                    : 'Sync with Google Drive now'
              }
              aria-label={sync.isPending ? `Syncing with Google Drive, ${sync.elapsed} elapsed` : 'Sync with Google Drive now'}
            >
              <RefreshCw size={17} className={sync.isPending ? 'spin' : undefined} />
              {sync.isPending && (
                <span className="sync-elapsed" style={{ fontVariantNumeric: 'tabular-nums' }}>{sync.elapsed}</span>
              )}
            </button>
            <button
              className={`btn btn-ghost btn-sm sync-last ${historyOpen ? 'on' : ''}`}
              onClick={() => openHistory(!historyOpen)}
              aria-expanded={historyOpen}
              aria-label={lastSynced ? `Last synced ${relative(lastSynced)} — show the sync history` : 'Show the sync history'}
              title="What each sync brought in from Google Drive"
            >
              <History size={15} />
              <span className="hide-on-phone">
                {sync.isPending ? 'Syncing…' : lastSynced ? `Synced ${relative(lastSynced)}` : 'Sync history'}
              </span>
            </button>
            <SyncHistoryPanel status={driveSync} />
          </div>

          <NotificationBell
            feed={notifications}
            onNavigate={(to) => navigate(to)}
          />

          {pending?.driveUrl && (
            <a
              className="btn btn-primary topbar-drive"
              data-tour="drive"
              href={pending.driveUrl}
              target="_blank"
              rel="noreferrer"
              title="Files are added in Google Drive. They appear here within a couple of minutes."
              aria-label="Open Google Drive to add files"
            >
              <ExternalLink size={16} />
              <span className="hide-on-phone">Add in Drive</span>
            </a>
          )}
        </header>

        <ReviewPrompt counts={pending} hidden={location.pathname === '/review' || !can('asset:edit')} onOpen={() => navigate('/review')} />

        <Outlet />
      </div>

      <SyncDock />

      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} />}
      {showTour && <Tour onDone={() => { setShowTour(false); toast({ kind: 'ok', title: 'You are set up', body: 'Press ⌘K any time, or open “How GCloud works” from the sidebar.' }); }} />}
    </div>
  );
}

const ACK_KEY = 'gcloud.review-ack';
const readAck = () => { try { return Number(localStorage.getItem(ACK_KEY) ?? 0) || 0; } catch { return 0; } };
const writeAck = (n: number) => { try { localStorage.setItem(ACK_KEY, String(n)); } catch { /* private mode */ } };

/**
 * Asks, on every screen, for somebody to look at what changed in Google Drive.
 *
 * The sync follows Drive by itself, but it cannot choose a file's type or tags,
 * and those are what search runs on. "Later" quiets it until something else
 * arrives; reviewing things lowers the count and it goes by itself.
 */
function ReviewPrompt({
  counts, hidden, onOpen,
}: { counts: ReviewCounts | undefined; hidden: boolean; onOpen: () => void }) {
  const [ack, setAck] = useState(readAck);
  const total = counts?.total ?? 0;

  // Fewer waiting than were acknowledged: somebody reviewed some. Anything that
  // arrives from here on is news again.
  useEffect(() => {
    if (counts && total < ack) { setAck(total); writeAck(total); }
  }, [counts, total, ack]);

  if (hidden || !counts || total === 0 || total <= ack) return null;

  const fresh = counts.newFiles + counts.newFolders;
  const changed = counts.changedFiles + counts.changedFolders;
  const said = [
    fresh ? `${pluralise(fresh, 'new item')} added` : null,
    changed ? `${pluralise(changed, 'item')} renamed, moved or replaced` : null,
  ].filter(Boolean).join(' and ');

  return (
    <div className="note indigo review-prompt" role="status">
      <Inbox size={15} />
      <div className="grow">
        <b>Google Drive: {said}.</b>{' '}
        <InfoTip label="Why review these" className="sm" size={12}>
          <p>Check their type and tags so search keeps finding them.</p>
        </InfoTip>
      </div>
      <div className="row-tight" style={{ flexWrap: 'wrap' }}>
        <button className="btn btn-primary btn-sm" onClick={onOpen}>Review now</button>
        <button
          className="btn btn-ghost btn-sm"
          onClick={() => { setAck(total); writeAck(total); }}
          aria-label="Remind me later"
        >
          <X size={13} /> Later
        </button>
      </div>
    </div>
  );
}

const PIN_KEY = 'gcloud.nav-pinned';
const readPinned = () => { try { return localStorage.getItem(PIN_KEY) === '1'; } catch { return false; } };
const writePinned = (on: boolean) => { try { localStorage.setItem(PIN_KEY, on ? '1' : '0'); } catch { /* private mode */ } };

/** How long the pointer rests on the bar before it opens, and is away before it closes. */
const OPEN_DELAY = 90;
const CLOSE_DELAY = 260;

/**
 * The sidebar's open and closed, on a wide screen.
 *
 * Closed to a bar of icons unless it is locked open. It opens when the pointer
 * rests on it, and closes when the pointer leaves — or as soon as a page is
 * picked, and then stays closed until the pointer has left, so the click that
 * chose the page does not open it straight back up. It is held open while the
 * profile menu is, because that menu lives inside it.
 */
function useAutoNav() {
  const [pinned, setPinned] = useState(readPinned);
  const [peek, setPeekState] = useState(false);
  const [held, setHeld] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const suppressed = useRef(false);
  const peeking = useRef(false);
  const setPeek = useCallback((on: boolean) => { peeking.current = on; setPeekState(on); }, []);

  const clear = () => { if (timer.current) window.clearTimeout(timer.current); timer.current = undefined; };
  useEffect(() => clear, []);

  const enter = useCallback(() => {
    clear();
    if (suppressed.current) return;
    timer.current = window.setTimeout(() => setPeek(true), OPEN_DELAY);
  }, [setPeek]);
  const leave = useCallback(() => {
    clear();
    suppressed.current = false;
    timer.current = window.setTimeout(() => setPeek(false), CLOSE_DELAY);
  }, [setPeek]);
  /** A page was picked: close now, and stay closed until the pointer leaves. */
  const settle = useCallback(() => {
    clear();
    if (peeking.current) suppressed.current = true;
    setPeek(false);
  }, [setPeek]);
  const togglePinned = useCallback(() => {
    setPinned((on) => { writePinned(!on); return !on; });
    // Unlocked with the pointer still on it: it stays open until the pointer
    // leaves, rather than snapping shut under the cursor.
    setPeek(true);
  }, [setPeek]);
  const hold = useCallback((on: boolean) => setHeld(on), []);

  return { pinned, expanded: pinned || peek || held, enter, leave, settle, togglePinned, hold };
}

const THEMES: { value: ThemePref; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

/** Light, dark or the system's, in the profile menu. */
function ThemeChoice() {
  const { pref, resolved, set } = useTheme();
  return (
    <div className="theme-choice">
      <span className="theme-choice-label">
        Theme
        {pref === 'system' && <span className="t-small"> · {resolved} now</span>}
      </span>
      <div className="seg" role="radiogroup" aria-label="Theme">
        {THEMES.map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={pref === value}
            className={pref === value ? 'on' : ''}
            onClick={() => set(value)}
            title={value === 'system' ? 'Match this device’s setting' : `${label} theme`}
          >
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>
    </div>
  );
}

function UserMenu({
  name, role, onLogout, onOpenChange,
}: { name: string; role: string; onLogout: () => void; onOpenChange?: (open: boolean) => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { onOpenChange?.(open); }, [open, onOpenChange]);
  const ref = useClickOutside<HTMLDivElement>(() => setOpen(false));
  const navigate = useNavigate();
  const toast = useToast();

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      {open && (
        <div className="panel user-menu" style={{ position: 'absolute', bottom: 'calc(100% + 8px)', left: 0, right: 0, padding: 6, zIndex: 40 }}>
          <ThemeChoice />
          <button className="nav-item" onClick={() => { navigate('/profile'); setOpen(false); }}>
            <UserCircle2 size={16} /> View profile
          </button>
          <button
            className="nav-item"
            onClick={() => { tour.reset(); toast({ kind: 'info', title: 'Tour reset', body: 'Reload the page to see the walkthrough again.' }); setOpen(false); }}
          >
            <RotateCcw size={16} /> Replay the tour
          </button>
          <button className="nav-item" onClick={() => { navigate('/help'); setOpen(false); }}>
            <HelpCircle size={16} /> How GCloud works
          </button>
          <button className="nav-item" onClick={onLogout} style={{ color: 'var(--danger)' }}>
            <LogOut size={16} /> Sign out
          </button>
        </div>
      )}
      <button
        className="nav-item user-button"
        onClick={() => setOpen((v) => !v)}
        style={{ padding: 8 }}
        aria-expanded={open}
        aria-label={`${name} — profile, theme and sign out`}
      >
        <span
          style={{
            width: 30, height: 30, borderRadius: 9, background: 'var(--indigo-soft)', color: 'var(--indigo-deep)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14.5, fontWeight: 700, flex: 'none',
          }}
        >
          {initials(name)}
        </span>
        <span className="grow truncate nav-text" style={{ textAlign: 'left' }}>
          <span style={{ display: 'block', fontSize: 15, fontWeight: 600, color: 'var(--ink)' }}>{name}</span>
          <span className="t-small" style={{ fontSize: 13.5 }}>{role}</span>
        </span>
      </button>
    </div>
  );
}

interface NotificationRow {
  _id: string;
  title: string;
  body: string;
  level: string;
  link: string | null;
  category: string;
  createdAt: string;
  read: boolean;
  mine: boolean;
}

interface NotificationFeed {
  data: NotificationRow[];
  unread: number;
  counts: Record<string, number>;
  tabs: { key: string; label: string }[];
}

const DOT: Record<string, string> = {
  danger: 'var(--danger)',
  warn: 'var(--warn, var(--danger))',
  ok: 'var(--ok)',
};

/**
 * The notification panel.
 *
 * Tabs, because the four kinds want different attention and used to be one
 * undifferentiated list: what arrived in the library, what happened to a link
 * of yours, what happened to your account, and what is wrong with storage. The
 * server decides which tabs exist for this person and what goes in them — this
 * only renders what came back.
 */
function NotificationBell({
  feed, onNavigate,
}: {
  feed: NotificationFeed | undefined;
  onNavigate: (to: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('all');
  const ref = useClickOutside<HTMLDivElement>(() => setOpen(false));
  const queryClient = useQueryClient();

  const tabs = feed?.tabs ?? [{ key: 'all', label: 'All' }];
  const counts = feed?.counts ?? {};
  const unread = feed?.unread ?? 0;

  const rows = (feed?.data ?? []).filter((n) => tab === 'all' || n.category === tab);

  const markRead = async (category: string) => {
    const pending = category === 'all' ? unread : (counts[category] ?? 0);
    if (!pending) return;
    await api('/notifications/read', { method: 'POST', body: { category } });
    await queryClient.invalidateQueries({ queryKey: ['notifications'] });
  };

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button
        className="btn btn-ghost btn-icon"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void markRead(tab);
        }}
        aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
        style={{ position: 'relative' }}
      >
        <Bell size={18} />
        {unread > 0 && (
          <span style={{ position: 'absolute', top: 5, right: 5, width: 7, height: 7, borderRadius: '50%', background: 'var(--danger)' }} />
        )}
      </button>
      {open && (
        <div
          className="panel"
          style={{
            position: 'absolute', top: 'calc(100% + 8px)', right: 0, zIndex: 40,
            width: 'min(380px, calc(100vw - 24px))', maxHeight: 'min(480px, 70vh)',
            display: 'flex', flexDirection: 'column',
          }}
        >
          <div className="panel-head"><span className="t-h3">Notifications</span></div>

          <div
            className="row"
            style={{
              gap: 4, padding: '8px 10px', borderBottom: '1px solid var(--edge)',
              overflowX: 'auto', flex: 'none',
            }}
            role="tablist"
          >
            {tabs.map((t) => {
              const n = counts[t.key] ?? 0;
              const active = tab === t.key;
              return (
                <button
                  key={t.key}
                  role="tab"
                  aria-selected={active}
                  className={active ? 'btn btn-secondary' : 'btn btn-ghost'}
                  style={{ padding: '4px 10px', fontSize: 13, whiteSpace: 'nowrap', flex: 'none' }}
                  onClick={() => { setTab(t.key); void markRead(t.key); }}
                >
                  {t.label}
                  {n > 0 && (
                    <span
                      style={{
                        marginLeft: 6, fontSize: 11, fontWeight: 700, lineHeight: 1,
                        padding: '2px 5px', borderRadius: 999,
                        background: 'var(--danger)', color: '#fff',
                      }}
                    >
                      {n}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div style={{ overflowY: 'auto' }}>
            {rows.length === 0 ? (
              <div style={{ padding: 22, textAlign: 'center' }} className="t-small">
                Nothing here.
              </div>
            ) : (
              rows.map((n) => (
                <button
                  key={n._id}
                  className="nav-item"
                  style={{
                    alignItems: 'flex-start', padding: '11px 14px', borderRadius: 0,
                    opacity: n.read ? 0.72 : 1,
                  }}
                  onClick={() => { setOpen(false); onNavigate(n.link || '/'); }}
                >
                  <span
                    style={{
                      width: 7, height: 7, borderRadius: '50%', marginTop: 6, flex: 'none',
                      background: DOT[n.level] ?? 'var(--indigo)',
                    }}
                  />
                  <span className="grow">
                    <span style={{ display: 'block', fontSize: 15, fontWeight: n.read ? 500 : 650, color: 'var(--ink)', whiteSpace: 'normal' }}>
                      {n.title}
                    </span>
                    <span className="t-small" style={{ display: 'block', fontWeight: 400, whiteSpace: 'normal' }}>{n.body}</span>
                    <span className="t-small" style={{ fontSize: 13.5 }}>{relative(n.createdAt)}</span>
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
