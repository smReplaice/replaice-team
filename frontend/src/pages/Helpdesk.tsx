import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  CardContent,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { DataGrid, GridColDef, GridRenderCellParams } from '@mui/x-data-grid';
import { api, apiError } from '../api/client';
import { Page, StatusChip, fmtDate, prettyStatus, useFeedback } from '../components/ui';
import { useAuth } from '../store/auth';

const CATEGORIES = [
  ['DOCUMENT_REQUEST', 'Document request'],
  ['POLICY_QUERY', 'Policy query'],
  ['ATTENDANCE_ISSUE', 'Attendance issue'],
  ['LEAVE_CLARIFICATION', 'Leave clarification'],
  ['REIMBURSEMENT_QUERY', 'Reimbursement query'],
  ['PAYROLL_QUERY', 'Payroll query'],
  ['GENERAL', 'General support'],
];

export default function HelpdeskPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const isHR = user?.roles.some((r) => ['HR_ADMIN', 'SUPER_ADMIN'].includes(r));
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ category: 'GENERAL', subject: '', description: '', priority: 'NORMAL' });
  const [openTicket, setOpenTicket] = useState<any | null>(null);
  const [comment, setComment] = useState('');

  const { data: tickets, isLoading } = useQuery({
    queryKey: ['tickets'],
    queryFn: () => api.get('/helpdesk/tickets').then((r) => r.data),
  });

  const create = useMutation({
    mutationFn: () => api.post('/helpdesk/tickets', form),
    onSuccess: () => {
      feedback.show('Ticket created — HR will get back to you');
      setOpen(false);
      setForm({ category: 'GENERAL', subject: '', description: '', priority: 'NORMAL' });
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const addComment = useMutation({
    mutationFn: () => api.post(`/helpdesk/tickets/${openTicket._id}/comments`, { body: comment }),
    onSuccess: () => {
      setComment('');
      feedback.show('Reply sent');
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const columns: GridColDef[] = [
    { field: 'ticketNumber', headerName: '#', width: 100 },
    { field: 'subject', headerName: 'Subject', flex: 1 },
    ...(isHR ? [{ field: 'employeeName', headerName: 'Raised by', width: 160 }] : []),
    { field: 'category', headerName: 'Category', width: 180, renderCell: (p) => prettyStatus(p.value) },
    { field: 'createdAt', headerName: 'Opened', width: 120, renderCell: (p) => fmtDate(p.value) },
    {
      field: 'status',
      headerName: 'Status',
      width: 150,
      renderCell: (p: GridRenderCellParams) => (
        <Stack>
          <StatusChip status={p.value} />
          {p.row.slaBreached && <StatusChip status="SLA_BREACHED" />}
        </Stack>
      ),
    },
  ];

  return (
    <Page
      title="HR Helpdesk"
      subtitle="Document requests, payroll queries and general HR support"
      actions={
        <Button variant="contained" onClick={() => setOpen(true)}>
          New ticket
        </Button>
      }
    >
      {feedback.node}
      <Stack spacing={2}>
        <Card sx={{ height: 480 }}>
          <DataGrid
            rows={(tickets || []).map((t: any) => ({ ...t, id: t._id }))}
            columns={columns}
            loading={isLoading}
            onRowClick={(p) => setOpenTicket(p.row)}
            disableRowSelectionOnClick
            sx={{ border: 0, cursor: 'pointer' }}
          />
        </Card>
      </Stack>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>New HR ticket</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} fullWidth>
              {CATEGORIES.map(([v, l]) => (
                <MenuItem key={v} value={v}>
                  {l}
                </MenuItem>
              ))}
            </TextField>
            <TextField select label="Priority" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} fullWidth>
              {['LOW', 'NORMAL', 'HIGH'].map((p) => (
                <MenuItem key={p} value={p}>
                  {p}
                </MenuItem>
              ))}
            </TextField>
            <TextField label="Subject" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} fullWidth />
            <TextField label="Describe your request (min 10 chars)" multiline minRows={4} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} fullWidth />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="contained" disabled={create.isPending || form.subject.length < 5 || form.description.length < 10} onClick={() => create.mutate()}>
            Submit
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!openTicket} onClose={() => setOpenTicket(null)} maxWidth="sm" fullWidth>
        {openTicket && (
          <>
            <DialogTitle>
              {openTicket.ticketNumber} · {prettyStatus(openTicket.category)}
            </DialogTitle>
            <DialogContent>
              <Stack spacing={2}>
                <Typography variant="body1" fontWeight={600}>
                  {openTicket.subject}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {openTicket.description}
                </Typography>
                <Stack spacing={1}>
                  <Typography variant="subtitle2">Conversation</Typography>
                  {(openTicket.comments || []).map((c: any, i: number) => (
                    <Card key={i} variant="outlined" sx={{ p: 1.5 }}>
                      <Typography variant="body2">{c.body}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {fmtDate(c.at)}
                      </Typography>
                    </Card>
                  ))}
                </Stack>
                <TextField label="Add a reply" multiline minRows={2} value={comment} onChange={(e) => setComment(e.target.value)} fullWidth />
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setOpenTicket(null)}>Close</Button>
              <Button variant="contained" disabled={comment.trim().length < 1 || addComment.isPending} onClick={() => addComment.mutate()}>
                Send reply
              </Button>
            </DialogActions>
          </>
        )}
      </Dialog>
    </Page>
  );
}
