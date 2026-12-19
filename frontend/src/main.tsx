import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './lib/auth';
import { ApiError } from './lib/api';
import { Layout } from './components/Layout';
import { Loading } from './components/common';
const AuthPage = lazy(() => import('./pages/Auth').then((m) => ({ default: m.AuthPage })));
import './styles.css';
const CompanyAccess = lazy(() =>
  import('./pages/Company').then((m) => ({ default: m.CompanyAccess })),
);
const CompanySettings = lazy(() =>
  import('./pages/Company').then((m) => ({ default: m.CompanySettings })),
);
const History = lazy(() => import('./pages/History').then((m) => ({ default: m.History })));
const Limits = lazy(() => import('./pages/Limits').then((m) => ({ default: m.Limits })));

const Compare = lazy(() => import('./pages/Compare'));
const Report = lazy(() => import('./pages/Report'));
const Dashboard = lazy(() => import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })));
const Employees = lazy(() => import('./pages/Employees').then((m) => ({ default: m.Employees })));
const EmployeeDetails = lazy(() =>
  import('./pages/Employees').then((m) => ({ default: m.EmployeeDetails })),
);
const Models = lazy(() => import('./pages/Providers').then((m) => ({ default: m.Models })));
const Providers = lazy(() => import('./pages/Providers').then((m) => ({ default: m.Providers })));
const Analytics = lazy(() => import('./pages/Analytics').then((m) => ({ default: m.Analytics })));
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })));
const ChatPage = lazy(() => import('./pages/Chat').then((m) => ({ default: m.ChatPage })));
const Assistants = lazy(() =>
  import('./pages/Assistants').then((m) => ({ default: m.Assistants })),
);
const Knowledge = lazy(() => import('./pages/Knowledge').then((m) => ({ default: m.Knowledge })));
const Teams = lazy(() => import('./pages/Teams').then((m) => ({ default: m.Teams })));
const Budgets = lazy(() => import('./pages/Budgets').then((m) => ({ default: m.Budgets })));
const Audit = lazy(() => import('./pages/Activity').then((m) => ({ default: m.Audit })));
const Notifications = lazy(() =>
  import('./pages/Activity').then((m) => ({ default: m.Notifications })),
);
const Recovery = lazy(() => import('./pages/Recovery').then((m) => ({ default: m.Recovery })));
const theme = localStorage.getItem('theme') || 'system';
document.documentElement.classList.toggle(
  'dark',
  theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches),
);
const cache = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15000,
      retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 1,
    },
  },
});
function Guard({ admin = false }: { admin?: boolean }) {
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  if (!user) return <Navigate to="/login" replace />;
  if (admin && user.role !== 'admin') return <Navigate to="/chat" replace />;
  return <Outlet />;
}
function Home() {
  const { user } = useAuth();
  return <Navigate to={user?.role === 'admin' ? '/admin' : '/chat'} replace />;
}
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={cache}>
    <BrowserRouter>
      <AuthProvider>
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/company/:slug" element={<CompanyAccess />} />
            <Route path="/login" element={<AuthPage key="login" />} />
            <Route path="/register" element={<AuthPage key="register" />} />
            <Route path="/accept-invite" element={<AuthPage key="invite" />} />
            <Route path="/forgot-password" element={<Recovery />} />
            <Route path="/reset-password" element={<Recovery />} />
            <Route element={<Guard />}>
              <Route element={<Layout />}>
                <Route index element={<Home />} />
                <Route path="chat" element={<ChatPage />} />
                <Route path="chat/:id" element={<ChatPage />} />
                <Route path="compare" element={<Compare />} />
                <Route path="history" element={<History />} />
                <Route path="assistants" element={<Assistants />} />
                <Route path="knowledge" element={<Knowledge />} />
                <Route path="notifications" element={<Notifications />} />
                <Route path="settings" element={<Settings />} />
                <Route element={<Guard admin />}>
                  <Route path="admin" element={<Dashboard />} />
                  <Route path="admin/employees" element={<Employees />} />
                  <Route path="admin/employees/:id" element={<EmployeeDetails />} />
                  <Route path="admin/providers" element={<Providers />} />
                  <Route path="admin/models" element={<Models />} />
                  <Route path="admin/limits" element={<Limits />} />
                  <Route path="admin/teams" element={<Teams />} />
                  <Route path="admin/budgets" element={<Budgets />} />
                  <Route path="admin/audit" element={<Audit />} />
                  <Route path="admin/company" element={<CompanySettings />} />
                  <Route path="admin/report" element={<Report />} />
                  <Route path="admin/analytics" element={<Analytics />} />
                </Route>
              </Route>
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </AuthProvider>
    </BrowserRouter>
  </QueryClientProvider>,
);
