import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './app/queryClient';

import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';

import { Shell } from './components/Shell';
import { PwaDock } from './components/PwaDock';
import { ToastHost } from './components/ui';
import { useSession } from './app/session';
import { initPwa } from './app/pwa';
import { applyStoredThemeEarly, useTheme } from './app/theme';
import { Login } from './features/auth/Login';
import { SetPassword } from './features/auth/SetPassword';
import { Profile } from './features/auth/Profile';
import { Dashboard } from './features/home/Dashboard';
import { ArtistDetail } from './features/artists/Artists';
import { SongDetailPage } from './features/songs/Songs';
import { DirectoryDetail, DirectoryList } from './features/directory/Directory';
import { FolderDetail, FolderList } from './features/folders/Folders';
import { Review } from './features/review/Review';
import { Timelines } from './features/timelines/Timelines';
import { ShareManager } from './features/shares/ShareManager';
import { PublicShare } from './features/share/PublicShare';
import { StorageHealth } from './features/admin/StorageHealth';
import { ManageTags } from './features/admin/ManageTags';
import { Dedupe } from './features/dedupe/Dedupe';
import { ActivityLog } from './features/admin/ActivityLog';
import { Users } from './features/admin/Users';
import { Help } from './features/help/Help';
import { EditorGuide } from './features/help/EditorGuide';

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading } = useSession();
  const location = useLocation();
  if (loading) return <BootSplash />;
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  if (user.mustChangePassword) return <Navigate to="/set-password" replace />;
  return <>{children}</>;
}

function RequirePendingPassword({ children }: { children: React.ReactNode }) {
  const { user, loading } = useSession();
  if (loading) return <BootSplash />;
  if (!user) return <Navigate to="/login" replace />;
  if (!user.mustChangePassword) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function RequirePermission({ permission, children }: { permission: string; children: React.ReactNode }) {
  const can = useSession((s) => s.can);
  if (!can(permission)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function BootSplash() {
  return (
    <div className="plain-page" style={{ display: 'grid', placeItems: 'center' }}>
      <div className="col" style={{ alignItems: 'center', gap: 14 }}>
        <div className="tile lg"><span className="b1" /><span className="b2" /><span className="b3 spark" /><span className="b4" /><span className="b5" /></div>
        <span className="t-small">Loading your library…</span>
      </div>
    </div>
  );
}

function App() {
  const bootstrap = useSession((s) => s.bootstrap);
  const initTheme = useTheme((s) => s.init);
  useEffect(() => { void bootstrap(); }, [bootstrap]);
  useEffect(() => initTheme(), [initTheme]);

  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/set-password" element={<RequirePendingPassword><SetPassword /></RequirePendingPassword>} />
      <Route path="/s/:token" element={<PublicShare />} />
      {/* For editors, who have no account: how to export a timeline. Nothing from the library is on it. */}
      <Route path="/editor-guide" element={<EditorGuide />} />

      <Route element={<RequireAuth><Shell /></RequireAuth>}>
        <Route index element={<Dashboard />} />
        <Route path="search" element={<Navigate to="/" replace />} />
        {/* Artists, Songs and Events list every name in that tag section; a
            name opens everything about it. A release's own page stays at its id. */}
        <Route path="artists" element={<DirectoryList kind="artists" key="artists" />} />
        <Route path="artists/name/:name" element={<DirectoryDetail kind="artists" key="artists" />} />
        <Route path="artists/:id" element={<ArtistDetail />} />
        <Route path="songs" element={<DirectoryList kind="songs" key="songs" />} />
        <Route path="songs/name/:name" element={<DirectoryDetail kind="songs" key="songs" />} />
        <Route path="songs/:id" element={<SongDetailPage />} />
        <Route path="events" element={<DirectoryList kind="events" key="events" />} />
        <Route path="events/name/:name" element={<DirectoryDetail kind="events" key="events" />} />
        <Route path="folders" element={<FolderList />} />
        <Route path="folders/:id" element={<FolderDetail />} />
        {/* Retired in SK-V4.7.0. Kept as a redirect so bookmarks, pinned
            tabs and an installed PWA's history land on Home rather than on a
            blank screen. */}
        <Route path="master-log" element={<Navigate to="/" replace />} />
        <Route path="dedupe" element={<Dedupe />} />
        <Route path="help" element={<Help />} />
        <Route path="profile" element={<Profile />} />
        <Route path="review" element={<Review />} />
        <Route path="timelines" element={<Timelines />} />
        {/* Retired in SK-V6.1.0: files are added in Google Drive and synced in.
            Old bookmarks land on the review list, which links to Drive. */}
        <Route path="upload" element={<Navigate to="/review" replace />} />
        <Route path="shares" element={<RequirePermission permission="share:create"><ShareManager /></RequirePermission>} />
        <Route path="admin/storage" element={<RequirePermission permission="admin:storage"><StorageHealth /></RequirePermission>} />
        <Route path="admin/tags" element={<RequirePermission permission="catalogue:edit"><ManageTags /></RequirePermission>} />
        <Route path="admin/activity" element={<RequirePermission permission="admin:activity"><ActivityLog /></RequirePermission>} />
        <Route path="admin/users" element={<RequirePermission permission="admin:users"><Users /></RequirePermission>} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

applyStoredThemeEarly();

initPwa();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <HashRouter>
        <ToastHost>
          <App />
          <PwaDock />
        </ToastHost>
      </HashRouter>
    </QueryClientProvider>
  </StrictMode>,
);
