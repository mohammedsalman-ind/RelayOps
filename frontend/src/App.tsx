import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { toast, Toaster } from 'react-hot-toast';
import { AppShell } from './new-ui/AppShell';
import Auth, { organizationHomePath } from './new-ui/screens/onboarding/auth';
import Welcome from './new-ui/screens/onboarding/welcome';
import Today from './new-ui/screens/tabs/today';
import Tasks from './new-ui/screens/tabs/tasks';
import Calendar from './new-ui/screens/tabs/calendar';
import Jerry from './new-ui/screens/tabs/jerry';
import GraftcodeCenter from './new-ui/screens/GraftcodeCenter';
import More from './new-ui/screens/tabs/more';
import Focus from './new-ui/screens/focus';
import Insights from './new-ui/screens/insights';
import Board from './new-ui/screens/board/id';
import { MeetingScreen, ProfileScreen } from './new-ui/screens/extra';
import { useAuthStore } from './store/authStore';
import { JoinWorkspace, WorkspaceApp, WorkspacePicker } from './new-ui/screens/workspaces/WorkspaceApp';
import { WorkspaceEntry, workspaceChooserPath } from './new-ui/screens/workspaces/WorkspaceEntry';

function RequireAuth() {
  const { isAuthenticated, isLoading } = useAuthStore();
  if (isLoading) return <div className="flow-loading" role="status">Loading RelayOps…</div>;
  return isAuthenticated ? <Outlet /> : <Navigate to="/login" replace />;
}

function AuthPage({ mode }: { mode: 'create' | 'login' }) {
  const authenticated = useAuthStore((state) => state.isAuthenticated);
  return authenticated ? <Navigate to={organizationHomePath} replace /> : <Auth initialMode={mode} />;
}

function AppRoutes() {
  const checkAuth = useAuthStore((state) => state.checkAuth);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    void checkAuth().finally(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, [checkAuth]);

  useEffect(() => {
    const onError = (event: Event) => {
      const message = (event as CustomEvent<string>).detail;
      if (message) toast.error(message);
    };
    window.addEventListener('flowtask:error', onError);
    return () => window.removeEventListener('flowtask:error', onError);
  }, []);

  if (!ready) return <div className="flow-loading" role="status">Loading RelayOps…</div>;

  return (
    <>
      <Routes>
        <Route path="/" element={isAuthenticated ? <Navigate to={organizationHomePath} replace /> : <Welcome />} />
        <Route path="/welcome" element={<Navigate to="/" replace />} />
        <Route path="/intro" element={<Navigate to="/" replace />} />
        <Route path="/login" element={<AuthPage mode="login" />} />
        <Route path="/register" element={<AuthPage mode="create" />} />
        <Route path="/join/:token" element={<JoinWorkspace />} />
        <Route element={<RequireAuth />}>
          <Route path={workspaceChooserPath} element={<WorkspaceEntry />} />
          <Route path="/workspaces" element={<WorkspacePicker />} />
          <Route path="/workspaces/:org/:section?/:meetingId?" element={<WorkspaceApp />} />
          <Route element={<AppShell />}>
            <Route path="/today" element={<Today />} />
            <Route path="/tasks" element={<Tasks />} />
            <Route path="/calendar" element={<Calendar />} />
            <Route path="/jerry" element={<Jerry />} />
            <Route path="/graftcode" element={<GraftcodeCenter />} />
            <Route path="/more" element={<More />} />
            <Route path="/focus" element={<Focus />} />
            <Route path="/insights" element={<Insights />} />
            <Route path="/board/:id" element={<Board />} />
            <Route path="/meetings" element={<MeetingScreen />} />
            <Route path="/profile" element={<ProfileScreen />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toaster position="top-right" toastOptions={{ duration: 4000 }} />
    </>
  );
}

export function App() {
  return <BrowserRouter><AppRoutes /></BrowserRouter>;
}

export default App;
