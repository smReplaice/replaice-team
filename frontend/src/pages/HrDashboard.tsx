import { useQuery } from '@tanstack/react-query';
import { Box, Button, Card, CardContent, Stack, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import GroupAddIcon from '@mui/icons-material/GroupAdd';
import RateReviewIcon from '@mui/icons-material/RateReview';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import SupportAgentIcon from '@mui/icons-material/SupportAgent';
import { api } from '../api/client';
import { Page, StatCard, StatusChip, fmtDate, Loading } from '../components/ui';

export default function HrDashboardPage() {
  const nav = useNavigate();

  const { data: headcount } = useQuery({
    queryKey: ['hr-headcount'],
    queryFn: () => api.get('/reports/headcount').then((r) => r.data),
  });
  const { data: offboardingDash } = useQuery({
    queryKey: ['offboarding-dash'],
    queryFn: () => api.get('/offboarding/dashboard').then((r) => r.data).catch(() => null),
  });
  const { data: onboarding } = useQuery({
    queryKey: ['hr-onboarding'],
    queryFn: () => api.get('/onboarding/cases').then((r) => r.data),
  });
  const { data: hrLeave } = useQuery({
    queryKey: ['hr-leave-pending'],
    queryFn: () => api.get('/leave/requests?scope=all&status=PENDING_HR').then((r) => r.data),
  });
  const { data: hrReimb } = useQuery({
    queryKey: ['hr-reimb-pending'],
    queryFn: () => api.get('/reimbursements/claims?scope=pending-hr').then((r) => r.data),
  });
  const { data: regs } = useQuery({
    queryKey: ['hr-regs'],
    queryFn: () => api.get('/attendance/regularizations?status=PENDING').then((r) => r.data),
  });
  const { data: tickets } = useQuery({
    queryKey: ['hr-tickets'],
    queryFn: () => api.get('/helpdesk/tickets').then((r) => r.data),
  });

  if (!headcount) return <Loading label="Loading HR overview…" />;

  const pipeline = (onboarding || []).filter(
    (c: any) => !['ACTIVATED', 'WITHDRAWN', 'LOI_DECLINED'].includes(c.status),
  );
  const openTickets = (tickets || []).filter((t: any) =>
    ['OPEN', 'ASSIGNED', 'IN_PROGRESS'].includes(t.status),
  );
  const slaBreached = openTickets.filter((t: any) => t.slaBreached);
  const hrReviews = (hrLeave?.length || 0) + (hrReimb?.length || 0);

  return (
    <Page title="HR Dashboard" subtitle="Everything awaiting HR attention today">
      <Stack spacing={3}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(5, 1fr)' }, gap: 2 }}>
          <StatCard label="Active headcount" value={headcount.total} icon={<GroupAddIcon />} />
          <StatCard label="Serving notice" value={headcount.servingNotice ?? 0} color="warning" />
          <StatCard label="Exited (total)" value={headcount.exitedTotal ?? 0} color="default" />
          <StatCard label="Attrition rate" value={headcount.attritionRate !== undefined ? `${headcount.attritionRate}%` : '—'} color="error" />
          <StatCard label="Onboarding in flight" value={pipeline.length} color="warning" icon={<GroupAddIcon />} />
          <StatCard label="Awaiting HR review" value={hrReviews} color={hrReviews ? 'warning' : 'success'} icon={<RateReviewIcon />} />
          <StatCard label="Regularizations" value={regs?.length || 0} color={regs?.length ? 'warning' : 'success'} icon={<FactCheckIcon />} />
          <StatCard
            label="Open tickets"
            value={openTickets.length}
            hint={slaBreached.length ? `${slaBreached.length} SLA breached` : 'all within SLA'}
            color={slaBreached.length ? 'error' : 'default'}
            icon={<SupportAgentIcon />}
          />
        </Box>

        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1.3fr 1fr' }, gap: 2 }}>
          <Card>
            <CardContent>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
                <Typography variant="subtitle1">Onboarding pipeline</Typography>
                <Button size="small" onClick={() => nav('/onboarding')}>
                  Open onboarding
                </Button>
              </Stack>
              <Stack spacing={1.5}>
                {pipeline.map((c: any) => (
                  <Stack
                    key={c._id || c.id}
                    direction={{ xs: 'column', sm: 'row' }}
                    justifyContent="space-between"
                    spacing={0.5}
                    sx={{ borderBottom: '1px solid', borderColor: 'divider', pb: 1 }}
                  >
                    <Box>
                      <Typography variant="subtitle2">
                        {c.candidateName} · {c.designation}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        joins {fmtDate(c.joiningDate)} · {c.caseNumber}
                      </Typography>
                    </Box>
                    <StatusChip status={c.status} />
                  </Stack>
                ))}
                {pipeline.length === 0 && (
                  <Typography variant="body2" color="text.secondary">
                    No candidates in the pipeline.
                  </Typography>
                )}
              </Stack>
            </CardContent>
          </Card>

          <Stack spacing={2}>
            <Card>
              <CardContent>
                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
                  <Typography variant="subtitle1">Helpdesk queue</Typography>
                  <Button size="small" onClick={() => nav('/helpdesk')}>
                    Open helpdesk
                  </Button>
                </Stack>
                <Stack spacing={1}>
                  {openTickets.slice(0, 5).map((t: any) => (
                    <Stack key={t._id} direction="row" justifyContent="space-between" spacing={1}>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" noWrap fontWeight={600}>
                          {t.subject}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {t.ticketNumber} · {t.employeeName}
                        </Typography>
                      </Box>
                      <StatusChip status={t.slaBreached ? 'SLA_BREACHED' : t.status} />
                    </Stack>
                  ))}
                  {openTickets.length === 0 && (
                    <Typography variant="body2" color="text.secondary">
                    No open tickets.
                    </Typography>
                  )}
                </Stack>
              </CardContent>
            </Card>

            <Card>
              <CardContent>
                <Typography variant="subtitle1" sx={{ mb: 1.5 }}>
                  Quick actions
                </Typography>
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                  {[
                    ['Approval inbox', '/approvals'],
                    ['Attendance admin', '/attendance-admin'],
                    ['Org chart', '/org'],
                    ['Reports', '/reports'],
                    ['Policies & settings', '/settings'],
                  ].map(([label, to]) => (
                    <Button key={to} size="small" variant="outlined" onClick={() => nav(to)}>
                      {label}
                    </Button>
                  ))}
                </Stack>
              </CardContent>
            </Card>
          </Stack>
        </Box>
      </Stack>
    </Page>
  );
}
