import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Grid, LinearProgress,
  MenuItem, Paper, Skeleton, Stack, Table, TableBody, TableCell, TableHead, TableRow, TableContainer, TextField, Typography,
} from '@mui/material';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import PublishIcon from '@mui/icons-material/Publish';
import DownloadIcon from '@mui/icons-material/Download';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import { api, apiError } from '../api/client';
import { Page, StatCard, StatusChip, useFeedback } from '../components/ui';
import { useAuth } from '../store/auth';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pretty = (s?: string) => (s || '').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const now = new Date();
const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1); // default: last completed payroll month

export default function PayslipAdminPage() {
  const feedback = useFeedback();
  const queryClient = useQueryClient();
  const bulkInput = useRef<HTMLInputElement>(null);
  const singleInput = useRef<HTMLInputElement>(null);

  const [year, setYear] = useState(String(prev.getFullYear()));
  const [month, setMonth] = useState(String(prev.getMonth() + 1));
  const [search, setSearch] = useState('');
  const [employmentStatus, setEmploymentStatus] = useState('');
  const [bulkResult, setBulkResult] = useState<any | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [singleFor, setSingleFor] = useState<any | null>(null);
  const [historyFor, setHistoryFor] = useState<any | null>(null);

  const params = { year, month, search: search || undefined, employmentStatus: employmentStatus || undefined };

  const { data: dash } = useQuery({
    queryKey: ['payslip-dash', year, month],
    queryFn: () => api.get('/payslips/dashboard', { params: { year, month } }).then((r) => r.data),
  });
  const { user } = useAuth();
  const isSuperAdmin = (user?.roles || []).includes('SUPER_ADMIN');
  const { data: access } = useQuery({
    queryKey: ['payslip-access'],
    queryFn: () => api.get('/payslips/access').then((r) => r.data),
    enabled: isSuperAdmin,
  });
  const { data: employees } = useQuery({
    queryKey: ['payslip-employees'],
    queryFn: () => api.get('/employees').then((r) => r.data),
    enabled: isSuperAdmin,
  });
  const saveAccess = useMutation({
    mutationFn: (employeeIds: string[]) => api.put('/payslips/access', { employeeIds }),
    onSuccess: () => { feedback.show('Payslip access updated'); queryClient.invalidateQueries({ queryKey: ['payslip-access'] }); },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const { data: rows, isLoading } = useQuery({
    queryKey: ['payslip-hr', params],
    queryFn: () => api.get('/payslips/hr', { params }).then((r) => r.data),
  });

  const { data: history } = useQuery({
    queryKey: ['payslip-history', historyFor?.employeeId],
    queryFn: () => api.get(`/payslips/history/${historyFor.employeeId}`).then((r) => r.data),
    enabled: !!historyFor,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['payslip-dash'] });
    queryClient.invalidateQueries({ queryKey: ['payslip-hr'] });
  };

  const bulkUpload = useMutation({
    mutationFn: (files: File[]) => {
      const fd = new FormData();
      files.forEach((f) => fd.append('files', f));
      return api.post(`/payslips/upload-preview?year=${year}&month=${month}`, fd).then((r) => r.data);
    },
    onSuccess: (d) => {
      setBulkResult(d);
      feedback.show(`${d.rows.filter((r: any) => r.draftId).length} draft(s) created — review below, then publish`);
      invalidate();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const singleUpload = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append('file', file);
      return api.post(`/payslips/upload-single?employeeId=${singleFor.employeeId}&year=${year}&month=${month}`, fd).then((r) => r.data);
    },
    onSuccess: () => { feedback.show('Payslip uploaded as draft'); setSingleFor(null); invalidate(); },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const publish = useMutation({
    mutationFn: (ids: string[]) => api.post('/payslips/publish', { ids }).then((r) => r.data),
    onSuccess: (d) => { feedback.show(`${d.published} payslip(s) published — employees notified 📧`); invalidate(); },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const unpublish = useMutation({
    mutationFn: ({ id, reason }: any) => api.post(`/payslips/${id}/unpublish`, { reason }),
    onSuccess: () => { feedback.show('Unpublished'); invalidate(); },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const replace = useMutation({
    mutationFn: ({ id, file, justification }: any) => {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('justification', justification);
      return api.post(`/payslips/${id}/replace`, fd).then((r) => r.data);
    },
    onSuccess: () => { feedback.show('Replaced — old version retained in history'); invalidate(); },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const movePeriod = useMutation({
    mutationFn: ({ id, year: y, month: m, reason }: any) => api.post(`/payslips/${id}/move-period`, { year: y, month: m, justification: reason }).then((r) => r.data),
    onSuccess: (d) => { feedback.show(`Moved to ${d.year}-${String(d.month).padStart(2, '0')} as draft — review and publish`); invalidate(); },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const exportXlsx = useMutation({
    mutationFn: () => api.get('/payslips/export', { params: { year, month } }).then((r) => r.data),
    onSuccess: (d) => { window.open(d.url, '_blank'); feedback.show(`Export ready (${d.count} rows)`); },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const preview = async (id: string) => {
    try {
      const d = await api.get(`/payslips/url/${id}`).then((r) => r.data);
      setPreviewUrl(d.url);
    } catch (e) { feedback.show(apiError(e), true); }
  };

  const draftIds = (rows || []).filter((r: any) => r.status === 'DRAFT').map((r: any) => r.payslipId);

  return (
    <Page
      title="Payslip Management"
      subtitle="Upload, validate, publish and track monthly salary documents"
      actions={
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => exportXlsx.mutate()} disabled={exportXlsx.isPending} sx={{ borderRadius: 2 }}>
            Export status
          </Button>
          <Button variant="contained" startIcon={<UploadFileIcon />} onClick={() => bulkInput.current?.click()} sx={{ borderRadius: 2 }}>
            Bulk upload (PDF/ZIP)
          </Button>
          <input ref={bulkInput} type="file" hidden multiple accept=".pdf,.zip"
            onChange={(e) => { const fs = e.target.files; e.target.value = ''; if (fs?.length) bulkUpload.mutate(Array.from(fs)); }} />
        </Stack>
      }
    >
      <Stack spacing={3}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
          <TextField select label="Year" value={year} onChange={(e) => setYear(e.target.value)} sx={{ minWidth: 120 }} size="small">
            {Array.from({ length: 5 }, (_, i) => now.getFullYear() - i).map((y) => <MenuItem key={y} value={y}>{y}</MenuItem>)}
          </TextField>
          <TextField select label="Month" value={month} onChange={(e) => setMonth(e.target.value)} sx={{ minWidth: 150 }} size="small">
            {MONTHS.map((m, i) => <MenuItem key={m} value={i + 1}>{m}</MenuItem>)}
          </TextField>
          <Box sx={{ flex: 1 }} />
          {draftIds.length > 0 && (
            <Button variant="contained" color="success" startIcon={<PublishIcon />} onClick={() => publish.mutate(draftIds)} sx={{ borderRadius: 2 }}>
              Publish all drafts ({draftIds.length})
            </Button>
          )}
        </Stack>

        {isSuperAdmin && (
          <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
              <Typography variant="subtitle2" fontWeight={800} sx={{ minWidth: 220 }}>
                🔐 Payslip access authorization
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
                Role alone never grants payslip access — only people listed here (plus Super Admins) can manage or view others' payslips.
                Currently: {(access?.authorized || []).map((a: any) => a.fullName).join(', ') || 'nobody (Super Admins only)'}.
              </Typography>
              <Button size="small" variant="outlined" sx={{ borderRadius: 2 }} onClick={() => {
                const list = (employees || []).filter((e: any) => e.status !== 'EXITED').map((e: any) => `${e.fullName} (${e.employeeCode})`).join('\n');
                const name = window.prompt('Authorize payslip managers — paste employee names, one per line (replaces the current list):\n\n' + list);
                if (name === null) return;
                const picked = name.split('\n').map((x) => x.trim().split(' (')[0]).filter(Boolean)
                  .map((n) => (employees || []).find((e: any) => e.fullName === n)).filter(Boolean).map((e: any) => e.employeeId || e.id);
                saveAccess.mutate(picked);
              }}>Manage authorized people</Button>
            </Stack>
          </Paper>
        )}

        <Grid container spacing={1.5}>
          <Grid item xs={6} sm={4} md={2.4}><StatCard label="Eligible employees" value={dash?.totalEligibleEmployees ?? '—'} color="primary" /></Grid>
          <Grid item xs={6} sm={4} md={2.4}><StatCard label="Uploaded" value={dash?.uploadedPayslips ?? '—'} color="primary" /></Grid>
          <Grid item xs={6} sm={4} md={2.4}><StatCard label="Published" value={dash?.publishedPayslips ?? '—'} color="success" /></Grid>
          <Grid item xs={6} sm={4} md={2}><StatCard label="Drafts" value={dash?.draftPayslips ?? '—'} color="warning" /></Grid>
          <Grid item xs={6} sm={4} md={2}><StatCard label="Unpublished" value={dash?.unpublishedPayslips ?? '—'} color="error" /></Grid>
          <Grid item xs={6} sm={4} md={2}><StatCard label="Pending upload" value={dash?.pendingUploads ?? '—'} color="error" /></Grid>
          <Grid item xs={6} sm={4} md={2}><StatCard label="Completion" value={`${dash?.publicationCompletion ?? 0}%`} color="success" /></Grid>
        </Grid>

        {bulkUpload.isPending && <LinearProgress sx={{ borderRadius: 1 }} />}

        {bulkResult && (
          <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
              <Typography variant="subtitle2" fontWeight={800}>Upload preview — {MONTHS[Number(month) - 1]} {year}</Typography>
              <Box sx={{ flex: 1 }} />
              <Button size="small" onClick={() => setBulkResult(null)}>Dismiss</Button>
            </Stack>
            <TableContainer sx={{ maxHeight: 260 }}>
              <Table size="small" stickyHeader>
                <TableHead><TableRow>{['File', 'Employee', 'Period', 'Status', 'Issues / next step'].map((h) => <TableCell key={h}><b>{h}</b></TableCell>)}</TableRow></TableHead>
                <TableBody>
                  {bulkResult.rows.map((r: any, i: number) => (
                    <TableRow key={i}>
                      <TableCell>{r.fileName}</TableCell>
                      <TableCell>{r.employeeName || <Chip size="small" color="warning" label="unmatched" />}</TableCell>
                      <TableCell>{MONTHS[r.month - 1]} {r.year}</TableCell>
                      <TableCell><Chip size="small" color={r.draftId ? 'success' : r.status === 'ERROR' ? 'error' : 'warning'} label={pretty(r.status)} /></TableCell>
                      <TableCell style={{ fontSize: 12 }}>{(r.issues || []).join('; ') || 'Draft saved — publish when ready'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            <Typography variant="caption" color="text.secondary">
              Matched files are saved as drafts only — nothing reaches employees until you publish. Unmatched files were not stored; upload them individually against an employee.
            </Typography>
          </Paper>
        )}

        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5}>
          <TextField label="Search name / employee code" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 260 }} size="small" />
          <TextField select label="Employment status" value={employmentStatus} onChange={(e) => setEmploymentStatus(e.target.value)} sx={{ minWidth: 170 }} size="small">
            <MenuItem value="">All</MenuItem>
            {['PROBATION', 'CONFIRMED', 'NOTICE_PERIOD', 'EXITED'].map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}
          </TextField>
        </Stack>

        {isLoading ? <Skeleton variant="rounded" height={400} /> : (
          <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 3 }}>
            <Table size="small">
              <TableHead><TableRow>{['Employee', 'Code', 'Status', 'Payslip', 'Actions'].map((h) => <TableCell key={h}><b>{h}</b></TableCell>)}</TableRow></TableHead>
              <TableBody>
                {(rows || []).map((r: any) => (
                  <TableRow key={r.employeeId} hover>
                    <TableCell>{r.fullName}</TableCell>
                    <TableCell>{r.employeeCode}</TableCell>
                    <TableCell><Chip size="small" variant="outlined" label={pretty(r.employmentStatus)} /></TableCell>
                    <TableCell>
                      {r.payslipId ? (
                        <Stack spacing={0.5}>
                          <StatusChip status={r.status} />
                          <Typography variant="caption" color="text.secondary">v{r.version} · {r.fileName}</Typography>
                        </Stack>
                      ) : (
                        <Chip size="small" color="default" variant="outlined" label="pending upload" />
                      )}
                    </TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={0.5}>
                        {!r.payslipId && (
                          <Button size="small" variant="outlined" onClick={() => setSingleFor(r)}>Upload</Button>
                        )}
                        {r.payslipId && r.status === 'DRAFT' && (
                          <Button size="small" variant="contained" color="success" onClick={() => publish.mutate([r.payslipId])}>Publish</Button>
                        )}
                        {r.payslipId && r.status === 'UNPUBLISHED' && (
                          <Button size="small" variant="contained" color="success" onClick={() => publish.mutate([r.payslipId])}>Republish</Button>
                        )}
                        {r.payslipId && (
                          <>
                            <Button size="small" startIcon={<PictureAsPdfIcon />} onClick={() => preview(r.payslipId)}>Preview</Button>
                            <Button size="small" onClick={() => setHistoryFor(r)}>History</Button>
                            <Button size="small" onClick={() => {
                              const reason = window.prompt('Justification for replacing this payslip (mandatory):');
                              if (!reason || reason.trim().length < 5) return;
                              const input = document.createElement('input');
                              input.type = 'file'; input.accept = '.pdf';
                              input.onchange = () => { const f = input.files?.[0]; if (f) replace.mutate({ id: r.payslipId, file: f, justification: reason }); };
                              input.click();
                            }}>Replace</Button>
                            {r.status === 'PUBLISHED' && (
                              <Button size="small" color="error" onClick={() => {
                                const reason = window.prompt('Reason for unpublishing (mandatory):');
                                if (reason && reason.trim().length >= 5) unpublish.mutate({ id: r.payslipId, reason });
                              }}>Unpublish</Button>
                            )}
                            {r.payslipId && (
                              <Button size="small" onClick={() => {
                                const y = window.prompt('Move to which YEAR? (e.g. 2026)', String(year));
                                if (!y) return;
                                const m = window.prompt('Move to which MONTH? (1-12, e.g. 11 for November)');
                                if (!m) return;
                                const reason = window.prompt('Why is this payslip being moved to another period? (mandatory)');
                                if (reason && reason.trim().length >= 5) movePeriod.mutate({ id: r.payslipId, year: Number(y), month: Number(m), reason });
                              }}>Move period</Button>
                            )}
                          </>
                        )}
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Stack>

      {/* individual upload dialog */}
      {singleFor && (
        <Dialog open onClose={() => setSingleFor(null)} maxWidth="xs" fullWidth>
          <DialogTitle>Upload payslip — {singleFor.fullName}</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Alert severity="info" sx={{ borderRadius: 2 }}>Period: {MONTHS[Number(month) - 1]} {year}. Saved as draft — publish after review.</Alert>
              <Button variant="outlined" component="label" startIcon={<UploadFileIcon />}>
                Choose PDF
                <input ref={singleInput} type="file" hidden accept=".pdf"
                  onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) singleUpload.mutate(f); }} />
              </Button>
              {singleUpload.isPending && <LinearProgress sx={{ borderRadius: 1 }} />}
            </Stack>
          </DialogContent>
          <DialogActions><Button onClick={() => setSingleFor(null)}>Close</Button></DialogActions>
        </Dialog>
      )}

      {/* per-employee all-period history */}
      <Dialog open={!!historyFor} onClose={() => setHistoryFor(null)} maxWidth="md" fullWidth>
        <DialogTitle>Payslip history — {historyFor?.fullName}</DialogTitle>
        <DialogContent>
          {history?.employee && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              {history.employee.employeeCode} · {pretty(history.employee.status)} · {history.payslips.length} document(s) across all payroll periods
            </Typography>
          )}
          <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2, maxHeight: 420 }}>
            <Table size="small" stickyHeader>
              <TableHead><TableRow>{['Period', 'Version', 'Status', 'File', 'Uploaded', 'Published', 'Note'].map((h) => <TableCell key={h}><b>{h}</b></TableCell>)}</TableRow></TableHead>
              <TableBody>
                {(history?.payslips || []).map((h: any) => (
                  <TableRow key={h.id}>
                    <TableCell><b>{h.monthName} {h.year}</b></TableCell>
                    <TableCell>v{h.version}</TableCell>
                    <TableCell><StatusChip status={h.status} /></TableCell>
                    <TableCell style={{ fontSize: 12 }}>{h.fileName}</TableCell>
                    <TableCell style={{ fontSize: 12 }}>{h.uploadedAt ? new Date(h.uploadedAt).toLocaleDateString('en-IN') : '—'}{h.uploadedByName ? ` (${h.uploadedByName})` : ''}</TableCell>
                    <TableCell style={{ fontSize: 12 }}>{h.publishedAt ? new Date(h.publishedAt).toLocaleDateString('en-IN') : '—'}</TableCell>
                    <TableCell style={{ fontSize: 12 }}>{h.justification || (h.replacesPayslipId ? 'replacement' : '')}</TableCell>
                  </TableRow>
                ))}
                {history && !history.payslips?.length && (
                  <TableRow><TableCell colSpan={7}><Typography variant="body2" color="text.secondary">No payslips uploaded for this employee in any period.</Typography></TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </DialogContent>
        <DialogActions><Button onClick={() => setHistoryFor(null)}>Close</Button></DialogActions>
      </Dialog>

      {/* preview drawer */}
      <Dialog open={!!previewUrl} onClose={() => setPreviewUrl(null)} maxWidth="lg" fullWidth>
        <DialogTitle>Payslip preview</DialogTitle>
        <DialogContent>
          {previewUrl && <Box component="iframe" src={previewUrl} title="payslip" sx={{ width: '100%', height: '80vh', borderRadius: 2, border: '1px solid', borderColor: 'divider' }} />}
        </DialogContent>
        <DialogActions><Button onClick={() => setPreviewUrl(null)}>Close</Button></DialogActions>
      </Dialog>
    </Page>
  );
}
