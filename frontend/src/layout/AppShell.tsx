import SpaceDashboardIcon from '@mui/icons-material/SpaceDashboard';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import AccountTreeIcon from '@mui/icons-material/AccountTree';
import CelebrationIcon from '@mui/icons-material/Celebration';
import WorkOutlineIcon from '@mui/icons-material/WorkOutline';
import Groups2Icon from '@mui/icons-material/Groups2';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import SchoolIcon from '@mui/icons-material/School';
import LibraryBooksIcon from '@mui/icons-material/LibraryBooks';
import AnalyticsIcon from '@mui/icons-material/Analytics';
import DevicesIcon from '@mui/icons-material/Devices';
import Inventory2Icon from '@mui/icons-material/Inventory2';
import LightbulbIcon from '@mui/icons-material/Lightbulb';
import VerifiedUserIcon from '@mui/icons-material/VerifiedUser';
import PersonRemoveIcon from '@mui/icons-material/PersonRemove';
import ChecklistIcon from '@mui/icons-material/Checklist';
import CreditCardIcon from '@mui/icons-material/CreditCard';
import RequestQuoteIcon from '@mui/icons-material/RequestQuote';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import {
  Avatar,
  Badge,
  Box,
  Divider,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Stack,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import {
  Dashboard as DashboardIcon,
  Fingerprint as AttendanceIcon,
  BeachAccess as LeaveIcon,
  HomeWork as WfhIcon,
  ReceiptLong as ReimbIcon,
  CalendarMonth as CalendarIcon,
  Insights as PerfIcon,
  FolderOpen as DocsIcon,
  Policy as PolicyIcon,
  Campaign as AnnounceIcon,
  SupportAgent as HelpdeskIcon,
  Groups as DirectoryIcon,
  SupervisorAccount as TeamIcon,
  PersonAddAlt1 as OnboardIcon,
  Logout as LogoutIcon,
  BarChart as ReportsIcon,
  Settings as SettingsIcon,
  Notifications as NotifIcon,
  LightMode as LightIcon,
  DarkMode as DarkIcon,
  Menu as MenuIcon,
  AccountCircle as ProfileIcon,
  Payments as FinanceIcon,
  Inbox as InboxIcon,
  CheckCircle as ApprovalsIcon,
} from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { useAuth } from '../store/auth';
import { useThemeMode } from '../theme/ThemeContext';
import { BrandLogo } from '../components/BrandLogo';
import NotificationBell from '../components/NotificationBell';

export const APP_NAME = 'Replaice Team';
export const COMPANY = 'Replaice Technology Pvt Ltd';

interface NavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
  roles?: string[]; // undefined = all logged-in users
  group: string;
}

const HR_OR_SUPER = ['HR_ADMIN', 'SUPER_ADMIN'];

export const NAV: NavItem[] = [
  { to: '/dashboard', label: 'Dashboard', icon: <DashboardIcon />, group: 'My Workspace' },
  { to: '/team-vibes', label: 'Team Vibes', icon: <CelebrationIcon />, group: 'My Workspace' },
  { to: '/my-tasks', label: 'My Daily Tasks', icon: <ChecklistIcon />, group: 'My Workspace' },
  { to: '/my-payslips', label: 'My Payslips', icon: <CreditCardIcon />, group: 'My Workspace' },
  { to: '/attendance', label: 'My Attendance', icon: <AttendanceIcon />, group: 'My Workspace' },
  { to: '/leave', label: 'Leave', icon: <LeaveIcon />, group: 'My Workspace' },
  { to: '/wfh', label: 'Work From Home', icon: <WfhIcon />, group: 'My Workspace' },
  { to: '/reimbursements', label: 'Reimbursements', icon: <ReimbIcon />, group: 'My Workspace' },
  { to: '/calendar', label: 'Holiday Calendar', icon: <CalendarIcon />, group: 'My Workspace' },
  { to: '/performance', label: 'My Performance', icon: <PerfIcon />, group: 'My Workspace' },
  { to: '/documents', label: 'My Documents', icon: <DocsIcon />, group: 'My Workspace' },
  { to: '/policies', label: 'Company Policies', icon: <PolicyIcon />, group: 'My Workspace' },
  { to: '/announcements', label: 'Announcements', icon: <AnnounceIcon />, group: 'My Workspace' },
  { to: '/helpdesk', label: 'HR Helpdesk', icon: <HelpdeskIcon />, group: 'My Workspace' },
  { to: '/notifications', label: 'Notifications', icon: <NotifIcon />, group: 'My Workspace' },
  { to: '/directory', label: 'Employee Directory', icon: <DirectoryIcon />, roles: HR_OR_SUPER, group: 'Company' },
  { to: '/org', label: 'Org Chart', icon: <AccountTreeIcon />, roles: ['HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP'], group: 'Company' },
  { to: '/approvals', label: 'Approval Inbox', icon: <ApprovalsIcon />, roles: ['MANAGER', 'HR_ADMIN', 'SUPER_ADMIN'], group: 'Management' },
  { to: '/payslips', label: 'Payslip Management', icon: <RequestQuoteIcon />, roles: ['HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP'], group: 'HR Operations' },
  { to: '/team', label: 'Team Dashboard', icon: <TeamIcon />, roles: ['MANAGER', 'HR_ADMIN', 'SUPER_ADMIN'], group: 'Management' },
  { to: '/team-work', label: 'Team Work Perf (APM)', icon: <AnalyticsIcon />, roles: ['MANAGER', 'HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP'], group: 'Management' },
  { to: '/hr', label: 'HR Dashboard', icon: <SpaceDashboardIcon />, roles: HR_OR_SUPER, group: 'HR Operations' },
  { to: '/onboarding', label: 'Onboarding', icon: <OnboardIcon />, roles: HR_OR_SUPER, group: 'HR Operations' },
  { to: '/finance', label: 'Finance', icon: <FinanceIcon />, roles: ['FINANCE', 'SUPER_ADMIN', 'HR_ADMIN'], group: 'HR Operations' },
  { to: '/attendance-admin', label: 'Attendance Admin', icon: <FactCheckIcon />, roles: HR_OR_SUPER, group: 'HR Operations' },
  { to: '/reports', label: 'Reports', icon: <ReportsIcon />, roles: ['HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP', 'FINANCE'], group: 'HR Operations' },
  { to: '/my-assets', label: 'My Assets', icon: <DevicesIcon />, group: 'My Workspace' },
  { to: '/ideas', label: 'Idea Board', icon: <LightbulbIcon />, group: 'My Workspace' },
  { to: '/my-resignation', label: 'My Resignation', icon: <PersonRemoveIcon />, group: 'My Workspace' },
  { to: '/recruitment', label: 'Recruitment', icon: <WorkOutlineIcon />, roles: ['HR_ADMIN', 'SUPER_ADMIN', 'MANAGER', 'LEADERSHIP'], group: 'Talent Acquisition' },
  { to: '/recruitment/interviews', label: 'Interview Calendar', icon: <CalendarMonthIcon />, roles: ['HR_ADMIN', 'SUPER_ADMIN', 'MANAGER', 'LEADERSHIP'], group: 'Talent Acquisition' },
  { to: '/recruitment/talent-pool', label: 'Talent Pool', icon: <Groups2Icon />, roles: ['HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP'], group: 'Talent Acquisition' },
  { to: '/my-learning', label: 'My Learning', icon: <SchoolIcon />, group: 'Learning & Development' },
  { to: '/learning/trainings', label: 'Training Programs', icon: <LibraryBooksIcon />, roles: ['HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP', 'MANAGER'], group: 'Learning & Development' },
  { to: '/assets', label: 'IT Assets', icon: <Inventory2Icon />, roles: ['HR_ADMIN', 'SUPER_ADMIN', 'MANAGER'], group: 'HR Operations' },
  { to: '/offboarding', label: 'Offboarding', icon: <PersonRemoveIcon />, roles: ['HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP'], group: 'HR Operations' },
  { to: '/probation', label: 'Probation', icon: <VerifiedUserIcon />, roles: ['HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP', 'MANAGER'], group: 'HR Operations' },
  { to: '/email-admin', label: 'Email Admin', icon: <NotifIcon />, roles: HR_OR_SUPER, group: 'HR Operations' },
  { to: '/settings', label: 'Administration', icon: <SettingsIcon />, roles: HR_OR_SUPER, group: 'HR Operations' },
];

export default function AppShell() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const theme = useTheme();
  const { mode, toggle } = useThemeMode();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileAnchor, setProfileAnchor] = useState<null | HTMLElement>(null);
  const queryClient = useQueryClient();

  const { data: notifs } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get('/notifications').then((r) => r.data),
    refetchInterval: 60_000,
  });

  const items = NAV.filter((n) => !n.roles || n.roles.some((r) => user?.roles.includes(r)));
  const groups = [...new Set(items.map((i) => i.group))];

  const sidebar = (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <Box sx={{ px: 2.5, height: 76, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'flex-start', gap: '2px' }}>
        <BrandLogo height={28} />
        <Typography
          sx={{
            fontSize: '0.72rem',
            fontWeight: 600,
            letterSpacing: '0.5em',
            textTransform: 'uppercase',
            color: 'primary.main',
            lineHeight: 1,
            paddingLeft: '2px',
          }}
        >
          Team
        </Typography>
      </Box>
      <Divider />
      <Box sx={{ overflowY: 'auto', flex: 1, pb: 2 }}>
        {groups.map((group) => (
          <Box key={group}>
            <Typography variant="overline" sx={{ px: 2.5, display: 'block', mt: 1.5, opacity: 0.7 }}>
              {group}
            </Typography>
            <List dense disablePadding>
              {items
                .filter((i) => i.group === group)
                .map((item) => (
                  <ListItemButton
                    key={item.to}
                    component={NavLink}
                    to={item.to}
                    end={item.to === '/'}
                    onClick={() => setMobileOpen(false)}
                    sx={{
                      mx: 1,
                      borderRadius: 2,
                      py: 0.9,
                      '&.active': {
                        bgcolor: 'primary.main',
                        color: '#fff',
                        '&:hover': { bgcolor: 'primary.dark' },
                        '& .MuiListItemIcon-root': { color: '#fff' },
                      },
                    }}
                  >
                    <ListItemIcon sx={{ minWidth: 36 }}>{item.icon}</ListItemIcon>
                    <ListItemText
                      primary={item.label}
                      primaryTypographyProps={{ fontSize: 14, fontWeight: 600 }}
                    />
                  </ListItemButton>
                ))}
            </List>
          </Box>
        ))}
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ p: 2 }}>
        © {new Date().getFullYear()} {COMPANY}
      </Typography>
    </Box>
  );

  return (
    <Box sx={{ display: 'flex', minHeight: '100vh', bgcolor: 'background.default' }}>
      <Box
        component="nav"
        sx={{
          width: 252,
          flexShrink: 0,
          display: { xs: 'none', md: 'block' },
          bgcolor: 'background.paper',
          borderRight: '1px solid',
          borderColor: 'divider',
          position: 'sticky',
          top: 0,
          height: '100vh',
        }}
      >
        {sidebar}
      </Box>
      <Drawer
        variant="temporary"
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
        ModalProps={{ keepMounted: true }}
        sx={{ display: { xs: 'block', md: 'none' }, '& .MuiDrawer-paper': { width: 252 } }}
      >
        {sidebar}
      </Drawer>

      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack
          direction="row"
          alignItems="center"
          justifyContent="space-between"
          spacing={1.5}
          sx={{
            px: 2.5,
            py: 1.25,
            bgcolor: 'background.paper',
            borderBottom: '1px solid',
            borderColor: 'divider',
            position: 'sticky',
            top: 0,
            zIndex: theme.zIndex.appBar,
          }}
        >
          <Stack direction="row" spacing={1} alignItems="center">
            <IconButton sx={{ display: { md: 'none' } }} onClick={() => setMobileOpen(true)}>
              <MenuIcon />
            </IconButton>
            <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600 }}>
              {new Date().toLocaleDateString('en-IN', {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
                year: 'numeric',
              })}
            </Typography>
          </Stack>
          <Stack direction="row" spacing={0.5} alignItems="center">
            <Tooltip title={mode === 'light' ? 'Dark mode' : 'Light mode'}>
              <IconButton onClick={toggle}>
                {mode === 'light' ? <DarkIcon /> : <LightIcon />}
              </IconButton>
            </Tooltip>
            <NotificationBell />
            <Tooltip title={user?.name ?? ''}>
              <IconButton onClick={(e) => setProfileAnchor(e.currentTarget)} size="small">
                <Avatar sx={{ width: 32, height: 32, bgcolor: 'secondary.main', fontSize: 14, fontWeight: 700 }}>
                  {(user?.name ?? '?').slice(0, 1)}
                </Avatar>
              </IconButton>
            </Tooltip>
            <Menu anchorEl={profileAnchor} open={!!profileAnchor} onClose={() => setProfileAnchor(null)}>
              <Box sx={{ px: 2, py: 1 }}>
                <Typography variant="subtitle2">{user?.name}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {user?.email}
                </Typography>
              </Box>
              <Divider />
              <MenuItem onClick={() => { setProfileAnchor(null); nav('/profile'); }}>
                <ListItemIcon><ProfileIcon fontSize="small" /></ListItemIcon>
                My Profile
              </MenuItem>
              <MenuItem
                onClick={() => {
                  setProfileAnchor(null);
                  logout();
                  queryClient.clear();
                  nav('/login');
                }}
              >
                <ListItemIcon><LogoutIcon fontSize="small" /></ListItemIcon>
                Sign out
              </MenuItem>
            </Menu>
          </Stack>
        </Stack>

        <Box component="main" sx={{ p: { xs: 2, md: 3 }, maxWidth: 1400, mx: 'auto' }}>
          <Outlet />
        </Box>
      </Box>
    </Box>
  );
}
