import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert, Box, Button, Card, CardActionArea, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Drawer, FormControlLabel, Grid, IconButton, InputAdornment, LinearProgress, List, ListItemButton,
  MenuItem, Checkbox as MuiCheckbox, Paper, Select, Slider, Stack, Tab, Tabs, TextField, ToggleButton,
  ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import { DataGrid, GridColDef } from '@mui/x-data-grid';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import TodayIcon from '@mui/icons-material/Today';
import AddTaskIcon from '@mui/icons-material/AddTask';
import KanbanIcon from '@mui/icons-material/ViewKanban';
import ListIcon from '@mui/icons-material/ViewList';
import TableIcon from '@mui/icons-material/TableChart';
import SummarizeIcon from '@mui/icons-material/Summarize';
import InsightsIcon from '@mui/icons-material/Insights';
import SearchIcon from '@mui/icons-material/Search';
import { api, apiError } from '../api/client';
import { Page, StatCard, StatusChip, useFeedback } from '../components/ui';

const TZ = 'Asia/Kolkata';
const istToday = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const addDays = (ymd: string, n: number) => {
  const d = new Date(ymd + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const prettyDay = (ymd: string) =>
  new Date(ymd + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const STATUSES = ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'BLOCKED', 'ON_HOLD', 'CANCELLED'];
const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
const SOURCES = ['SELF', 'MANAGER', 'ADHOC', 'CARRIED_FORWARD', 'APM'];
const pretty = (s?: string) => (s || '').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

const PRIORITY_COLOR: Record<string, 'default' | 'success' | 'warning' | 'error'> = {
  LOW: 'default', MEDIUM: 'success', HIGH: 'warning', URGENT: 'error',
};
const SOURCE_ICON: Record<string, string> = {
  SELF: '🟢', MANAGER: '👨‍💼', ADHOC: '⚡', CARRIED_FORWARD: '🔁', APM: '🔗',
};

interface TaskLike {
  id: string; employeeId: string; employeeName?: string; title: string; description?: string;
  project?: string; category?: string; plannedDate: string; dueDate?: string; dueTime?: string;
  source: string; priority: string; status: string; progress: number;
  checklist?: { text: string; done: boolean }[]; comments?: any[]; audit?: any[];
  attachments?: any[]; instructions?: string; estimatedEffortHours?: number;
  carryForwardCount?: number; assignedByName?: string; blockedReason?: string; reopenReason?: string;
  completionNote?: string; completedByName?: string; completedAt?: string; updatedAt?: string;
}

export default function MyDailyTasksPage() {
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [date, setDate] = useState(istToday());
  const [view, setView] = useState<'day' | 'week' | 'month'>('day');
  const [format, setFormat] = useState<'list' | 'table' | 'kanban'>('list');
  const [scope, setScope] = useState<'own' | 'team' | 'all'>('own');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [tab, setTab] = useState<'tasks' | 'insights'>('tasks');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [detail, setDetail] = useState<TaskLike | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [eodOpen, setEodOpen] = useState(false);
  const [reopenFor, setReopenFor] = useState<TaskLike | null>(null);

  const { data: perms } = useQuery({
    queryKey: ['task-perms'],
    queryFn: () => api.get('/tasks/permissions/me').then((r) => r.data),
  });
  const can = (p: string) => !!perms?.permissions?.includes(p);
  const canAssign = can('task.assign.to_employees');
  const hasTeam = can('task.view.direct_reports');
  const hasAll = can('task.view.all');

  const weekStart = useMemo(() => {
    const d = new Date(date + 'T00:00:00Z');
    const dow = (d.getUTCDay() + 6) % 7; // Monday start
    return addDays(date, -dow);
  }, [date]);
  const monthStart = date.slice(0, 8) + '01';
  const monthEnd = date.slice(0, 8) + new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0).toISOString().slice(8, 10);

  const range = view === 'day' ? { date } : view === 'week' ? { from: weekStart, to: addDays(weekStart, 6) } : { from: monthStart, to: monthEnd };

  const { data: taskData, isLoading } = useQuery({
    queryKey: ['tasks', range, scope],
    queryFn: () => api.get('/tasks', { params: { ...range, scope } }).then((r) => r.data),
  });
  const tasks: TaskLike[] = taskData?.tasks || [];

  const { data: summary } = useQuery({
    queryKey: ['task-summary', date, scope],
    queryFn: () => api.get('/tasks/summary', { params: { date } }).then((r) => r.data),
    enabled: tab === 'tasks',
  });

  const { data: analytics } = useQuery({
    queryKey: ['task-analytics', scope],
    queryFn: () => api.get('/tasks/analytics', { params: { from: addDays(istToday(), -29) } }).then((r) => r.data),
    enabled: tab === 'insights' && can('task.view.analytics'),
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['tasks'] });
    queryClient.invalidateQueries({ queryKey: ['task-summary'] });
    queryClient.invalidateQueries({ queryKey: ['task-analytics'] });
  };

  const filtered = useMemo(() => {
    let out = tasks;
    if (statusFilter) out = out.filter((t) => t.status === statusFilter);
    if (priorityFilter) out = out.filter((t) => t.priority === priorityFilter);
    if (sourceFilter) out = out.filter((t) => t.source === sourceFilter);
    if (search) {
      const q = search.toLowerCase();
      out = out.filter((t) =>
        t.title?.toLowerCase().includes(q) || t.project?.toLowerCase().includes(q) ||
        t.description?.toLowerCase().includes(q) || t.employeeName?.toLowerCase().includes(q));
    }
    const pri: Record<string, number> = { URGENT: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    return [...out].sort((a, b) => (pri[a.priority] - pri[b.priority]) || a.plannedDate.localeCompare(b.plannedDate));
  }, [tasks, statusFilter, priorityFilter, sourceFilter, search]);

  const act = useMutation({
    mutationFn: ({ url, method = 'post', body }: any) => (method === 'patch' ? api.patch(url, body) : api.post(url, body)),
    onSuccess: (_d, v) => {
      feedback.show(v.okMsg || 'Done');
      invalidate();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const toggleSelect = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  // ---------- task card ----------
  const TaskCard = ({ t, compact }: { t: TaskLike; compact?: boolean }) => (
    <Card
      variant="outlined"
      onClick={() => setDetail(t)}
      sx={{
        p: compact ? 1.25 : 1.75, borderRadius: 2.5, cursor: 'pointer',
        borderLeft: '4px solid',
        borderLeftColor: t.priority === 'URGENT' ? 'error.main' : t.priority === 'HIGH' ? 'warning.main' : t.status === 'COMPLETED' ? 'success.main' : 'info.main',
        opacity: t.status === 'CANCELLED' ? 0.55 : 1,
        '&:hover': { boxShadow: 4 },
      }}
    >
      <Stack spacing={0.75}>
        <Stack direction="row" alignItems="center" spacing={1}>
          <MuiCheckbox
            size="small"
            checked={selected.has(t.id)}
            onClick={(e) => { e.stopPropagation(); toggleSelect(t.id); }}
            onClickCapture={(e) => e.stopPropagation()}
          />
          <Typography variant="subtitle2" fontWeight={700} noWrap sx={{ flex: 1 }}>
            {SOURCE_ICON[t.source]} {t.title}
          </Typography>
          <Chip label={t.priority} size="small" color={PRIORITY_COLOR[t.priority]} variant="outlined" />
        </Stack>
        {!compact && t.description && (
          <Typography variant="body2" color="text.secondary" noWrap>{t.description}</Typography>
        )}
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <StatusChip status={t.status} />
          {t.project && <Chip label={t.project} size="small" variant="outlined" />}
          {t.employeeName && scope !== 'own' && <Chip label={t.employeeName} size="small" variant="outlined" color="primary" />}
          {(t.carryForwardCount || 0) > 0 && <Tooltip title={`Carried forward ${t.carryForwardCount}×`}><Chip label={`🔁 ${t.carryForwardCount}×`} size="small" /></Tooltip>}
          {t.dueDate && t.dueDate < istToday() && !['COMPLETED', 'CANCELLED'].includes(t.status) && (
            <Chip label="Overdue" size="small" color="error" />
          )}
        </Stack>
        <Stack direction="row" alignItems="center" spacing={1}>
          <Box sx={{ flex: 1 }}>
            <LinearProgress
              variant="determinate"
              value={t.progress}
              color={t.status === 'COMPLETED' ? 'success' : t.status === 'BLOCKED' ? 'error' : 'primary'}
              sx={{ height: 6, borderRadius: 3 }}
            />
          </Box>
          <Typography variant="caption" fontWeight={700} sx={{ width: 38, textAlign: 'right' }}>{t.progress}%</Typography>
        </Stack>
        {!compact && (
          <Typography variant="caption" color="text.secondary">
            {t.assignedByName ? `by ${t.assignedByName} · ` : ''}{pretty(t.source)}{t.estimatedEffortHours ? ` · ${t.estimatedEffortHours}h` : ''}
            {t.updatedAt ? ` · updated ${new Date(t.updatedAt).toLocaleString('en-IN', { timeZone: TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}
          </Typography>
        )}
      </Stack>
    </Card>
  );

  // ---------- table columns ----------
  const columns: GridColDef[] = [
    { field: 'title', headerName: 'Task', flex: 1, renderCell: (p) => (
      <Stack direction="row" spacing={1} alignItems="center">
        <Box>{SOURCE_ICON[(p.row as TaskLike).source]} <b>{p.value}</b></Box>
      </Stack>
    ) },
    { field: 'employeeName', headerName: 'Assignee', width: 150, hideable: true },
    { field: 'project', headerName: 'Project', width: 130 },
    { field: 'priority', headerName: 'Priority', width: 100, renderCell: (p) => <Chip label={p.value} size="small" color={PRIORITY_COLOR[p.value]} variant="outlined" /> },
    { field: 'status', headerName: 'Status', width: 140, renderCell: (p) => <StatusChip status={p.value} /> },
    { field: 'progress', headerName: 'Progress', width: 160, renderCell: (p) => (
      <Stack direction="row" alignItems="center" spacing={1} sx={{ width: '100%' }}>
        <Box sx={{ flex: 1 }}><LinearProgress variant="determinate" value={p.value} sx={{ height: 6, borderRadius: 3 }} /></Box>
        <Typography variant="caption">{p.value}%</Typography>
      </Stack>
    ) },
    { field: 'plannedDate', headerName: 'Planned', width: 110 },
    { field: 'dueDate', headerName: 'Due', width: 110 },
    { field: 'source', headerName: 'Source', width: 130, valueFormatter: (v) => pretty(String(v)) },
    { field: '_', headerName: '', width: 90, sortable: false, renderCell: (p: any) => (
      <Button size="small" onClick={() => setDetail(p.row)}>Open</Button>
    ) },
  ];

  return (
    <Page
      title="My Daily Tasks"
      subtitle="Plan, track and complete your day — Asia/Kolkata timezone"
      actions={
        <Stack direction="row" spacing={1} alignItems="center">
          {hasTeam && (
            <Select size="small" value={scope} onChange={(e) => setScope(e.target.value as any)} sx={{ borderRadius: 2 }}>
              <MenuItem value="own">👤 My tasks</MenuItem>
              <MenuItem value="team">👥 My team</MenuItem>
              {hasAll && <MenuItem value="all">🏢 Everyone</MenuItem>}
            </Select>
          )}
          <Button variant="outlined" startIcon={<SummarizeIcon />} onClick={() => setEodOpen(true)} sx={{ borderRadius: 2 }}>
            End-of-Day Update
          </Button>
          <Button variant="contained" startIcon={<AddTaskIcon />} onClick={() => setCreateOpen(true)} sx={{ borderRadius: 2 }}>
            Add Task
          </Button>
        </Stack>
      }
    >
      <Stack spacing={3}>
        {feedback.node}
        {/* ---------- header: date navigation + views ---------- */}
        <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} justifyContent="space-between">
            <Stack direction="row" spacing={1} alignItems="center">
              <IconButton onClick={() => setDate(addDays(date, view === 'day' ? -1 : view === 'week' ? -7 : -30))}><ChevronLeftIcon /></IconButton>
              <TextField
                type="date"
                size="small"
                value={date}
                onChange={(e) => setDate(e.target.value || istToday())}
                sx={{ width: 165, '& input': { fontWeight: 700 } }}
              />
              <IconButton onClick={() => setDate(addDays(date, view === 'day' ? 1 : view === 'week' ? 7 : 30))}><ChevronRightIcon /></IconButton>
              <Button size="small" variant="outlined" startIcon={<TodayIcon />} onClick={() => setDate(istToday())} sx={{ borderRadius: 2, ml: 0.5 }}>
                Today
              </Button>
            </Stack>
            <Stack direction="row" spacing={2} alignItems="center">
              <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
                <ToggleButton value="day">Daily</ToggleButton>
                <ToggleButton value="week">Weekly</ToggleButton>
                <ToggleButton value="month">Monthly</ToggleButton>
              </ToggleButtonGroup>
              {view === 'day' && (
                <ToggleButtonGroup size="small" exclusive value={format} onChange={(_, v) => v && setFormat(v)}>
                  <ToggleButton value="list"><ListIcon /></ToggleButton>
                  <ToggleButton value="table"><TableIcon /></ToggleButton>
                  <ToggleButton value="kanban"><KanbanIcon /></ToggleButton>
                </ToggleButtonGroup>
              )}
            </Stack>
          </Stack>
          <Typography variant="h6" sx={{ mt: 1.5 }}>{prettyDay(date)}</Typography>
        </Paper>

        {can('task.view.analytics') && (
          <Tabs value={tab} onChange={(_, v) => setTab(v)}>
            <Tab label="Task Workspace" />
            <Tab label={<Stack direction="row" spacing={1}><InsightsIcon fontSize="small" /> Performance Insights</Stack>} />
          </Tabs>
        )}

        {tab === 'insights' ? (
          <AnalyticsPanel data={analytics} />
        ) : (
          <>
            {/* ---------- summary cards ---------- */}
            <Grid container spacing={1.5}>
              <Grid item xs={6} sm={4} md={3} lg={1.5}><StatCard label="Planned" value={summary?.total ?? '—'} color="primary" /></Grid>
              <Grid item xs={6} sm={4} md={3} lg={1.5}><StatCard label="Completed" value={summary?.completed ?? '—'} color="success" /></Grid>
              <Grid item xs={6} sm={4} md={3} lg={1.5}><StatCard label="In Progress" value={summary?.inProgress ?? '—'} color="primary" /></Grid>
              <Grid item xs={6} sm={4} md={3} lg={1.5}><StatCard label="Pending" value={summary?.pending ?? '—'} color="default" /></Grid>
              <Grid item xs={6} sm={4} md={3} lg={1.5}><StatCard label="Blocked" value={summary?.blocked ?? '—'} color="error" /></Grid>
              <Grid item xs={6} sm={4} md={3} lg={1.5}><StatCard label="Carried Fwd" value={summary?.carriedForward ?? '—'} color="warning" /></Grid>
              <Grid item xs={6} sm={4} md={3} lg={1.5}><StatCard label="Overdue" value={summary?.overdue ?? '—'} color="error" /></Grid>
              <Grid item xs={12} sm={4} md={3} lg={1.5}>
                <StatCard label="Completion" value={`${summary?.completionPercentage ?? 0}%`} color="success"
                  icon={undefined} hint={undefined} />
              </Grid>
            </Grid>

            {/* ---------- toolbar ---------- */}
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
              <TextField
                size="small" placeholder="Search tasks…" value={search} onChange={(e) => setSearch(e.target.value)}
                sx={{ minWidth: 240 }}
                InputProps={{ startAdornment: (<InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>) }}
              />
              <Select size="small" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} displayEmpty sx={{ minWidth: 130 }}>
                <MenuItem value="">All statuses</MenuItem>
                {STATUSES.map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}
              </Select>
              <Select size="small" value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)} displayEmpty sx={{ minWidth: 120 }}>
                <MenuItem value="">All priorities</MenuItem>
                {PRIORITIES.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
              </Select>
              <Select size="small" value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} displayEmpty sx={{ minWidth: 140 }}>
                <MenuItem value="">All sources</MenuItem>
                {SOURCES.map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}
              </Select>
              <Box sx={{ flex: 1 }} />
              {selected.size > 0 && (
                <Stack direction="row" spacing={1} alignItems="center">
                  <Chip label={`${selected.size} selected`} color="primary" onDelete={() => setSelected(new Set())} />
                  <Select size="small" value="" displayEmpty onChange={(e) => {
                    if (!e.target.value) return;
                    act.mutate({ url: '/tasks/bulk', body: { ids: [...selected], action: 'status', value: { status: e.target.value } }, okMsg: 'Bulk status updated' });
                    setSelected(new Set());
                  }} sx={{ minWidth: 150 }}>
                    <MenuItem value="">Set status…</MenuItem>
                    {STATUSES.map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}
                  </Select>
                  <Button size="small" color="error" onClick={() => {
                    act.mutate({ url: '/tasks/bulk', body: { ids: [...selected], action: 'delete' }, okMsg: 'Deleted' });
                    setSelected(new Set());
                  }}>Delete</Button>
                </Stack>
              )}
            </Stack>

            {/* ---------- task views ---------- */}
            {view === 'day' && format === 'kanban' && (
              <Grid container spacing={1.5} alignItems="stretch">
                {STATUSES.filter((s) => s !== 'CANCELLED').map((col) => {
                  const items = filtered.filter((t) => t.status === col);
                  return (
                    <Grid item xs={12} sm={6} md={4} lg={2.4} key={col} sx={{ minWidth: 220 }}>
                      <Paper variant="outlined" sx={{ p: 1.25, borderRadius: 3, bgcolor: 'action.hover', minHeight: 260 }}>
                        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                          <Typography variant="subtitle2" fontWeight={800}>{pretty(col)}</Typography>
                          <Chip size="small" label={items.length} />
                        </Stack>
                        <Stack spacing={1}>
                          {items.map((t) => <TaskCard key={t.id} t={t} compact />)}
                          {!items.length && <Typography variant="caption" color="text.secondary" align="center" sx={{ py: 3 }}>Nothing here</Typography>}
                        </Stack>
                      </Paper>
                    </Grid>
                  );
                })}
              </Grid>
            )}

            {view === 'day' && format === 'table' && (
              <Paper variant="outlined" sx={{ borderRadius: 3, overflow: 'hidden' }}>
                <DataGrid
                  autoHeight
                  rows={filtered}
                  columns={columns}
                  getRowId={(r: any) => r.id}
                  checkboxSelection
                  onRowSelectionModelChange={(m: any) => setSelected(new Set(m.map(String)))}
                  initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
                  sx={{ border: 'none' }}
                />
              </Paper>
            )}

            {view === 'day' && format === 'list' && (
              <Stack spacing={1.5}>
                {filtered.map((t) => <TaskCard key={t.id} t={t} />)}
                {!isLoading && !filtered.length && (
                  <Alert severity="info" sx={{ borderRadius: 3 }}>No tasks for this day. Use <b>Add Task</b> to plan your day 🚀</Alert>
                )}
              </Stack>
            )}

            {view === 'week' && (
              <Grid container spacing={1.5}>
                {Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)).map((d) => {
                  const items = filtered.filter((t) => t.plannedDate === d);
                  const done = items.filter((t) => t.status === 'COMPLETED').length;
                  return (
                    <Grid item xs={12} sm={6} md={4} lg={1.72} key={d} sx={{ minWidth: 200 }}>
                      <Paper variant="outlined" sx={{ p: 1.25, borderRadius: 3, bgcolor: d === istToday() ? 'primary.light' : 'action.hover', color: d === istToday() ? 'primary.contrastText' : undefined, minHeight: 280 }}>
                        <Stack direction="row" justifyContent="space-between" sx={{ mb: 1 }}>
                          <Typography variant="subtitle2" fontWeight={800}>
                            {new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', timeZone: 'UTC' })}
                          </Typography>
                          {items.length > 0 && <Chip size="small" label={`${done}/${items.length}`} />}
                        </Stack>
                        <Stack spacing={1}>
                          {items.map((t) => <TaskCard key={t.id} t={t} compact />)}
                        </Stack>
                      </Paper>
                    </Grid>
                  );
                })}
              </Grid>
            )}

            {view === 'month' && (
              <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
                <Grid container spacing={1}>
                  {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
                    <Grid item xs={12} sm={4} md={12 / 7 * 1} key={d} sx={{ minWidth: 100 }}>
                      <Typography variant="caption" fontWeight={800}>{d}</Typography>
                    </Grid>
                  ))}
                  {(() => {
                    const first = new Date(monthStart + 'T00:00:00Z');
                    const lead = (first.getUTCDay() + 6) % 7;
                    const daysInMonth = Number(monthEnd.slice(8, 10));
                    const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => addDays(monthStart, i))];
                    return cells.map((d, i) => {
                      const items = d ? filtered.filter((t) => t.plannedDate === d) : [];
                      const done = items.filter((t) => t.status === 'COMPLETED').length;
                      return (
                        <Grid item xs={6} sm={4} md={1.71} key={i} sx={{ minWidth: 100 }}>
                          {d && (
                            <CardActionArea onClick={() => { setDate(d); setView('day'); }}>
                              <Paper variant="outlined" sx={{ p: 1, borderRadius: 2, minHeight: 78, bgcolor: d === istToday() ? 'primary.main' : undefined, color: d === istToday() ? 'primary.contrastText' : undefined }}>
                                <Stack direction="row" justifyContent="space-between">
                                  <Typography variant="caption" fontWeight={800}>{Number(d.slice(8, 10))}</Typography>

                                  {items.length > 0 && <Typography variant="caption">{done}/{items.length}</Typography>}
                                </Stack>
                                {items.length > 0 && <LinearProgress variant="determinate" value={items.length ? (done / items.length) * 100 : 0} sx={{ mt: 0.5, height: 4, borderRadius: 2 }} />}
                              </Paper>
                            </CardActionArea>
                          )}
                        </Grid>
                      );
                    });
                  })()}
                </Grid>
              </Paper>
            )}
          </>
        )}
      </Stack>

      {/* ---------- drawers & dialogs ---------- */}
      {createOpen && (
        <CreateTaskDrawer
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          canAssign={canAssign}
          date={date}
          onSaved={() => { setCreateOpen(false); invalidate(); feedback.show('Task saved'); }}
        />
      )}
      {eodOpen && (
        <EodDialog open={eodOpen} onClose={() => setEodOpen(false)} date={date} onSaved={() => { setEodOpen(false); invalidate(); feedback.show('End-of-day update submitted'); }} />
      )}
      {reopenFor && (
        <ReopenDialog task={reopenFor} onClose={() => setReopenFor(null)} onSubmit={(reason: string, progress: number) => {
          act.mutate({ url: `/tasks/${reopenFor.id}/reopen`, body: { reason, progress }, okMsg: 'Task reopened' });
          setReopenFor(null);
        }} />
      )}
      {detail && (
        <TaskDetailDrawer
          task={detail}
          canManage={can('task.update.assigned') || can('task.complete.assigned')}
          canAssign={canAssign}
          onClose={() => setDetail(null)}
          onAct={(url: string, body: any, okMsg: string, method?: string) => act.mutate({ url, body, okMsg, method })}
          onReopen={(t: TaskLike) => setReopenFor(t)}
          onRefresh={invalidate}
        />
      )}
    </Page>
  );
}

// ================= create / assign drawer =================

function CreateTaskDrawer({ open, onClose, canAssign, date, onSaved }: any) {
  const feedback = useFeedback();
  const [form, setForm] = useState<any>({
    title: '', description: '', project: '', category: '', plannedDate: date, dueDate: '',
    dueTime: '', priority: 'MEDIUM', estimatedEffortHours: '', instructions: '', apmWorkItemId: '',
    apmWorkItemIdentifier: '', employeeIds: [], checklist: [] as { text: string; done: boolean }[],
  });
  const [checklistText, setChecklistText] = useState('');

  const { data: assignable } = useQuery({
    queryKey: ['task-assignable'],
    queryFn: () => api.get('/tasks/assignable').then((r) => r.data),
    enabled: open && canAssign,
  });

  const save = useMutation({
    mutationFn: () => {
      const payload = { ...form, estimatedEffortHours: form.estimatedEffortHours ? Number(form.estimatedEffortHours) : undefined };
      if (canAssign && form.employeeIds.length) return api.post('/tasks/assign', payload);
      return api.post('/tasks', payload);
    },
    onSuccess: onSaved,
    onError: (e) => feedback.show(apiError(e), true),
  });

  const set = (k: string) => (e: any) => setForm((f: any) => ({ ...f, [k]: e.target.value }));

  return (
    <Drawer open={open} onClose={onClose} anchor="right" sx={{ '& .MuiDrawer-paper': { width: { xs: '100%', sm: 480 }, p: 3 } }}>
      <Stack spacing={2} sx={{ p: 1 }}>
        {feedback.node}
        <Typography variant="h6" fontWeight={800}>{canAssign ? 'Create / Assign Task' : 'New Task'}</Typography>
        <TextField label="Task title *" value={form.title} onChange={set('title')} />
        <TextField label="Description" value={form.description} onChange={set('description')} multiline minRows={2} />
        {canAssign && (
          <TextField
            select SelectProps={{ multiple: true }} label="Assign to (multi-select for independent copies)"
            value={form.employeeIds} onChange={set('employeeIds')}
            helperText="Leave empty to create the task for yourself"
          >
            {(assignable || []).map((e: any) => <MenuItem key={e.id} value={e.id}>{e.fullName} — {e.designation || ''}</MenuItem>)}
          </TextField>
        )}
        <Grid container spacing={1.5}>
          <Grid item xs={6}><TextField label="Project / product" value={form.project} onChange={set('project')} fullWidth /></Grid>
          <Grid item xs={6}><TextField label="Category" value={form.category} onChange={set('category')} fullWidth /></Grid>
          <Grid item xs={6}><TextField label="Planned date" type="date" value={form.plannedDate} onChange={set('plannedDate')} fullWidth InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={3}><TextField label="Due date" type="date" value={form.dueDate} onChange={set('dueDate')} fullWidth InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={3}><TextField label="Due time" type="time" value={form.dueTime} onChange={set('dueTime')} fullWidth InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={6}><TextField select label="Priority" value={form.priority} onChange={set('priority')} fullWidth>{PRIORITIES.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}</TextField></Grid>
          <Grid item xs={6}><TextField label="Est. effort (hours)" type="number" value={form.estimatedEffortHours} onChange={set('estimatedEffortHours')} fullWidth inputProps={{ step: 0.5 }} /></Grid>
          <Grid item xs={6}><TextField label="APM work item ref" value={form.apmWorkItemIdentifier} onChange={set('apmWorkItemIdentifier')} fullWidth /></Grid>
        </Grid>
        <Stack spacing={1}>
          <Typography variant="subtitle2">Checklist / subtasks</Typography>
          {form.checklist.map((c: any, i: number) => (
            <Stack key={i} direction="row" spacing={1} alignItems="center">
              <Chip label={c.text} onDelete={() => setForm((f: any) => ({ ...f, checklist: f.checklist.filter((_: any, j: number) => j !== i) }))} />
            </Stack>
          ))}
          <Stack direction="row" spacing={1}>
            <TextField size="small" placeholder="Add a subtask…" value={checklistText} onChange={(e) => setChecklistText(e.target.value)} sx={{ flex: 1 }} />
            <Button onClick={() => {
              if (!checklistText.trim()) return;
              setForm((f: any) => ({ ...f, checklist: [...f.checklist, { text: checklistText.trim(), done: false }] }));
              setChecklistText('');
            }}>Add</Button>
          </Stack>
        </Stack>
        <TextField label="Additional instructions" value={form.instructions} onChange={set('instructions')} multiline minRows={2} />
        <Button variant="contained" disabled={save.isPending || !form.title} onClick={() => save.mutate()} size="large" sx={{ borderRadius: 2 }}>
          {canAssign && form.employeeIds.length ? `Assign to ${form.employeeIds.length} employee${form.employeeIds.length > 1 ? 's' : ''}` : 'Create task'}
        </Button>
      </Stack>
    </Drawer>
  );
}

// ================= task detail drawer =================

function TaskDetailDrawer({ task, canManage, canAssign, onClose, onAct, onReopen, onRefresh }: any) {
  const feedback = useFeedback();
  const [comment, setComment] = useState('');
  const [note, setNote] = useState('');
  const { data: perms } = useQuery({ queryKey: ['task-perms'], queryFn: () => api.get('/tasks/permissions/me').then((r) => r.data) });
  const { data: assignable } = useQuery({
    queryKey: ['task-assignable'],
    queryFn: () => api.get('/tasks/assignable').then((r) => r.data),
    enabled: canAssign,
  });
  const t: TaskLike = task;

  return (
    <Drawer open onClose={onClose} anchor="right" sx={{ '& .MuiDrawer-paper': { width: { xs: '100%', sm: 520 }, p: 3 } }}>
      <Stack spacing={2} sx={{ p: 1 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
          <Typography variant="h6" fontWeight={800}>{t.title}</Typography>
          <Button onClick={onClose}>Close</Button>
        </Stack>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <StatusChip status={t.status} />
          <Chip label={t.priority} size="small" color={PRIORITY_COLOR[t.priority]} variant="outlined" />
          <Chip label={pretty(t.source)} size="small" variant="outlined" />
          {(t.carryForwardCount || 0) > 0 && <Chip label={`Carried ${t.carryForwardCount}×`} size="small" />}
        </Stack>
        {t.description && <Typography variant="body2" color="text.secondary">{t.description}</Typography>}
        <Grid container spacing={1}>
          <Grid item xs={6}><Typography variant="caption" display="block" color="text.secondary">Planned</Typography><b>{t.plannedDate}</b></Grid>
          <Grid item xs={6}><Typography variant="caption" display="block" color="text.secondary">Original due</Typography><b>{t.dueDate || '—'}{t.dueTime ? ` ${t.dueTime}` : ''}</b></Grid>
          <Grid item xs={6}><Typography variant="caption" display="block" color="text.secondary">Project</Typography><b>{t.project || '—'}</b></Grid>
          <Grid item xs={6}><Typography variant="caption" display="block" color="text.secondary">Category</Typography><b>{t.category || '—'}</b></Grid>
          <Grid item xs={6}><Typography variant="caption" display="block" color="text.secondary">Assigned by</Typography><b>{t.assignedByName || 'Self'}</b></Grid>
          <Grid item xs={6}><Typography variant="caption" display="block" color="text.secondary">Est. effort</Typography><b>{t.estimatedEffortHours ? `${t.estimatedEffortHours}h` : '—'}</b></Grid>
          {t.employeeName && <Grid item xs={6}><Typography variant="caption" display="block" color="text.secondary">Assignee</Typography><b>{t.employeeName}</b></Grid>}
          {t.completedAt && <Grid item xs={6}><Typography variant="caption" display="block" color="text.secondary">Completed</Typography><b>{t.completedByName} · {new Date(t.completedAt).toLocaleString('en-IN', { timeZone: TZ })}</b></Grid>}
        </Grid>

        {/* progress */}
        <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <Typography variant="subtitle2">Progress</Typography>
            <Stack direction="row" spacing={0.5}>
              {[0, 25, 50, 75, 100].map((p) => (
                <Button key={p} size="small" variant={t.progress === p ? 'contained' : 'outlined'}
                  onClick={() => onAct(`/tasks/${t.id}/progress`, { progress: p }, `Progress set to ${p}%`)}
                  sx={{ minWidth: 44, px: 0.5 }}>{p}%</Button>
              ))}
            </Stack>
          </Stack>
          <Slider value={t.progress} step={5} marks valueLabelDisplay="auto" onChangeCommitted={(_, v) =>
            onAct(`/tasks/${t.id}/progress`, { progress: v }, `Progress set to ${v}%`)} />
          <Stack direction="row" spacing={1} alignItems="center">
            <TextField select size="small" label="Status" value={t.status} sx={{ flex: 1 }}
              onChange={(e) => onAct(`/tasks/${t.id}/status`, { status: e.target.value, blockedReason: e.target.value === 'BLOCKED' ? window.prompt('Blocked reason?') || '' : undefined }, 'Status updated')}>
              {STATUSES.map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}
            </TextField>
            {t.status !== 'COMPLETED' ? (
              <Button variant="contained" color="success" onClick={() => onAct(`/tasks/${t.id}/complete`, { note }, 'Marked complete ✓')}>
                Mark Complete
              </Button>
            ) : (
              <Button variant="outlined" color="warning" onClick={() => onReopen(t)}>Reopen</Button>
            )}
          </Stack>
          <TextField size="small" label="Completion note (optional)" value={note} onChange={(e) => setNote(e.target.value)} sx={{ mt: 1 }} fullWidth />
        </Paper>

        {/* checklist */}
        {!!t.checklist?.length && (
          <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>Checklist ({(t.checklist || []).filter((c) => c.done).length}/{(t.checklist || []).length})</Typography>
            {(t.checklist || []).map((c, i) => (
              <FormControlLabel key={i} control={
                <MuiCheckbox size="small" checked={c.done} onClick={() => {
                  const next = (t.checklist || []).map((x, j) => (j === i ? { ...x, done: !x.done } : x));
                  onAct(`/tasks/${t.id}`, { checklist: next }, 'Checklist updated', 'patch');
                }} />
              } label={c.text} />
            ))}
          </Paper>
        )}

        {/* manager actions */}
        {(canManage || canAssign) && (
          <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>Management actions</Typography>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Button size="small" variant="outlined" onClick={() => onAct(`/tasks/${t.id}/duplicate`, {}, 'Task duplicated')}>Duplicate</Button>
              {canAssign && (
                <TextField select size="small" label="Reassign to…" value="" sx={{ minWidth: 180 }} onChange={(e) =>
                  onAct(`/tasks/${t.id}/reassign`, { employeeId: e.target.value, reason: 'Reassigned by ' + (perms && 'manager') }, 'Task reassigned')}>
                  <MenuItem value="">Reassign to…</MenuItem>
                  {(assignable || []).filter((e: any) => e.id !== t.employeeId).map((e: any) => (
                    <MenuItem key={e.id} value={e.id}>{e.fullName}</MenuItem>
                  ))}
                </TextField>
              )}
            </Stack>
          </Paper>
        )}

        {/* comments */}
        <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>Comments & progress notes</Typography>
          <Stack spacing={1} sx={{ mb: 1, maxHeight: 200, overflow: 'auto' }}>
            {(t.comments || []).map((c: any, i: number) => (
              <Box key={i} sx={{ bgcolor: 'action.hover', borderRadius: 2, p: 1.25 }}>
                <Typography variant="caption" fontWeight={700}>{c.byName} · {c.at ? new Date(c.at).toLocaleString('en-IN', { timeZone: TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}</Typography>
                <Typography variant="body2">{c.text}</Typography>
              </Box>
            ))}
            {!t.comments?.length && <Typography variant="caption" color="text.secondary">No comments yet</Typography>}
          </Stack>
          <Stack direction="row" spacing={1}>
            <TextField size="small" placeholder="Add a comment…" value={comment} onChange={(e) => setComment(e.target.value)} sx={{ flex: 1 }} />
            <Button onClick={() => { if (comment.trim()) { onAct(`/tasks/${t.id}/comment`, { text: comment }, 'Comment added'); setComment(''); } }}>Send</Button>
          </Stack>
        </Paper>

        {/* audit trail */}
        {!!t.audit?.length && (
          <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>Audit history</Typography>
            <List dense disablePadding>
              {t.audit.slice().reverse().map((a: any, i: number) => (
                <ListItemButton key={i} sx={{ py: 0.5 }}>
                  <Typography variant="caption">
                    <b>{a.action}</b> by {a.byName} — {a.detail} {a.at ? `· ${new Date(a.at).toLocaleString('en-IN', { timeZone: TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}
                  </Typography>
                </ListItemButton>
              ))}
            </List>
          </Paper>
        )}
        <Button onClick={onRefresh} variant="text">Refresh task</Button>
      </Stack>
    </Drawer>
  );
}

// ================= EOD dialog =================

function EodDialog({ open, onClose, date, onSaved }: any) {
  const feedback = useFeedback();
  const [form, setForm] = useState({ summary: '', blockers: '', carryForward: true });
  const save = useMutation({
    mutationFn: () => api.post('/tasks/eod', { date, ...form }),
    onSuccess: onSaved,
    onError: (e) => feedback.show(apiError(e), true),
  });
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>End-of-Day Update — {date}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label="What did you accomplish today?" multiline minRows={3} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} />
          <TextField label="Blockers / support needed" multiline minRows={2} value={form.blockers} onChange={(e) => setForm({ ...form, blockers: e.target.value })} />
          <FormControlLabel control={<MuiCheckbox checked={form.carryForward} onChange={(e) => setForm({ ...form, carryForward: e.target.checked })} />} label="Carry forward all incomplete tasks to tomorrow" />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={() => save.mutate()} disabled={save.isPending}>Submit</Button>
      </DialogActions>
    </Dialog>
  );
}

// ================= reopen dialog =================

function ReopenDialog({ task, onClose, onSubmit }: any) {
  const [reason, setReason] = useState('');
  const [progress, setProgress] = useState(50);
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Reopen “{task.title}”</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label="Reason for reopening *" multiline minRows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          <Typography variant="subtitle2">Revised progress: {progress}%</Typography>
          <Slider value={progress} onChange={(_, v) => setProgress(v as number)} step={5} valueLabelDisplay="auto" />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" color="warning" disabled={reason.trim().length < 3} onClick={() => onSubmit(reason, progress)}>Reopen task</Button>
      </DialogActions>
    </Dialog>
  );
}

// ================= analytics panel =================

function AnalyticsPanel({ data }: any) {
  if (!data) return <Alert severity="info" sx={{ borderRadius: 3 }}>Loading performance insights…</Alert>;
  const cols: GridColDef[] = [
    { field: 'employeeName', headerName: 'Employee', flex: 1 },
    { field: 'designation', headerName: 'Role', width: 160 },
    { field: 'total', headerName: 'Tasks', width: 90, type: 'number' },
    { field: 'completed', headerName: 'Done', width: 90, type: 'number' },
    { field: 'completionRate', headerName: 'Completion %', width: 130, renderCell: (p) => (
      <Stack direction="row" alignItems="center" spacing={1} sx={{ width: '100%' }}>
        <Box sx={{ flex: 1 }}><LinearProgress variant="determinate" value={p.value} color={p.value >= 70 ? 'success' : p.value >= 40 ? 'warning' : 'error'} sx={{ height: 6, borderRadius: 3 }} /></Box>
        <Typography variant="caption">{p.value}%</Typography>
      </Stack>
    ) },
    { field: 'onTimeRate', headerName: 'On-time %', width: 110, type: 'number' },
    { field: 'overdue', headerName: 'Overdue', width: 95, type: 'number' },
    { field: 'blocked', headerName: 'Blocked', width: 95, type: 'number' },
    { field: 'carryForwards', headerName: 'Carried', width: 90, type: 'number' },
    { field: 'avgTasksPerDay', headerName: 'Avg/day', width: 95, type: 'number' },
  ];
  return (
    <Stack spacing={3}>
      <Grid container spacing={1.5}>
        <Grid item xs={12} sm={4}><StatCard label="Tasks (30d)" value={data.overall?.total ?? 0} color="primary" /></Grid>
        <Grid item xs={12} sm={4}><StatCard label="Completion rate" value={`${data.overall?.completionRate ?? 0}%`} color="success" /></Grid>
        <Grid item xs={12} sm={4}><StatCard label="Active planners" value={data.overall?.activeEmployees ?? 0} color="warning" /></Grid>
      </Grid>
      <Paper variant="outlined" sx={{ borderRadius: 3, overflow: 'hidden' }}>
        <DataGrid autoHeight rows={data.perEmployee || []} columns={cols} getRowId={(r: any) => r.employeeId}
          initialState={{ pagination: { paginationModel: { pageSize: 25 } } }} sx={{ border: 'none' }} />
      </Paper>
    </Stack>
  );
}
