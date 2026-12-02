import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  LinearProgress,
  Table, TableBody, TableCell, TableHead, TableRow, TableContainer,
  Card,
  CardContent,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Paper,
  Stack,
  Switch,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { api, apiError } from '../api/client';
import { Page, useFeedback, fmtDate, prettyStatus } from '../components/ui';

const POLICY_CATEGORIES = [
  'EMPLOYEE_HANDBOOK',
  'LEAVE_POLICY',
  'WFH_POLICY',
  'ATTENDANCE_POLICY',
  'REIMBURSEMENT_POLICY',
  'CODE_OF_CONDUCT',
  'INFORMATION_SECURITY',
  'DATA_PRIVACY',
  'TRAVEL_POLICY',
  'OTHER',
];

const TEMPLATE_TYPES = [
  'LETTER_OF_INTENT',
  'JOINING_LETTER',
  'APPOINTMENT_LETTER',
  'NDA',
  'EMPLOYEE_DECLARATION',
  'POLICY_ACKNOWLEDGEMENT',
  'CONFIRMATION_LETTER',
  'SALARY_REVISION',
  'EXPERIENCE_LETTER',
  'RELIEVING_LETTER',
  'SETTLEMENT_STATEMENT',
  'ASSET_CLEARANCE',
  'RESIGNATION_ACKNOWLEDGEMENT',
];

async function uploadToS3(file: File, purpose: string) {
  const presign = await api.post('/uploads/presign', {
    fileName: file.name,
    contentType: file.type,
    purpose,
  });
  if (presign.data.url) {
    await fetch(presign.data.url, { method: 'PUT', body: file, headers: { 'Content-Type': file.type } });
  }
  return presign.data.key as string;
}

export default function SettingsPage() {
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [tab, setTab] = useState(0);

  const { data: attPolicy } = useQuery({ queryKey: ['att-policy'], queryFn: () => api.get('/attendance/policy').then((r) => r.data) });
  const { data: wfhPolicy } = useQuery({ queryKey: ['wfh-policy'], queryFn: () => api.get('/wfh/policy').then((r) => r.data) });
  const { data: leaveTypes } = useQuery({ queryKey: ['leave-types'], queryFn: () => api.get('/leave/types').then((r) => r.data) });
  const { data: leavePolicy } = useQuery({ queryKey: ['leave-policy'], queryFn: () => api.get('/leave/policy').then((r) => r.data) });
  const [histPreview, setHistPreview] = useState<any>(null);
  const queryClient2 = useQueryClient();
  const { data: histEntries } = useQuery({
    queryKey: ['historical-leave'],
    queryFn: () => api.get('/leave/historical').then((r) => r.data),
  });
  const importPreview = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append('file', file);
      return api.post('/leave/historical/preview-file', fd).then((r) => r.data);
    },
    onSuccess: (d) => { setHistPreview(d); feedback.show(`Preview ready — ${d.valid} valid of ${d.total}`); },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const importConfirm = useMutation({
    mutationFn: (rows: any[]) => api.post('/leave/historical/confirm', { rows }).then((r) => r.data),
    onSuccess: (d) => {
      feedback.show(`Imported ${d.imported} historical entry(ies); ${d.skipped} skipped`);
      setHistPreview(null);
      queryClient2.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const reverseHist = useMutation({
    mutationFn: ({ id, reason }: any) => api.post(`/leave/historical/${id}/reverse`, { reason }),
    onSuccess: () => { feedback.show('Entry reversed — ledger credit posted'); queryClient2.invalidateQueries(); },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const { data: categories } = useQuery({ queryKey: ['reimb-categories'], queryFn: () => api.get('/reimbursements/categories').then((r) => r.data) });
  const { data: locations } = useQuery({ queryKey: ['locations'], queryFn: () => api.get('/locations').then((r) => r.data) });
  const { data: policies } = useQuery({ queryKey: ['policies-admin'], queryFn: () => api.get('/policies').then((r) => r.data) });
  const { data: ackReport } = useQuery({ queryKey: ['policy-acks'], queryFn: () => api.get('/policies/acknowledgements').then((r) => r.data) });
  const { data: templates } = useQuery({ queryKey: ['doc-templates'], queryFn: () => api.get('/documents/templates').then((r) => r.data) });

  const [att, setAtt] = useState<any>({});
  const [wfh, setWfh] = useState<any>({});
  useEffect(() => { if (attPolicy) setAtt(attPolicy); }, [attPolicy]);
  useEffect(() => { if (wfhPolicy) setWfh(wfhPolicy); }, [wfhPolicy]);

  // --- policy dialog state ---
  const [policyFor, setPolicyFor] = useState<any | null>(null); // null=closed, {}=new, policy=new version
  const [polForm, setPolForm] = useState({
    title: '',
    category: 'OTHER',
    effectiveDate: new Date().toISOString().slice(0, 10),
    summary: '',
    requiresAcknowledgement: true,
  });
  const [polFile, setPolFile] = useState<File | null>(null);
  const [polBusy, setPolBusy] = useState(false);

  // --- template dialog state ---
  const [tplFor, setTplFor] = useState<any | null>(null);
  const [tplBody, setTplBody] = useState('');
  const [tplChangelog, setTplChangelog] = useState('');

  const save = useMutation({
    mutationFn: async ({ kind, patch }: { kind: string; patch: any }) => {
      if (kind === 'attendance') return api.patch('/attendance/policy', patch);
      if (kind === 'wfh') return api.patch('/wfh/policy', patch);
      if (kind === 'leaveType') return api.patch(`/leave/types/${patch.id}`, patch.body);
      if (kind === 'policy') return api.patch('/leave/policy', patch.body);
      if (kind === 'category') return api.patch(`/reimbursements/categories/${patch.id}`, patch.body);
      if (kind === 'location') return api.patch(`/locations/${patch.id}`, patch.body);
      throw new Error('unknown');
    },
    onSuccess: () => {
      feedback.show('Saved');
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const archivePolicy = useMutation({
    mutationFn: (id: string) => api.post(`/policies/${id}/archive`),
    onSuccess: () => {
      feedback.show('Policy archived');
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const publishPolicy = async () => {
    setPolBusy(true);
    try {
      const storageKey = polFile ? await uploadToS3(polFile, 'policies') : 'replaice-team/policies/no-file-attached.pdf';
      const isVersion = !!policyFor?.id;
      const body = {
        ...polForm,
        storageKey,
        ...(isVersion ? {} : {}),
      };
      if (isVersion) await api.post(`/policies/${policyFor.id}/new-version`, body);
      else await api.post('/policies', body);
      feedback.show(isVersion ? 'New version published' : 'Policy published');
      setPolicyFor(null);
      setPolFile(null);
      queryClient.invalidateQueries();
    } catch (e) {
      feedback.show(apiError(e), true);
    } finally {
      setPolBusy(false);
    }
  };

  const saveTemplate = useMutation({
    mutationFn: () =>
      api.patch(`/documents/templates/${tplFor._id || tplFor.id}`, {
        body: tplBody,
        changelog: tplChangelog || undefined,
      }),
    onSuccess: () => {
      feedback.show('New template version saved');
      setTplFor(null);
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const TABS = ['Attendance', 'WFH', 'Leave types', 'Expense categories', 'Locations & IP', 'Policies', 'Letter templates'];

  return (
    <Page title="Administration" subtitle="Attendance, WFH, leave, expense, location and document policies">
      {feedback.node}
      <Card>
        <Tabs
          value={tab}
          onChange={(_, v) => setTab(v)}
          variant="scrollable"
          sx={{ borderBottom: 1, borderColor: 'divider', px: 2, pt: 1 }}
        >
          {TABS.map((t) => (
            <Tab key={t} label={t} />
          ))}
        </Tabs>
        <CardContent>
          {tab === 0 && (
            <Stack spacing={2} sx={{ maxWidth: 480 }}>
              <TextField label="Shift start (HH:mm)" value={att.shiftStart || ''} onChange={(e) => setAtt({ ...att, shiftStart: e.target.value })} />
              <TextField label="Grace minutes" type="number" value={att.graceMinutes ?? ''} onChange={(e) => setAtt({ ...att, graceMinutes: Number(e.target.value) })} />
              <TextField label="Half-day after (minutes past shift)" type="number" value={att.halfDayAfterMinutes ?? ''} onChange={(e) => setAtt({ ...att, halfDayAfterMinutes: Number(e.target.value) })} />
              <TextField label="Minimum hours for full day (minutes)" type="number" value={att.minHoursFullDay ?? ''} onChange={(e) => setAtt({ ...att, minHoursFullDay: Number(e.target.value) })} />
              <Button variant="contained" sx={{ alignSelf: 'flex-start' }} onClick={() => save.mutate({ kind: 'attendance', patch: att })}>
                Save attendance policy
              </Button>
            </Stack>
          )}
          {tab === 1 && (
            <Stack spacing={2} sx={{ maxWidth: 480 }}>
              <TextField label="Annual WFH days" type="number" value={wfh.annualDays ?? ''} onChange={(e) => setWfh({ ...wfh, annualDays: Number(e.target.value) })} />
              <TextField label="Max consecutive working days" type="number" value={wfh.maxConsecutiveWorkingDays ?? ''} onChange={(e) => setWfh({ ...wfh, maxConsecutiveWorkingDays: Number(e.target.value) })} />
              <Button variant="contained" sx={{ alignSelf: 'flex-start' }} onClick={() => save.mutate({ kind: 'wfh', patch: wfh })}>
                Save WFH policy
              </Button>
            </Stack>
          )}
          {tab === 2 && (
            <Stack spacing={2}>
              {/* -------- leave policy controls (sandwich, tiers, probation) -------- */}
              {leavePolicy && (
                <Stack spacing={2} sx={{ p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
                  <Typography variant="subtitle2" fontWeight={800}>Policy restrictions (sandwich · tiers · probation)</Typography>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} flexWrap="wrap" useFlexGap>
                    <FormControlLabel control={<Switch checked={!!leavePolicy.sandwichEnabled} onChange={(e) => save.mutate({ kind: 'policy', patch: { sandwichEnabled: e.target.checked } })} />} label="Sandwich leave enabled" />
                    <FormControlLabel control={<Switch checked={!!leavePolicy.probationElAvailable} onChange={(e) => save.mutate({ kind: 'policy', patch: { probationElAvailable: e.target.checked } })} />} label="EL usable during probation" />
                    <FormControlLabel control={<Switch checked={!!leavePolicy.sandwichAllowMixedElLwp} onChange={(e) => save.mutate({ kind: 'policy', patch: { sandwichAllowMixedElLwp: e.target.checked } })} />} label="Allow mixed EL/LWP sandwich" />
                  </Stack>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} flexWrap="wrap" useFlexGap>
                    <TextField label="Sandwich applies to (codes, comma)" defaultValue={(leavePolicy.sandwichApplicableTypes || []).join(',')} size="small" sx={{ width: 260 }}
                      onBlur={(e) => save.mutate({ kind: 'policy', patch: { sandwichApplicableTypes: e.target.value.split(',').map((x: string) => x.trim()).filter(Boolean) } })} />
                    <TextField label="Exempt types (codes, comma)" defaultValue={(leavePolicy.sandwichExemptTypes || []).join(',')} size="small" sx={{ width: 260 }}
                      onBlur={(e) => save.mutate({ kind: 'policy', patch: { sandwichExemptTypes: e.target.value.split(',').map((x: string) => x.trim()).filter(Boolean) } })} />
                    <TextField label="Weekly-off days (0=Sun, 6=Sat)" defaultValue={(leavePolicy.weeklyOffDays || []).join(',')} size="small" sx={{ width: 240 }}
                      onBlur={(e) => save.mutate({ kind: 'policy', patch: { weeklyOffDays: e.target.value.split(',').map((x) => Number(x.trim())).filter((n) => !isNaN(n)) } })} />
                    <TextField select label="Insufficient balance" defaultValue={leavePolicy.insufficientBalanceBehavior} size="small" sx={{ width: 200 }}
                      onChange={(e) => save.mutate({ kind: 'policy', patch: { insufficientBalanceBehavior: e.target.value } })}>
                      {['REJECT', 'CONVERT_LWP', 'ALLOW_NEGATIVE'].map((o) => <MenuItem key={o} value={o}>{o.replaceAll('_', ' ')}</MenuItem>)}
                    </TextField>
                  </Stack>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} flexWrap="wrap" useFlexGap>
                    {(
                      [
                        ['Probation EL accrual / month', 'probationElAccrualPerMonth'],
                        ['Confirmed EL accrual / month', 'confirmedElAccrualPerMonth'],
                        ['Tier-2 max EL days / application', 'tier2MaxElDaysPerApplication'],
                        ['Tier-2 min notice (days)', 'tier2MinNoticeDays'],
                        ['Tier-3 min notice (days)', 'tier3MinNoticeDays'],
                        ['Tier-3 max consecutive EL days', 'tier3MaxConsecutiveElDays'],
                      ] as const
                    ).map(([label, field]) => (
                      <TextField key={field} label={label} type="number" size="small" defaultValue={leavePolicy[field] ?? 0} sx={{ width: 230 }}
                        onBlur={(e) => save.mutate({ kind: 'policy', patch: { [field]: Number(e.target.value) } })} />
                    ))}
                  </Stack>
                  <Typography variant="caption" color="text.secondary">Policy version {leavePolicy.version} · changes apply to future requests only — historical applications and earned balances are never modified retroactively.</Typography>
                </Stack>
              )}
              {(leaveTypes || []).map((t: any) => (
                <Stack key={t.id} spacing={1.5} sx={{ p: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ xs: 'flex-start', sm: 'center' }}>
                    <Typography variant="body2" sx={{ minWidth: 200, fontWeight: 700 }}>
                      {t.name} ({t.code}){t.statutoryProtected ? ' ⚖️' : ''}{t.paid === false ? ' · unpaid' : ''}
                    </Typography>
                    {(
                      [
                        ['Accrual method', 'accrualMethod', 'select', ['MONTHLY', 'ANNUAL', 'ATTENDANCE_BASED']],
                        ['Accrual / month', 'accrualPerMonth', 'number', null],
                        ['Annual quota', 'annualQuota', 'number', null],
                        ['Qualifying days / accrual day', 'qualifyingDaysPerAccrualDay', 'number', null],
                        ['Min advance notice (days)', 'minAdvanceNoticeDays', 'number', null],
                        ['Max occasions / year', 'maxOccasionsPerYear', 'number', null],
                        ['Consecutive days → HR review', 'consecutiveDaysRequiringReview', 'number', null],
                        ['Medical cert after (days)', 'medicalCertificateAfterDays', 'number', null],
                        ['Carry-forward limit', 'carryForwardLimit', 'number', null],
                      ] as const
                    ).map(([label, field, kind, options]) => (
                      kind === 'select' ? (
                        <TextField
                          key={field} select label={label} defaultValue={t[field] || 'MONTHLY'} size="small"
                          onChange={(e) => save.mutate({ kind: 'leaveType', patch: { id: t.id, body: { [field]: e.target.value } } })}
                          sx={{ width: 200 }}
                        >
                          {(options as any).map((o: string) => <MenuItem key={o} value={o}>{o.replaceAll('_', ' ')}</MenuItem>)}
                        </TextField>
                      ) : (
                        <TextField
                          key={field} label={label} type="number" size="small" defaultValue={t[field] ?? 0}
                          onBlur={(e) => save.mutate({ kind: 'leaveType', patch: { id: t.id, body: { [field]: Number(e.target.value) } } })}
                          sx={{ width: 170 }}
                        />
                      )
                    ))}
                  </Stack>
                  {t.description && <Typography variant="caption" color="text.secondary">{t.description}</Typography>}
                </Stack>
              ))}

              {/* -------- historical leave regularization -------- */}
              <Typography variant="subtitle1" fontWeight={800} sx={{ mt: 2 }}>Historical leave import (pre-HRMS)</Typography>
              <Alert severity="info" sx={{ borderRadius: 2 }}>
                Excel/CSV columns: <b>employeeCode</b> (or employeeEmail), <b>leaveTypeCode</b>, <b>startDate</b>, <b>endDate</b> (YYYY-MM-DD),
                <b> days</b>, halfDay (true/false), paid (true/false), reason, hrRemarks, approvalReference.
                A preview shows matching, duplicates, validation errors and balance impact before anything is written.
              </Alert>
              <Button variant="contained" component="label" sx={{ alignSelf: 'flex-start', borderRadius: 2 }}>
                Upload historical leave file
                <input type="file" hidden accept=".xlsx,.csv" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importPreview.mutate(f); }} />
              </Button>
              {importPreview.isPending && <LinearProgress sx={{ borderRadius: 1 }} />}
              {histPreview && (
                <Stack spacing={1}>
                  <Stack direction="row" spacing={1}>
                    <Chip label={`${histPreview.total} rows`} /><Chip color="success" label={`${histPreview.valid} valid`} />
                    <Chip color="warning" label={`${histPreview.duplicates} duplicates`} /><Chip color="error" label={`${histPreview.errors} errors`} />
                  </Stack>
                  <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 320 }}>
                    <Table size="small" stickyHeader>
                      <TableHead><TableRow>
                        {['Employee', 'Type', 'Dates', 'Days', 'Status', 'Issues'].map((h) => <TableCell key={h}><b>{h}</b></TableCell>)}
                      </TableRow></TableHead>
                      <TableBody>
                        {histPreview.rows.slice(0, 100).map((r: any, i: number) => (
                          <TableRow key={i}>
                            <TableCell>{r.employeeName || r.raw?.employeeCode || '—'}</TableCell>
                            <TableCell>{r.raw?.leaveTypeCode || '—'}</TableCell>
                            <TableCell>{r.start} → {r.end}</TableCell>
                            <TableCell>{r.days}</TableCell>
                            <TableCell><Chip size="small" color={r.status === 'VALID' ? 'success' : r.status === 'ERROR' ? 'error' : 'warning'} label={r.status} /></TableCell>
                            <TableCell style={{ fontSize: 12 }}>{r.issues?.join('; ') || '—'}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                  {histPreview.valid > 0 && (
                    <Button variant="contained" color="success" sx={{ alignSelf: 'flex-start', borderRadius: 2 }} disabled={importConfirm.isPending}
                      onClick={() => importConfirm.mutate(histPreview.rows.filter((r: any) => r.status === 'VALID'))}>
                      Import {histPreview.valid} valid row(s)
                    </Button>
                  )}
                </Stack>
              )}
              {histEntries && (
                <Stack spacing={1}>
                  <Typography variant="subtitle2">Imported historical entries ({histEntries.length})</Typography>
                  {histEntries.slice(0, 10).map((h: any) => (
                    <Stack key={h.id} direction="row" spacing={1} alignItems="center">
                      <Chip size="small" color={h.status === 'REVERSED' ? 'default' : 'primary'} label={h.leaveTypeCode} />
                      <Typography variant="body2">{h.employeeName}: {h.startDate} → {h.endDate} ({h.days}d{h.paid ? '' : ', unpaid'})</Typography>
                      {h.status === 'ACTIVE' && (
                        <Button size="small" color="error" onClick={() => {
                          const reason = window.prompt('Reversal justification (mandatory):');
                          if (reason && reason.trim().length >= 5) reverseHist.mutate({ id: h.id, reason });
                          else if (reason !== null) alert('Justification of at least 5 characters is required');
                        }}>Reverse</Button>
                      )}
                    </Stack>
                  ))}
                </Stack>
              )}
            </Stack>
          )}
          {tab === 3 && (
            <Stack spacing={2}>
              {(categories || []).map((c: any) => (
                <Stack key={c.id || c._id} direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ xs: 'flex-start', sm: 'center' }}>
                  <Typography variant="body2" sx={{ minWidth: 180, fontWeight: 600 }}>
                    {c.name}
                  </Typography>
                  <TextField
                    label="Per-claim limit (₹)"
                    type="number"
                    defaultValue={c.perClaimLimit}
                    onBlur={(e) => save.mutate({ kind: 'category', patch: { id: c.id || c._id, body: { perClaimLimit: Number(e.target.value) } } })}
                    sx={{ width: 160 }}
                    size="small"
                  />
                  <TextField
                    label="Monthly limit (₹)"
                    type="number"
                    defaultValue={c.monthlyLimit}
                    onBlur={(e) => save.mutate({ kind: 'category', patch: { id: c.id || c._id, body: { monthlyLimit: Number(e.target.value) } } })}
                    sx={{ width: 160 }}
                    size="small"
                  />
                </Stack>
              ))}
            </Stack>
          )}
          {tab === 4 && (
            <Stack spacing={2}>
              {(locations || []).map((l: any) => (
                <Card key={l.id || l._id} variant="outlined">
                  <CardContent>
                    <Typography variant="subtitle2">{l.name}</Typography>
                    <TextField
                      label="Approved IP ranges (comma-separated CIDR)"
                      defaultValue={(l.ipRanges || []).join(', ')}
                      onBlur={(e) =>
                        save.mutate({
                          kind: 'location',
                          patch: {
                            id: l.id || l._id,
                            body: { ipRanges: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) },
                          },
                        })
                      }
                      fullWidth
                      size="small"
                      sx={{ mt: 1 }}
                    />
                  </CardContent>
                </Card>
              ))}
              <Alert severity="info" sx={{ borderRadius: 3 }}>
                Office check-in requires the employee's network IP to match one of these ranges. IP matching is a network
                check, not proof of physical presence.
              </Alert>
            </Stack>
          )}

          {tab === 5 && (
            <Stack spacing={2}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Typography variant="subtitle1">Published policies</Typography>
                <Button
                  variant="contained"
                  onClick={() => {
                    setPolForm({ title: '', category: 'OTHER', effectiveDate: new Date().toISOString().slice(0, 10), summary: '', requiresAcknowledgement: true });
                    setPolicyFor({});
                  }}
                >
                  Publish policy
                </Button>
              </Stack>
              {(policies || []).map((p: any) => {
                const ack = ackReport?.find((a: any) => a.policyId === p.id);
                return (
                  <Stack key={p.id} direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1} sx={{ borderBottom: '1px solid', borderColor: 'divider', pb: 1.5 }}>
                    <Box>
                      <Typography variant="subtitle2">
                        {p.title} · v{p.version}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {prettyStatus(p.category)} · effective {fmtDate(p.effectiveDate)}
                        {ack ? ` · acknowledged ${ack.acknowledged}/${ack.total}` : ''}
                      </Typography>
                    </Box>
                    <Stack direction="row" spacing={1}>
                      <Button
                        size="small"
                        onClick={() => {
                          setPolForm({
                            title: p.title,
                            category: p.category,
                            effectiveDate: new Date().toISOString().slice(0, 10),
                            summary: p.summary || '',
                            requiresAcknowledgement: p.requiresAcknowledgement,
                          });
                          setPolicyFor(p);
                        }}
                      >
                        New version
                      </Button>
                      <Button size="small" color="error" onClick={() => archivePolicy.mutate(p.id)}>
                        Archive
                      </Button>
                    </Stack>
                  </Stack>
                );
              })}
              {(policies || []).length === 0 && (
                <Typography variant="body2" color="text.secondary">
                  No published policies yet.
                </Typography>
              )}
            </Stack>
          )}

          {tab === 6 && (
            <Stack spacing={2}>
              <Alert severity="info" sx={{ borderRadius: 3 }}>
                Templates are versioned — editing the body creates a new version used for all future letters.
                Placeholders like <code>{'{{employee_name}}'}</code> are filled at generation time.
              </Alert>
              {(templates || []).map((t: any) => (
                <Stack key={t._id || t.id} direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1} sx={{ borderBottom: '1px solid', borderColor: 'divider', pb: 1.5 }}>
                  <Box>
                    <Typography variant="subtitle2">
                      {t.name} · v{t.version}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {prettyStatus(t.type)} · updated {fmtDate(t.updatedAt || t.createdAt)}
                    </Typography>
                  </Box>
                  <Button
                    size="small"
                    onClick={() => {
                      setTplFor(t);
                      setTplBody(t.body);
                      setTplChangelog('');
                    }}
                  >
                    Edit body
                  </Button>
                </Stack>
              ))}
              {(templates || []).length === 0 && (
                <Typography variant="body2" color="text.secondary">
                  No templates yet — default templates are created automatically with the first generated letter.
                </Typography>
              )}
            </Stack>
          )}
        </CardContent>
      </Card>

      {/* publish / new-version policy dialog */}
      <Dialog open={!!policyFor} onClose={() => setPolicyFor(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{policyFor?.id ? `New version — ${policyFor.title}` : 'Publish policy'}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Title" value={polForm.title} onChange={(e) => setPolForm({ ...polForm, title: e.target.value })} fullWidth required />
            <TextField select label="Category" value={polForm.category} onChange={(e) => setPolForm({ ...polForm, category: e.target.value })} fullWidth>
              {POLICY_CATEGORIES.map((c) => (
                <MenuItem key={c} value={c}>
                  {prettyStatus(c)}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              label="Effective date"
              type="date"
              value={polForm.effectiveDate}
              onChange={(e) => setPolForm({ ...polForm, effectiveDate: e.target.value })}
              InputLabelProps={{ shrink: true }}
              fullWidth
            />
            <TextField label="Summary" multiline minRows={2} value={polForm.summary} onChange={(e) => setPolForm({ ...polForm, summary: e.target.value })} fullWidth />
            <FormControlLabel
              control={
                <Switch checked={polForm.requiresAcknowledgement} onChange={(e) => setPolForm({ ...polForm, requiresAcknowledgement: e.target.checked })} />
              }
              label="Requires acknowledgement from every employee"
            />
            <Button variant="outlined" component="label" sx={{ py: 1.5, borderStyle: 'dashed' }}>
              {polFile ? `📎 ${polFile.name}` : 'Upload policy document (PDF/DOCX)'}
              <input
                type="file"
                hidden
                accept=".pdf,.docx"
                onChange={(e) => setPolFile(e.target.files?.[0] || null)}
              />
            </Button>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPolicyFor(null)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={polBusy || polForm.title.length < 3}
            onClick={publishPolicy}
          >
            {polBusy ? 'Publishing…' : policyFor?.id ? 'Publish new version' : 'Publish'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* template editor dialog */}
      <Dialog open={!!tplFor} onClose={() => setTplFor(null)} maxWidth="md" fullWidth>
        <DialogTitle>
          {tplFor?.name} — v{tplFor?.version}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label="Template body"
              multiline
              minRows={16}
              value={tplBody}
              onChange={(e) => setTplBody(e.target.value)}
              fullWidth
              slotProps={{ input: { style: { fontFamily: 'monospace', fontSize: 13 } } }}
            />
            <TextField
              label="Changelog note"
              value={tplChangelog}
              onChange={(e) => setTplChangelog(e.target.value)}
              fullWidth
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setTplFor(null)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={saveTemplate.isPending || tplBody.trim().length < 20 || tplBody === tplFor?.body}
            onClick={() => saveTemplate.mutate()}
          >
            Save as new version
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}
