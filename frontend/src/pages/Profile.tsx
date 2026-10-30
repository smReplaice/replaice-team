import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Avatar, Box, Button, Card, CardContent, Checkbox, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import { api, apiError } from '../api/client';
import { Page, StatusChip, fmtDate, useFeedback, Loading } from '../components/ui';
import { useAuth } from '../store/auth';

const SELF_FIELDS = [
  ['preferredName', 'Preferred name'],
  ['personalEmail', 'Personal email'],
  ['mobile', 'Mobile'],
] as const;

export default function ProfilePage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const feedback = useFeedback();

  const { data: me, isLoading } = useQuery({
    queryKey: ['my-employee'],
    queryFn: () => api.get(`/employees/${user?.employeeId}`).then((r) => r.data),
    enabled: !!user?.employeeId,
  });

  const [form, setForm] = useState<Record<string, string>>({});
  useEffect(() => {
    if (me) setForm({ preferredName: me.preferredName || '', personalEmail: me.personalEmail || '', mobile: me.mobile || '' });
  }, [me]);

  const { data: celebration } = useQuery({
    queryKey: ['celebration-prefs'],
    queryFn: () => api.get('/team-vibes/celebration-preferences').then((r) => r.data),
  });
  const saveCelebration = useMutation({
    mutationFn: (patch: Record<string, any>) => api.patch('/team-vibes/celebration-preferences', patch),
    onSuccess: () => {
      feedback.show('Celebration preferences saved');
      queryClient.invalidateQueries({ queryKey: ['celebration-prefs'] });
    },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const save = useMutation({
    mutationFn: (patch: Record<string, any>) => api.patch(`/employees/${user!.employeeId}`, { patch }),
    onSuccess: () => {
      feedback.show('Profile updated');
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  if (isLoading) return <Loading />;
  if (!me) return <Alert severity="info">No employee profile.</Alert>;

  return (
    <Page title="My Profile" subtitle={me.employeeCode}>
      {feedback.node}
      <Stack spacing={3} direction={{ xs: 'column', md: 'row' }}>
        <Card sx={{ flex: 1, p: 3 }}>
          <Stack spacing={2}>
            <Stack direction="row" spacing={2} alignItems="center">
              <Avatar sx={{ width: 64, height: 64, fontSize: 26, bgcolor: 'secondary.main' }}>
                {me.fullName.slice(0, 1)}
              </Avatar>
              <Box>
                <Typography variant="h6">{me.fullName}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {me.designation} · {me.officialEmail}
                </Typography>
                <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
                  <StatusChip status={me.status} />
                  <Typography variant="caption" color="text.secondary">
                    Joined {fmtDate(me.joiningDate)}
                  </Typography>
                </Stack>
              </Box>
            </Stack>
            <Typography variant="subtitle2" sx={{ mt: 1 }}>
              Edit personal details
            </Typography>
            {SELF_FIELDS.map(([key, label]) => (
              <TextField key={key} label={label} value={form[key] || ''} onChange={(e) => setForm({ ...form, [key]: e.target.value })} fullWidth />
            ))}
            <Button
              variant="contained"
              sx={{ alignSelf: 'flex-start' }}
              disabled={save.isPending}
              onClick={() => save.mutate(form)}
            >
              Save changes
            </Button>
          </Stack>
        </Card>
        <Card sx={{ flex: 1, p: 3 }}>
          <Typography variant="subtitle2" gutterBottom>
            Employment details (HR-managed)
          </Typography>
          <Stack spacing={1}>
            {[
              ['Official email', me.officialEmail],
              ['Department', me.departmentId],
              ['Employment type', me.employmentType],
              ['Joining date', fmtDate(me.joiningDate)],
              ['Probation ends', fmtDate(me.probationEndDate)],
              ['Manager', me.managerId],
              ['Location', me.locationId],
            ].map(([k, v]) => (
              <Stack key={k} direction="row" justifyContent="space-between">
                <Typography variant="body2" color="text.secondary">
                  {k}
                </Typography>
                <Typography variant="body2" fontWeight={600}>
                  {String(v || '—')}
                </Typography>
              </Stack>
            ))}
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
            Changes to employment fields (designation, manager, department…) require an HR-approved profile change
            request.
          </Typography>
        </Card>
      </Stack>
      <Card sx={{ p: 3, mt: 3 }}>
        <Typography variant="subtitle1" gutterBottom>🎉 Celebration preferences</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Control which personal milestones appear on your dashboard and the Team Vibes wall.
        </Typography>
        <Stack spacing={0}>
          {[
            ['showBirthdayGreeting', 'Birthday greeting on my dashboard'],
            ['shareBirthdayWithTeam', 'Share my birthday with the team'],
            ['showWorkAnniversary', 'Work anniversary greeting'],
            ['shareWorkAnniversaryWithTeam', 'Share my work anniversary with the team'],
            ['enableReturnFromLeaveGreeting', 'Welcome-back greeting after leave'],
            ['enableSickLeaveReturnGreeting', 'Sick-leave-specific welcome back (never shows the reason to anyone)'],
          ].map(([key, label]) => (
            <FormControlLabel
              key={key}
              control={
                <Checkbox
                  size="small"
                  checked={celebration ? celebration[key] !== false && !(key === 'enableSickLeaveReturnGreeting' && !celebration[key]) : key !== 'enableSickLeaveReturnGreeting'}
                  onChange={(e) => saveCelebration.mutate({ [key]: e.target.checked })}
                />
              }
              label={<Typography variant="body2">{label}</Typography>}
            />
          ))}
        </Stack>
      </Card>
    </Page>
  );
}
