import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from '@/components/ui/toast';
import { AuthProvider, CHANGE_PASSWORD_PATH } from '@/features/auth/auth-context';
import { ChangePasswordPage } from '@/features/auth/change-password-page';
import { LoginPage } from '@/features/auth/login-page';
import { HomeRedirect, RequireRole, RequireSignedIn } from '@/features/auth/route-guards';
import { AppLayout } from '@/features/shell/app-layout';
import { DashboardSkeleton } from '@/features/super-admin/components/dashboard-skeleton';
import { SuperAdminLayout } from '@/features/super-admin/layout';
import { ModulePendingPage } from '@/features/super-admin/module-pending-page';
import { ADMIN_NAV, ENGINEER_NAV, SUPER_ADMIN_NAV } from '@/features/super-admin/nav-items';
import { UsersPage } from '@/features/super-admin/users/users-page';
import { ApiError } from '@/lib/api-client';
import { APP_NAME } from '@/lib/utils';

// The dashboard brings the charting library with it. Loading it on demand keeps the sign-in page small.
const DashboardPage = lazy(() =>
  import('@/features/super-admin/dashboard-page').then((module) => ({ default: module.DashboardPage })),
);

// The management screens load together, on first use, so the sign-in page stays small.
const management = () => import('@/features/management-pages');
const ProjectsPage = lazy(() => management().then((module) => ({ default: module.ProjectsPage })));
const ProjectPage = lazy(() => management().then((module) => ({ default: module.ProjectPage })));
const OnboardProjectPage = lazy(() => management().then((module) => ({ default: module.OnboardProjectPage })));
const B2cPage = lazy(() => management().then((module) => ({ default: module.B2cPage })));
const InspectionsPage = lazy(() => management().then((module) => ({ default: module.InspectionsPage })));
const InspectionPage = lazy(() => management().then((module) => ({ default: module.InspectionPage })));
const SpacePage = lazy(() => management().then((module) => ({ default: module.SpacePage })));
const MyInspectionsPage = lazy(() => management().then((module) => ({ default: module.MyInspectionsPage })));
const NotificationsPage = lazy(() => management().then((module) => ({ default: module.NotificationsPage })));
const ReportsPage = lazy(() => management().then((module) => ({ default: module.ReportsPage })));
const AnalyticsPage = lazy(() => management().then((module) => ({ default: module.AnalyticsPage })));
const SettingsPage = lazy(() => management().then((module) => ({ default: module.SettingsPage })));
const ActivityPage = lazy(() => management().then((module) => ({ default: module.ActivityPage })));
const AdminDashboardPage = lazy(() => management().then((module) => ({ default: module.AdminDashboardPage })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Retry transient failures once. Never retry a refusal: the answer will not change.
      retry: (failureCount, error) =>
        failureCount < 1 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
      refetchOnWindowFocus: true,
      // Requests are attempted even when the browser reports no connection: an engineer's
      // screens then fall back to what the phone saved, and everyone else sees a clear error.
      networkMode: 'always',
    },
    mutations: { networkMode: 'always' },
  },
});

/** Screens that Super Admins and Admins share. The API decides what each of them sees on these. */
function managementRoutes() {
  return (
    <>
      <Route path="b2b-projects" element={<ProjectsPage />} />
      <Route path="b2b-projects/:projectId" element={<ProjectPage />} />
      <Route path="b2c-projects" element={<B2cPage />} />
      <Route path="inspections" element={<InspectionsPage />} />
      <Route path="inspections/:inspectionId" element={<InspectionPage />} />
      <Route path="inspections/:inspectionId/spaces/:spaceId" element={<SpacePage />} />
      <Route path="notifications" element={<NotificationsPage />} />
      <Route path="reports" element={<ReportsPage />} />
      <Route path="analytics" element={<AnalyticsPage />} />
    </>
  );
}

function NotFoundPage() {
  useEffect(() => {
    document.title = `Page not found | ${APP_NAME}`;
  }, []);
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 text-center">
      <h1 className="text-2xl font-semibold text-ink">Page not found</h1>
      <p className="mt-2 text-sm text-muted">The address may be mistyped, or the page may have moved.</p>
      <Link
        to="/"
        className="mt-6 inline-flex h-11 items-center rounded-lg bg-brand px-4 text-sm font-medium text-white hover:bg-brand-strong"
      >
        Go to your home screen
      </Link>
    </main>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <Routes>
            <Route path="/" element={<HomeRedirect />} />
            <Route path="/login" element={<LoginPage />} />

            <Route element={<RequireRole roles={['SUPER_ADMIN']} />}>
              <Route path="/super-admin" element={<SuperAdminLayout />}>
                <Route
                  index
                  element={
                    <Suspense fallback={<DashboardSkeleton />}>
                      <DashboardPage />
                    </Suspense>
                  }
                />
                {/* The key makes each list start clean when moving between the two. */}
                <Route path="admin-users" element={<UsersPage key="admins" kind="admins" />} />
                <Route path="engineers" element={<UsersPage key="engineers" kind="engineers" />} />
                <Route path="b2b-projects/new" element={<OnboardProjectPage />} />
                <Route path="settings" element={<SettingsPage />} />
                <Route path="activity" element={<ActivityPage />} />
                {managementRoutes()}
                {SUPER_ADMIN_NAV.filter((item) => item.pending).map((item) => (
                  <Route key={item.path} path={item.path} element={<ModulePendingPage item={item} />} />
                ))}
                <Route path="*" element={<Navigate to="/super-admin" replace />} />
              </Route>
            </Route>

            <Route element={<RequireSignedIn />}>
              <Route path={CHANGE_PASSWORD_PATH} element={<ChangePasswordPage />} />
            </Route>

            <Route element={<RequireRole roles={['ADMIN']} />}>
              <Route path="/admin" element={<AppLayout basePath="/admin" roleLabel="Admin" nav={ADMIN_NAV} />}>
                <Route index element={<AdminDashboardPage />} />
                <Route path="assign" element={<InspectionsPage key="assign" view="unassigned" />} />
                <Route path="reinspections" element={<InspectionsPage key="reinspections" view="reinspections" />} />
                <Route path="employees" element={<UsersPage key="team" kind="team" />} />
                {managementRoutes()}
                <Route path="*" element={<Navigate to="/admin" replace />} />
              </Route>
            </Route>

            <Route element={<RequireRole roles={['ENGINEER']} />}>
              <Route path="/engineer" element={<AppLayout basePath="/engineer" roleLabel="Engineer" nav={ENGINEER_NAV} />}>
                <Route index element={<Navigate to="/engineer/inspections" replace />} />
                <Route path="inspections" element={<MyInspectionsPage />} />
                <Route path="inspections/:inspectionId" element={<InspectionPage />} />
                <Route path="inspections/:inspectionId/spaces/:spaceId" element={<SpacePage />} />
                <Route path="notifications" element={<NotificationsPage />} />
                <Route path="*" element={<Navigate to="/engineer" replace />} />
              </Route>
            </Route>

            <Route path="*" element={<NotFoundPage />} />
          </Routes>
          <Toaster />
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
