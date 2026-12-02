import { useEffect } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { CircularProgress, Stack } from '@mui/material';
import { useAuth } from './store/auth';
import AppShell from './layout/AppShell';
import { ErrorBoundary } from './components/ErrorBoundary';

import Login from './pages/Login';
import Activate from './pages/Activate';
import OnboardingLoi from './pages/OnboardingLoi';
import Dashboard from './pages/Dashboard';
import AttendancePage from './pages/Attendance';
import LeavePage from './pages/Leave';
import WfhPage from './pages/Wfh';
import ReimbursementsPage from './pages/Reimbursements';
import CalendarPage from './pages/Calendar';
import PerformancePage from './pages/Performance';
import DocumentsPage from './pages/Documents';
import PoliciesPage from './pages/Policies';
import AnnouncementsPage from './pages/Announcements';
import HelpdeskPage from './pages/Helpdesk';
import DirectoryPage from './pages/Directory';
import ApprovalsPage from './pages/Approvals';
import TeamPage from './pages/Team';
import OnboardingPage from './pages/Onboarding';
import FinancePage from './pages/Finance';
import ReportsPage from './pages/Reports';
import SettingsPage from './pages/Settings';
import HrDashboardPage from './pages/HrDashboard';
import OrgChartPage from './pages/OrgChart';
import AttendanceAdminPage from './pages/AttendanceAdmin';
import NotificationsPage from './pages/Notifications';
import EmailAdminPage from './pages/EmailAdmin';
import TeamVibesPage from './pages/TeamVibes';
import VibesLeaderboardPage from './pages/VibesLeaderboard';
import VibesProfilePage from './pages/VibesProfile';
import VibesPostPage from './pages/VibesPost';
import RecruitmentPage from './pages/Recruitment';
import RequisitionDetailPage from './pages/RequisitionDetail';
import TalentPoolPage from './pages/TalentPool';
import InterviewCalendarPage from './pages/InterviewCalendar';
import MyLearningPage from './pages/MyLearning';
import TrainingPlayerPage from './pages/TrainingPlayer';
import TrainingAdminPage from './pages/TrainingAdmin';
import TeamWorkPerformancePage from './pages/TeamWorkPerformance';
import AssetAdminPage from './pages/AssetAdmin';
import MyAssetsPage from './pages/MyAssets';
import IdeaBoardPage from './pages/IdeaBoard';
import ProbationAdminPage from './pages/ProbationAdmin';
import MyResignationPage from './pages/MyResignation';
import MyDailyTasksPage from './pages/MyDailyTasks';
import MyPayslipsPage from './pages/MyPayslips';
import PayslipAdminPage from './pages/PayslipAdmin';
import OffboardingDashboardPage from './pages/OffboardingDashboard';
import ProfilePage from './pages/Profile';

function Protected({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const nav = useNavigate();
  useEffect(() => {
    if (!loading && !user) nav('/login', { replace: true });
  }, [loading, user, nav]);
  if (loading) {
    return (
      <Stack alignItems="center" justifyContent="center" sx={{ minHeight: '100vh' }}>
        <CircularProgress />
      </Stack>
    );
  }
  // Redirecting to /login — show a spinner instead of a blank null render
  if (!user) {
    return (
      <Stack alignItems="center" justifyContent="center" sx={{ minHeight: '100vh' }}>
        <CircularProgress size={22} />
      </Stack>
    );
  }
  return <ErrorBoundary label="Dashboard">{children}</ErrorBoundary>;
}

export default function App() {
  const bootstrap = useAuth((s) => s.bootstrap);
  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  return (
    <ErrorBoundary label="Replaice Team">
    <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/activate" element={<Activate />} />
        <Route path="/onboarding/loi/:token" element={<OnboardingLoi />} />
        <Route
          element={
            <Protected>
              <AppShell />
            </Protected>
          }
        >
          <Route path="/" element={<TeamVibesPage />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/attendance" element={<AttendancePage />} />
          <Route path="/leave" element={<LeavePage />} />
          <Route path="/wfh" element={<WfhPage />} />
          <Route path="/my-resignation" element={<MyResignationPage />} />
          <Route path="/my-tasks" element={<MyDailyTasksPage />} />
          <Route path="/my-payslips" element={<MyPayslipsPage />} />
          <Route path="/payslips" element={<PayslipAdminPage />} />
          <Route path="/reimbursements" element={<ReimbursementsPage />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/performance" element={<PerformancePage />} />
          <Route path="/documents" element={<DocumentsPage />} />
          <Route path="/policies" element={<PoliciesPage />} />
          <Route path="/announcements" element={<AnnouncementsPage />} />
          <Route path="/helpdesk" element={<HelpdeskPage />} />
          <Route path="/directory" element={<DirectoryPage />} />
          <Route path="/approvals" element={<ApprovalsPage />} />
          <Route path="/team" element={<TeamPage />} />
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route path="/offboarding" element={<OffboardingDashboardPage />} />
          <Route path="/finance" element={<FinancePage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/hr" element={<HrDashboardPage />} />
          <Route path="/org" element={<OrgChartPage />} />
          <Route path="/attendance-admin" element={<AttendanceAdminPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/email-admin" element={<EmailAdminPage />} />
          <Route path="/team-vibes" element={<TeamVibesPage />} />
          <Route path="/team-vibes/leaderboard" element={<VibesLeaderboardPage />} />
          <Route path="/team-vibes/people/:employeeId" element={<VibesProfilePage />} />
          <Route path="/team-vibes/post/:postId" element={<VibesPostPage />} />
          <Route path="/recruitment" element={<RecruitmentPage />} />
          <Route path="/recruitment/requisitions/:id" element={<RequisitionDetailPage />} />
          <Route path="/recruitment/talent-pool" element={<TalentPoolPage />} />
          <Route path="/my-learning" element={<MyLearningPage />} />
          <Route path="/my-learning/:assignmentId" element={<TrainingPlayerPage />} />
          <Route path="/learning/trainings" element={<TrainingAdminPage />} />
          <Route path="/team-work" element={<TeamWorkPerformancePage />} />
          <Route path="/assets" element={<AssetAdminPage />} />
          <Route path="/my-assets" element={<MyAssetsPage />} />
          <Route path="/ideas" element={<IdeaBoardPage />} />
          <Route path="/probation" element={<ProbationAdminPage />} />
          <Route path="/recruitment/interviews" element={<InterviewCalendarPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </ErrorBoundary>
  );
}
