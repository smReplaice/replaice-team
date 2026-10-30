import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { DataGrid, GridColDef, GridRenderCellParams } from '@mui/x-data-grid';
import LaptopIcon from '@mui/icons-material/Laptop';
import { api, apiError } from '../api/client';
import { Page, StatCard, StatusChip, fmtDate, useFeedback, prettyStatus, Loading } from '../components/ui';
import { useAuth } from '../store/auth';

const TYPES = ['LAPTOP', 'MONITOR', 'SOFTWARE_LICENSE', 'PHONE', 'TABLET', 'PERIPHERAL', 'FURNITURE', 'OTHER'];

export default function AssetAdminPage() {
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const { user } = useAuth();
  const [createOpen, setCreateOpen] = useState(false);
  const [assignFor, setAssignFor] = useState<any | null>(null);
  const [assignForm, setAssignForm] = useState({ employeeId: '', notes: '' });
  const [returnFor, setReturnFor] = useState<any | null>(null);
  const [returnForm, setReturnForm] = useState({ condition: 'GOOD', notes: '' });
  const [form, setForm] = useState({ type: 'LAPTOP', name: '', model: '', serialNumber: '', manufacturer: '', purchaseDate: '', warrantyExpiry: '', purchaseCost: '', vendor: '', licenseKey: '', licenseExpiry: '' });

  const canManage = user?.roles.some((r) => ['HR_ADMIN', 'SUPER_ADMIN', 'MANAGER'].includes(r));

  const { data: assets, isLoading } = useQuery({
    queryKey: ['assets'],
    queryFn: () => api.get('/assets').then((r) => r.data),
  });
  const { data: stats } = useQuery({
    queryKey: ['asset-stats'],
    queryFn: () => api.get('/assets/dashboard').then((r) => r.data),
    enabled: canManage,
  });
  const { data: people } = useQuery({
    queryKey: ['vibes-people'],
    queryFn: () => api.get('/employees').then((r) => r.data.filter((e: any) => e.status !== 'EXITED')),
    enabled: !!assignFor,
  });

  const create = useMutation({
    mutationFn: () => api.post('/assets', { ...form, purchaseCost: form.purchaseCost ? Number(form.purchaseCost) : undefined }),
    onSuccess: () => { feedback.show('Asset created'); setCreateOpen(false); setForm({ ...form, name: '', serialNumber: '', model: '' }); queryClient.invalidateQueries(); },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const assign = useMutation({
    mutationFn: () => api.post(`/assets/${assignFor.id}/assign`, assignForm),
    onSuccess: () => { feedback.show('Asset assigned — employee notified to acknowledge'); setAssignFor(null); queryClient.invalidateQueries(); },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const returnAsset = useMutation({
    mutationFn: () => api.post(`/assets/${returnFor.id}/return`, returnForm),
    onSuccess: () => { feedback.show('Asset returned'); setReturnFor(null); queryClient.invalidateQueries(); },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const columns: GridColDef[] = [
    { field: 'assetTag', headerName: 'Tag', width: 100 },
    { field: 'name', headerName: 'Asset', flex: 1 },
    { field: 'type', headerName: 'Type', width: 130, renderCell: (p) => <Chip label={prettyStatus(p.value)} size="small" variant="outlined" sx={{ borderRadius: 1.5 }} /> },
    { field: 'serialNumber', headerName: 'S/N', width: 130 },
    { field: 'assignedToName', headerName: 'Assigned to', width: 150 },
    { field: 'warrantyExpiry', headerName: 'Warranty', width: 110, renderCell: (p) => p.value ? fmtDate(p.value) : '—' },
    { field: 'status', headerName: 'Status', width: 110, renderCell: (p: GridRenderCellParams) => <StatusChip status={p.value} /> },
    ...(canManage ? [{
      field: '_', headerName: '', width: 160, sortable: false,
      renderCell: (p: any) => (
        <Stack direction="row" spacing={0.5}>
          {p.row.status === 'IN_STOCK' && <Button size="small" variant="contained" onClick={() => setAssignFor(p.row)}>Assign</Button>}
          {p.row.status === 'ASSIGNED' && <Button size="small" variant="outlined" color="warning" onClick={() => setReturnFor(p.row)}>Return</Button>}
        </Stack>
      ),
    }] : []),
  ];

  if (isLoading) return <Loading label="Loading assets…" />;

  return (
    <Page
      title="IT Assets"
      subtitle="Laptops, monitors, licenses — track serials, warranties, handovers and returns"
      actions={canManage && <Button variant="contained" startIcon={<LaptopIcon />} onClick={() => setCreateOpen(true)}>+ Add Asset</Button>}
    >
      {feedback.node}
      <Stack spacing={3}>
        {canManage && stats && (
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4,1fr)' }, gap: 2 }}>
            <StatCard label="Total assets" value={stats.byStatus.reduce((a: number, s: any) => a + s.count, 0)} />
            <StatCard label="Assigned" value={stats.byStatus.find((s: any) => s._id === 'ASSIGNED')?.count ?? 0} color="primary" />
            <StatCard label="In stock" value={stats.byStatus.find((s: any) => s._id === 'IN_STOCK')?.count ?? 0} color="success" />
            <StatCard label="Warranty expiring ≤90d" value={stats.expiringSoon} color="warning" />
          </Box>
        )}
        <Card sx={{ height: 560 }}>
          <DataGrid
            rows={(assets || []).map((a: any) => ({ ...a, id: a.id || a._id }))}
            columns={columns}
            disableRowSelectionOnClick
            sx={{ border: 0 }}
          />
        </Card>
      </Stack>

      {/* create */}
      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Add asset</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label="Type" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} fullWidth>
              {TYPES.map((t) => <MenuItem key={t} value={t}>{prettyStatus(t)}</MenuItem>)}
            </TextField>
            <TextField label="Name (e.g. MacBook Pro 14 M3)" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} fullWidth required />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Model" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} fullWidth />
              <TextField label="Serial number" value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} fullWidth />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Manufacturer" value={form.manufacturer} onChange={(e) => setForm({ ...form, manufacturer: e.target.value })} fullWidth />
              <TextField label="Vendor" value={form.vendor} onChange={(e) => setForm({ ...form, vendor: e.target.value })} fullWidth />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Purchase date" type="date" value={form.purchaseDate} onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth />
              <TextField label="Warranty expiry" type="date" value={form.warrantyExpiry} onChange={(e) => setForm({ ...form, warrantyExpiry: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth />
            </Stack>
            {form.type === 'SOFTWARE_LICENSE' && (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField label="License key" value={form.licenseKey} onChange={(e) => setForm({ ...form, licenseKey: e.target.value })} fullWidth />
                <TextField label="License expiry" type="date" value={form.licenseExpiry} onChange={(e) => setForm({ ...form, licenseExpiry: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth />
              </Stack>
            )}
            <TextField label="Purchase cost (₹)" type="number" value={form.purchaseCost} onChange={(e) => setForm({ ...form, purchaseCost: e.target.value })} fullWidth />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button variant="contained" disabled={create.isPending || !form.name} onClick={() => create.mutate()}>Create</Button>
        </DialogActions>
      </Dialog>

      {/* assign */}
      <Dialog open={!!assignFor} onClose={() => setAssignFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Assign — {assignFor?.name}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label="Employee" value={assignForm.employeeId} onChange={(e) => setAssignForm({ ...assignForm, employeeId: e.target.value })} fullWidth required>
              {(people || []).map((p: any) => <MenuItem key={p.id} value={p.id}>{p.fullName} — {p.designation}</MenuItem>)}
            </TextField>
            <TextField label="Notes (optional)" multiline minRows={1} value={assignForm.notes} onChange={(e) => setAssignForm({ ...assignForm, notes: e.target.value })} fullWidth />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAssignFor(null)}>Cancel</Button>
          <Button variant="contained" disabled={!assignForm.employeeId || assign.isPending} onClick={() => assign.mutate()}>Assign & notify</Button>
        </DialogActions>
      </Dialog>

      {/* return */}
      <Dialog open={!!returnFor} onClose={() => setReturnFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Return — {returnFor?.name}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label="Condition" value={returnForm.condition} onChange={(e) => setReturnForm({ ...returnForm, condition: e.target.value })} fullWidth>
              {['GOOD', 'FAIR', 'DAMAGED', 'MISSING_PARTS'].map((c) => <MenuItem key={c} value={c}>{prettyStatus(c)}</MenuItem>)}
            </TextField>
            <TextField label="Notes" multiline minRows={1} value={returnForm.notes} onChange={(e) => setReturnForm({ ...returnForm, notes: e.target.value })} fullWidth />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReturnFor(null)}>Cancel</Button>
          <Button variant="contained" disabled={returnAsset.isPending} onClick={() => returnAsset.mutate()}>Confirm return</Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}
