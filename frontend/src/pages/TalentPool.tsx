import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert, Avatar, Box, Button, Card, CardContent, CardActionArea, Checkbox, Chip, Dialog, DialogActions,
  DialogContent, DialogTitle, Divider, Drawer, FormControlLabel, Grid, IconButton, InputAdornment, LinearProgress,
  List, ListItemButton, Menu, MenuItem, Pagination, Paper, Rating, Select, Skeleton, Stack, Tab, Tabs, TextField,
  ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import { DataGrid, GridColDef } from '@mui/x-data-grid';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import FilterListIcon from '@mui/icons-material/FilterList';
import SearchIcon from '@mui/icons-material/Search';
import BookmarkIcon from '@mui/icons-material/Bookmark';
import BookmarkBorderIcon from '@mui/icons-material/BookmarkBorder';
import CompareIcon from '@mui/icons-material/CompareArrows';
import GridViewIcon from '@mui/icons-material/GridView';
import TableViewIcon from '@mui/icons-material/TableView';
import WorkIcon from '@mui/icons-material/WorkOutline';
import CollectionsIcon from '@mui/icons-material/CollectionsBookmark';
import DescriptionIcon from '@mui/icons-material/Description';
import { api, apiError } from '../api/client';
import { Page, StatCard, StatusChip, useFeedback } from '../components/ui';

const pretty = (s?: string) => (s || '').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const initials = (name?: string) => (name || '?').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
const fmtCtc = (v?: number) => (v ? `₹${(v / 100000).toFixed(1)}L` : '—');
const fmtDate = (d?: string | Date) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

interface CandidateRow {
  id: string; fullName: string; email: string; phone?: string; location?: string;
  currentDesignation?: string; currentCompany?: string; totalExperienceYears?: number;
  skills?: string[]; noticePeriodDays?: number; expectedCtc?: number; bookmarked?: boolean;
  tags?: string[]; talentStatus?: string; applicationCount?: number; aiSummary?: string;
  aiScore?: number; aiReason?: string; aiGaps?: string; updatedAt?: string;
}

export default function TalentPoolPage() {
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const fileInput = useRef<HTMLInputElement>(null);

  // directory state
  const [filters, setFilters] = useState<any>({ q: '', skills: '', minExp: '', maxExp: '', location: '', minCtc: '', maxCtc: '', noticeDaysMax: '', bookmarked: false, tags: '', stage: '', talentStatus: '', sort: 'recent' });
  const [page, setPage] = useState(1);
  const [view, setView] = useState<'cards' | 'table'>('cards');
  const [filterOpen, setFilterOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [profileId, setProfileId] = useState<string | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [uploadResults, setUploadResults] = useState<any[] | null>(null);
  const [aiQuery, setAiQuery] = useState('');
  const [aiResults, setAiResults] = useState<any | null>(null);
  const [jdMatchOpen, setJdMatchOpen] = useState(false);
  const [menuFor, setMenuFor] = useState<{ anchor: any; candidate: CandidateRow } | null>(null);
  const [collectionMenu, setCollectionMenu] = useState<{ anchor: any } | null>(null);
  const [addToReqFor, setAddToReqFor] = useState<CandidateRow | null>(null);
  const [newCollection, setNewCollection] = useState('');

  const canEdit = true; // nav already gates HR/MANAGER/LEADERSHIP; backend enforces per-action

  const { data: dash, isLoading: dashLoading } = useQuery({
    queryKey: ['talent-dash'],
    queryFn: () => api.get('/recruitment/talent/dashboard').then((r) => r.data),
  });
  const params = useMemo(() => {
    const p: any = { page, limit: view === 'table' ? 50 : 24 };
    Object.entries(filters).forEach(([k, v]) => {
      if (v === true) p[k] = 'true';
      else if (typeof v === 'string' && v) p[k] = v;
    });
    return p;
  }, [filters, page, view]);
  const { data: dir, isLoading } = useQuery({
    queryKey: ['talent-dir', params],
    queryFn: () => api.get('/recruitment/talent/candidates', { params }).then((r) => r.data),
  });
  const { data: collections } = useQuery({
    queryKey: ['talent-collections'],
    queryFn: () => api.get('/recruitment/talent/collections').then((r) => r.data),
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['talent-dir'] });
    queryClient.invalidateQueries({ queryKey: ['talent-dash'] });
    queryClient.invalidateQueries({ queryKey: ['talent-collections'] });
  };

  const act = useMutation({
    mutationFn: ({ url, method = 'post', body }: any) => (method === 'patch' ? api.patch(url, body) : method === 'delete' ? api.delete(url) : api.post(url, body)),
    onSuccess: (_d, v) => { feedback.show(v.okMsg || 'Done'); invalidate(); },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const upload = useMutation({
    mutationFn: (files: File[]) => {
      const fd = new FormData();
      files.forEach((f) => fd.append('files', f));
      return api.post('/recruitment/talent/candidates/upload-resumes', fd, {
        onUploadProgress: (e: any) => setUploadProgress(Math.round((e.loaded / (e.total || 1)) * 70)),
      });
    },
    onMutate: () => setUploadProgress(5),
    onSuccess: (r: any) => {
      setUploadProgress(100);
      setUploadResults(r.data.results || []);
      feedback.show(`Processed ${r.data.results?.length || 0} resume(s) — AI parsed where possible`);
      invalidate();
    },
    onError: (e) => { setUploadProgress(0); feedback.show(apiError(e), true); },
  });
  const [uploadProgress, setUploadProgress] = useState(0);

  const aiSearch = useMutation({
    mutationFn: (query: string) => api.post('/recruitment/talent/search', { query }).then((r) => r.data),
    onSuccess: (d) => setAiResults(d),
    onError: (e) => feedback.show(apiError(e), true),
  });

  const toggleSelect = (id: string) => setSelected((prev) => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  const bookmark = (c: CandidateRow) =>
    act.mutate({ url: `/recruitment/candidates/${c.id}/bookmark`, okMsg: c.bookmarked ? 'Bookmark removed' : 'Bookmarked ⭐' });

  const rows: CandidateRow[] = aiResults?.matches || dir?.items || [];

  // ---------- candidate card ----------
  const CandidateCard = ({ c }: { c: CandidateRow }) => (
    <Card variant="outlined" sx={{ borderRadius: 3, height: '100%', display: 'flex', flexDirection: 'column', transition: 'box-shadow .2s', '&:hover': { boxShadow: 6 } }}>
      <CardContent sx={{ p: 2, flex: 1 }}>
        <Stack direction="row" spacing={1.5} alignItems="flex-start">
          <Avatar sx={{ bgcolor: 'secondary.main', width: 44, height: 44, fontWeight: 800 }}>{initials(c.fullName)}</Avatar>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Stack direction="row" alignItems="center" spacing={0.5}>
              <Typography variant="subtitle2" fontWeight={800} noWrap sx={{ flex: 1 }}>{c.fullName}</Typography>
              {c.aiScore != null && <Chip size="small" color="secondary" label={`AI ${c.aiScore}%`} />}
            </Stack>
            <Typography variant="caption" color="text.secondary" noWrap display="block">
              {c.currentDesignation || '—'}{c.currentCompany ? ` @ ${c.currentCompany}` : ''}
            </Typography>
            <Stack direction="row" spacing={1} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
              <Chip size="small" variant="outlined" label={`${c.totalExperienceYears ?? '?'} yrs`} />
              {c.location && <Chip size="small" variant="outlined" label={c.location} />}
              {c.noticePeriodDays != null && <Chip size="small" variant="outlined" label={`Notice ${c.noticePeriodDays}d`} />}
              {c.expectedCtc != null && <Chip size="small" variant="outlined" label={fmtCtc(c.expectedCtc)} />}
            </Stack>
            <Stack direction="row" spacing={0.5} sx={{ mt: 0.75 }} flexWrap="wrap" useFlexGap>
              {(c.skills || []).slice(0, 5).map((s) => (
                <Chip key={s} label={s} size="small" sx={{ height: 20, fontSize: 10, bgcolor: 'action.selected' }} />
              ))}
              {(c.skills?.length || 0) > 5 && <Chip label={`+${c.skills!.length - 5}`} size="small" sx={{ height: 20, fontSize: 10 }} />}
            </Stack>
            {c.aiReason && (
              <Alert severity={(c.aiScore ?? 0) >= 70 ? 'success' : 'info'} sx={{ mt: 1, borderRadius: 2, py: 0 }}>
                <Typography variant="caption">{c.aiReason}{c.aiGaps ? ` · ⚠ ${c.aiGaps}` : ''}</Typography>
              </Alert>
            )}
          </Box>
          <Stack spacing={0.5} alignItems="flex-end">
            <Tooltip title={c.bookmarked ? 'Remove bookmark' : 'Bookmark'}>
              <IconButton size="small" onClick={() => bookmark(c)} color={c.bookmarked ? 'warning' : 'default'}>
                {c.bookmarked ? <BookmarkIcon fontSize="small" /> : <BookmarkBorderIcon fontSize="small" />}
              </IconButton>
            </Tooltip>
            <Tooltip title="Select to compare"><Checkbox size="small" checked={selected.has(c.id)} onChange={() => toggleSelect(c.id)} /></Tooltip>
          </Stack>
        </Stack>
      </CardContent>
      <Divider />
      <Stack direction="row" spacing={0.5} sx={{ px: 1, py: 0.75 }} alignItems="center">
        <Button size="small" onClick={() => setProfileId(c.id)}>Profile</Button>
        <Button size="small" startIcon={<WorkIcon />} onClick={() => setAddToReqFor(c)}>Add to role</Button>
        <Box sx={{ flex: 1 }} />
        <Chip size="small" variant="outlined" label={`${c.applicationCount || 0} app`} />
        <IconButton size="small" onClick={(e) => setMenuFor({ anchor: e.currentTarget, candidate: c })}>⋯</IconButton>
      </Stack>
    </Card>
  );

  const columns: GridColDef[] = [
    { field: 'fullName', headerName: 'Candidate', flex: 1, renderCell: (p: any) => (
      <Stack direction="row" spacing={1} alignItems="center">
        <Avatar sx={{ width: 28, height: 28, fontSize: 12 }}>{initials(p.value)}</Avatar>
        <Box>
          <Typography variant="body2" fontWeight={700}>{p.value}</Typography>
          <Typography variant="caption" color="text.secondary">{p.row.email}</Typography>
        </Box>
      </Stack>
    ) },
    { field: 'currentDesignation', headerName: 'Role', width: 170, valueFormatter: (v) => String(v || '—') },
    { field: 'totalExperienceYears', headerName: 'Exp', width: 70, type: 'number' },
    { field: 'location', headerName: 'Location', width: 120, valueFormatter: (v) => String(v || '—') },
    { field: 'skills', headerName: 'Skills', flex: 1, renderCell: (p) => (
      <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ py: 0.5 }}>
        {(p.value || []).slice(0, 4).map((s: string) => <Chip key={s} label={s} size="small" sx={{ height: 20, fontSize: 10 }} />)}
        {(p.value?.length || 0) > 4 && <Chip label={`+${p.value.length - 4}`} size="small" sx={{ height: 20, fontSize: 10 }} />}
      </Stack>
    ) },
    { field: 'expectedCtc', headerName: 'Exp. CTC', width: 100, renderCell: (p) => fmtCtc(p.value) },
    { field: 'noticePeriodDays', headerName: 'Notice', width: 85, valueFormatter: (v) => (v != null ? `${v}d` : '—') },
    { field: 'bookmarked', headerName: '★', width: 50, renderCell: (p) => (p.value ? '⭐' : '') },
    { field: 'applicationCount', headerName: 'Apps', width: 70, type: 'number' },
    { field: '_', headerName: '', width: 170, sortable: false, renderCell: (p: any) => (
      <Stack direction="row" spacing={0.5}>
        <Button size="small" onClick={() => setProfileId(p.row.id)}>Profile</Button>
        <Button size="small" onClick={() => setAddToReqFor(p.row)}>Role</Button>
      </Stack>
    ) },
  ];

  return (
    <Page
      title="Talent Pool"
      subtitle="Centralized candidate database with AI-powered resume parsing, search and matching"
      actions={
        <Stack direction="row" spacing={1} alignItems="center">
          <Button variant="outlined" startIcon={<CollectionsIcon />} onClick={(e) => setCollectionMenu({ anchor: e.currentTarget })} sx={{ borderRadius: 2 }}>
            Collections
          </Button>
          <Button variant="outlined" startIcon={<AutoAwesomeIcon />} onClick={() => setJdMatchOpen(true)} sx={{ borderRadius: 2 }}>
            AI Match JD
          </Button>
          <Button variant="contained" startIcon={<UploadFileIcon />} onClick={() => fileInput.current?.click()} sx={{ borderRadius: 2 }}>
            Upload Resumes
          </Button>
          <input ref={fileInput} type="file" hidden multiple accept=".pdf,.doc,.docx,.txt" onChange={(e) => { const picked = Array.from(e.target.files || []); e.target.value = ''; if (picked.length) upload.mutate(picked); }} />
        </Stack>
      }
    >
      <Stack spacing={3}>
        {feedback.node}
        {/* upload progress */}
        {uploadProgress > 0 && uploadProgress < 100 && (
          <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
            <Stack direction="row" spacing={2} alignItems="center">
              <AutoAwesomeIcon color="secondary" />
              <Box sx={{ flex: 1 }}>
                <Typography variant="caption">Uploading & AI-parsing resumes…</Typography>
                <LinearProgress variant="determinate" value={uploadProgress} sx={{ mt: 0.5, height: 6, borderRadius: 3 }} />
              </Box>
            </Stack>
          </Paper>
        )}

        {/* dashboard cards */}
        <Grid container spacing={1.5}>
          {dashLoading ? (
            Array.from({ length: 5 }).map((_, i) => <Grid item xs={6} sm={4} md={2.4} key={i}><Skeleton variant="rounded" height={86} /></Grid>)
          ) : (
            <>
              <Grid item xs={6} sm={4} md={2.4}><StatCard label="Total candidates" value={dash?.totalCandidates ?? 0} color="primary" /></Grid>
              <Grid item xs={6} sm={4} md={2.4}><StatCard label="Shortlisted" value={dash?.shortlisted ?? 0} color="warning" /></Grid>
              <Grid item xs={6} sm={4} md={2.4}><StatCard label="Interviewed" value={dash?.interviewed ?? 0} color="primary" /></Grid>
              <Grid item xs={6} sm={4} md={2.4}><StatCard label="Ready to hire" value={dash?.readyToHire ?? 0} color="success" /></Grid>
              <Grid item xs={6} sm={4} md={2.4}><StatCard label="Immediate joiners" value={dash?.immediateJoiners ?? 0} color="warning" /></Grid>
            </>
          )}
        </Grid>

        {/* AI natural-language search */}
        <Paper variant="outlined" sx={{ p: 2, borderRadius: 3, background: 'linear-gradient(120deg, rgba(124,58,237,0.06), rgba(236,72,153,0.05))' }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5}>
            <TextField
              fullWidth placeholder="Ask AI: “React developer with 3+ years in fintech, notice under 30 days, Bangalore”"
              value={aiQuery} onChange={(e) => setAiQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && aiQuery.trim()) aiSearch.mutate(aiQuery.trim()); }}
              InputProps={{ startAdornment: (<InputAdornment position="start"><AutoAwesomeIcon color="secondary" fontSize="small" /></InputAdornment>) }}
            />
            <Button variant="contained" color="secondary" disabled={aiSearch.isPending || !aiQuery.trim()} onClick={() => aiSearch.mutate(aiQuery.trim())} sx={{ borderRadius: 2, minWidth: 130 }}>
              {aiSearch.isPending ? 'Searching…' : 'AI Search'}
            </Button>
            {aiResults && <Button onClick={() => { setAiResults(null); setAiQuery(''); }}>Clear</Button>}
          </Stack>
          {aiResults && (
            <Alert severity="info" sx={{ mt: 1.5, borderRadius: 2 }}>
              {aiResults.source === 'AI' ? '🤖 AI-ranked results' : '⚠ AI unavailable — keyword fallback'} · final selection stays with you
            </Alert>
          )}
        </Paper>

        {/* toolbar */}
        {!aiResults && (
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
            <TextField
              size="small" placeholder="Search name, email, company…" sx={{ minWidth: 260 }}
              value={filters.q} onChange={(e) => { setFilters({ ...filters, q: e.target.value }); setPage(1); }}
              InputProps={{ startAdornment: (<InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>) }}
            />
            <Button variant="outlined" startIcon={<FilterListIcon />} onClick={() => setFilterOpen(true)} sx={{ borderRadius: 2 }}>
              Filters {(filters.skills || filters.location || filters.minExp || filters.maxCtc || filters.stage || filters.noticeDaysMax) ? '•' : ''}
            </Button>
            <Select size="small" value={filters.sort} onChange={(e) => setFilters({ ...filters, sort: e.target.value })} sx={{ minWidth: 150 }}>
              <MenuItem value="recent">Recently updated</MenuItem>
              <MenuItem value="experience">Most experienced</MenuItem>
              <MenuItem value="expectedCtc">Highest expected CTC</MenuItem>
              <MenuItem value="notice">Shortest notice</MenuItem>
              <MenuItem value="name">Name A–Z</MenuItem>
            </Select>
            <Box sx={{ flex: 1 }} />
            {selected.size >= 2 && (
              <Button variant="contained" color="secondary" startIcon={<CompareIcon />} onClick={() => setCompareOpen(true)} sx={{ borderRadius: 2 }}>
                Compare ({selected.size})
              </Button>
            )}
            <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
              <ToggleButton value="cards"><GridViewIcon /></ToggleButton>
              <ToggleButton value="table"><TableViewIcon /></ToggleButton>
            </ToggleButtonGroup>
          </Stack>
        )}

        {/* directory */}
        {view === 'cards' || aiResults ? (
          <Grid container spacing={1.5} alignItems="stretch">
            {isLoading
              ? Array.from({ length: 8 }).map((_, i) => <Grid item xs={12} sm={6} md={4} lg={3} key={i}><Skeleton variant="rounded" height={230} /></Grid>)
              : rows.map((c) => <Grid item xs={12} sm={6} md={4} lg={3} key={c.id} sx={{ display: 'flex' }}><Box sx={{ width: '100%' }}><CandidateCard c={c} /></Box></Grid>)}
            {!isLoading && !rows.length && (
              <Grid item xs={12}>
                <Alert severity="info" sx={{ borderRadius: 3 }}>
                  No candidates {aiResults ? 'matched' : 'found'} — upload resumes to build your pool, or loosen the filters.
                </Alert>
              </Grid>
            )}
          </Grid>
        ) : (
          <Paper variant="outlined" sx={{ borderRadius: 3, overflow: 'hidden' }}>
            <DataGrid
              autoHeight rows={rows} columns={columns} getRowId={(r: any) => r.id}
              checkboxSelection onRowSelectionModelChange={(m: any) => setSelected(new Set(m.map(String)))}
              rowCount={dir?.total || 0} paginationMode="server"
              paginationModel={{ page: page - 1, pageSize: 50 }}
              onPaginationModelChange={(m: any) => setPage(m.page + 1)}
              loading={isLoading} sx={{ border: 'none' }}
            />
          </Paper>
        )}

        {view === 'cards' && !aiResults && (dir?.total || 0) > (dir?.limit || 24) && (
          <Stack alignItems="center">
            <Pagination count={Math.ceil((dir?.total || 0) / (dir?.limit || 24))} page={page} onChange={(_, p) => setPage(p)} color="primary" />
          </Stack>
        )}
      </Stack>

      {/* ---------- contextual menu ---------- */}
      <Menu open={!!menuFor} anchorEl={menuFor?.anchor} onClose={() => setMenuFor(null)}>
        <MenuItem onClick={() => { const c = menuFor!.candidate; setMenuFor(null); bookmark(c); }}>
          {menuFor?.candidate.bookmarked ? 'Remove bookmark' : 'Bookmark for later'}
        </MenuItem>
        <MenuItem disabled={!collections?.length} onClick={async () => {
          const c = menuFor!.candidate;
          setMenuFor(null);
          const colId = window.prompt(`Add to which collection?\n${(collections || []).map((x: any) => `${x.name} (${x.count})`).join('\n')}\n\nType the exact collection name:`);
          if (!colId) return;
          const col = collections.find((x: any) => x.name.toLowerCase() === colId.toLowerCase());
          if (!col) return feedback.show('Collection not found', true);
          act.mutate({ url: '/recruitment/talent/collections', body: { id: col.id, name: col.name, candidateIds: [...col.candidateIds, c.id] }, okMsg: `Added to ${col.name}` });
        }}>Add to collection</MenuItem>
        <MenuItem onClick={() => { const c = menuFor!.candidate; setMenuFor(null); const tag = window.prompt('Tag (comma-separated):'); if (tag) act.mutate({ url: `/recruitment/candidates/${c.id}`, method: 'patch', body: { tags: [...new Set([...(c.tags || []), ...tag.split(',').map((s: string) => s.trim()).filter(Boolean)])] }, okMsg: 'Tagged' }); }}>
          Add tag
        </MenuItem>
        <MenuItem onClick={() => { const c = menuFor!.candidate; setMenuFor(null); toggleSelect(c.id); feedback.show(selected.has(c.id) ? 'Removed from comparison' : 'Added to comparison — select one more'); }}>
          {selected.has(menuFor?.candidate?.id || '') ? 'Remove from compare' : 'Compare'}
        </MenuItem>
      </Menu>

      {/* ---------- collections menu ---------- */}
      <Menu open={!!collectionMenu} anchorEl={collectionMenu?.anchor} onClose={() => setCollectionMenu(null)}>
        {(collections || []).map((c: any) => (
          <MenuItem key={c.id} onClick={() => {
            setCollectionMenu(null);
            setFilters({ ...filters, q: '' });
            feedback.show(`Collection “${c.name}” — ${c.count} candidates. Use Compare after selecting them.`);
            // load collection members into selection
            setSelected(new Set(c.candidateIds || []));
          }}>
            <CollectionsIcon fontSize="small" sx={{ mr: 1 }} /> {c.name} ({c.count})
          </MenuItem>
        ))}
        <Divider />
        <Box sx={{ px: 2, py: 1 }}>
          <Stack direction="row" spacing={1}>
            <TextField size="small" placeholder="New collection" value={newCollection} onChange={(e) => setNewCollection(e.target.value)} />
            <Button size="small" disabled={!newCollection.trim()} onClick={() => {
              act.mutate({ url: '/recruitment/talent/collections', body: { name: newCollection.trim(), candidateIds: [...selected] }, okMsg: 'Collection created' });
              setNewCollection(''); setCollectionMenu(null);
            }}>Create</Button>
          </Stack>
          {selected.size > 0 && <Typography variant="caption" color="text.secondary">Will contain {selected.size} selected candidate(s)</Typography>}
        </Box>
      </Menu>

      {/* ---------- filter drawer ---------- */}
      <Drawer open={filterOpen} onClose={() => setFilterOpen(false)} anchor="right" sx={{ '& .MuiDrawer-paper': { width: { xs: '100%', sm: 400 }, p: 3 } }}>
        <Stack spacing={2} sx={{ p: 1 }}>
          <Typography variant="h6" fontWeight={800}>Advanced filters</Typography>
          <TextField label="Skills (comma-separated, all must match)" value={filters.skills} onChange={(e) => setFilters({ ...filters, skills: e.target.value })} />
          <Grid container spacing={1}>
            <Grid item xs={6}><TextField label="Min experience (yrs)" type="number" value={filters.minExp} onChange={(e) => setFilters({ ...filters, minExp: e.target.value })} fullWidth /></Grid>
            <Grid item xs={6}><TextField label="Max experience (yrs)" type="number" value={filters.maxExp} onChange={(e) => setFilters({ ...filters, maxExp: e.target.value })} fullWidth /></Grid>
            <Grid item xs={6}><TextField label="Min expected CTC (₹/yr)" type="number" value={filters.minCtc} onChange={(e) => setFilters({ ...filters, minCtc: e.target.value })} fullWidth /></Grid>
            <Grid item xs={6}><TextField label="Max expected CTC (₹/yr)" type="number" value={filters.maxCtc} onChange={(e) => setFilters({ ...filters, maxCtc: e.target.value })} fullWidth /></Grid>
          </Grid>
          <TextField label="Location contains" value={filters.location} onChange={(e) => setFilters({ ...filters, location: e.target.value })} />
          <TextField label="Notice period ≤ (days)" type="number" value={filters.noticeDaysMax} onChange={(e) => setFilters({ ...filters, noticeDaysMax: e.target.value })} />
          <TextField label="Tags (any of, comma-separated)" value={filters.tags} onChange={(e) => setFilters({ ...filters, tags: e.target.value })} />
          <TextField select label="Pipeline stage" value={filters.stage} onChange={(e) => setFilters({ ...filters, stage: e.target.value })}>
            <MenuItem value="">Any stage</MenuItem>
            <MenuItem value="shortlisted">Shortlisted</MenuItem>
            <MenuItem value="interviewed">Interviewed</MenuItem>
            <MenuItem value="ready">Ready to hire</MenuItem>
          </TextField>
          <TextField select label="Talent status" value={filters.talentStatus} onChange={(e) => setFilters({ ...filters, talentStatus: e.target.value })}>
            <MenuItem value="">All</MenuItem>
            {['ACTIVE', 'PASSIVE', 'ON_HOLD', 'ARCHIVED'].map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}
          </TextField>
          <FormControlLabel control={<Checkbox checked={filters.bookmarked} onChange={(e) => setFilters({ ...filters, bookmarked: e.target.checked })} />} label="Bookmarked only ⭐" />
          <Stack direction="row" spacing={1}>
            <Button variant="outlined" fullWidth sx={{ borderRadius: 2 }} onClick={() => { setFilters({ q: '', skills: '', minExp: '', maxExp: '', location: '', minCtc: '', maxCtc: '', noticeDaysMax: '', bookmarked: false, tags: '', stage: '', talentStatus: '', sort: 'recent' }); setPage(1); }}>Reset</Button>
            <Button variant="contained" fullWidth sx={{ borderRadius: 2 }} onClick={() => { setPage(1); setFilterOpen(false); }}>Apply filters</Button>
          </Stack>
        </Stack>
      </Drawer>

      {/* ---------- upload results ---------- */}
      <Dialog open={!!uploadResults} onClose={() => setUploadResults(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Resume upload results</DialogTitle>
        <DialogContent>
          <Stack spacing={1}>
            {(uploadResults || []).map((r: any, i: number) => (
              <Alert key={i} severity={r.status === 'ERROR' ? 'error' : r.status === 'DUPLICATE' ? 'warning' : 'success'} sx={{ borderRadius: 2 }}>
                <b>{r.fileName}</b> — {pretty(r.status)}
                {r.candidate && `: ${r.candidate.fullName}${r.candidate.skills?.length ? ` (${r.candidate.skills.slice(0, 5).join(', ')})` : ''}`}
                {r.existing && ` — already in pool as ${r.existing.fullName}; resume version attached`}
                {r.error && ` — ${r.error}`}
              </Alert>
            ))}
          </Stack>
        </DialogContent>
        <DialogActions><Button onClick={() => setUploadResults(null)}>Close</Button></DialogActions>
      </Dialog>

      {/* ---------- add to requisition ---------- */}
      {addToReqFor && <AddToRequisitionDialog candidate={addToReqFor} onClose={() => setAddToReqFor(null)} />}

      {/* ---------- JD match ---------- */}
      {jdMatchOpen && (
        <JdMatchDialog
          onClose={() => setJdMatchOpen(false)}
          onAdd={(candidateId) => { setAddToReqFor({ id: candidateId, fullName: 'Candidate', email: '' }); setJdMatchOpen(false); }}
        />
      )}

      {/* ---------- compare ---------- */}
      {compareOpen && <CompareDialog ids={[...selected]} onClose={() => setCompareOpen(false)} />}

      {/* ---------- profile ---------- */}
      {profileId && <CandidateProfileDrawer id={profileId} onClose={() => setProfileId(null)} onAddToRole={(c) => setAddToReqFor(c)} />}
    </Page>
  );
}

// ================= add to requisition =================

function AddToRequisitionDialog({ candidate, onClose }: { candidate: any; onClose: () => void }) {
  const feedback = useFeedback();
  const queryClient = useQueryClient();
  const { data: reqs } = useQuery({
    queryKey: ['open-reqs'],
    queryFn: () => api.get('/recruitment/requisitions', { params: { status: 'OPEN' } }).then((r) => r.data),
  });
  const { data: approved } = useQuery({
    queryKey: ['approved-reqs'],
    queryFn: () => api.get('/recruitment/requisitions', { params: { status: 'APPROVED' } }).then((r) => r.data),
  });
  const add = useMutation({
    mutationFn: (reqId: string) => api.post(`/recruitment/requisitions/${reqId}/applications`, { candidateId: candidate.id }),
    onSuccess: () => {
      feedback.show(`${candidate.fullName || 'Candidate'} added to pipeline (SOURCED)`);
      queryClient.invalidateQueries();
      onClose();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const list = [...(reqs || []), ...(approved || [])];
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Add {candidate.fullName} to a job requirement</DialogTitle>
      <DialogContent>
        {feedback.node}
        <List dense>
          {list.map((r: any) => (
            <ListItemButton key={r.id} onClick={() => add.mutate(r.id)} disabled={add.isPending}>
              <Stack sx={{ width: '100%' }}>
                <Typography variant="body2" fontWeight={700}>{r.jobTitle}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {r.requisitionNumber} · {r.pipelineCounts ? Object.values(r.pipelineCounts).reduce((a: any, b: any) => a + b, 0) : 0} in pipeline · {pretty(r.status)}
                </Typography>
              </Stack>
            </ListItemButton>
          ))}
          {!list.length && <Alert severity="info">No open/approved requisitions — create one in Recruitment first.</Alert>}
        </List>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button></DialogActions>
    </Dialog>
  );
}

// ================= JD match dialog =================

function JdMatchDialog({ onClose, onAdd }: { onClose: () => void; onAdd: (candidateId: string) => void }) {
  const feedback = useFeedback();
  const [reqId, setReqId] = useState('');
  const { data: reqs } = useQuery({
    queryKey: ['match-reqs'],
    queryFn: () => api.get('/recruitment/requisitions').then((r) => r.data),
  });
  const eligible = (reqs || []).filter((r: any) => ['APPROVED', 'OPEN', 'ON_HOLD'].includes(r.status));
  const match = useMutation({
    mutationFn: () => api.post('/recruitment/talent/match-requisition', { requisitionId: reqId }).then((r) => r.data),
    onError: (e) => feedback.show(apiError(e), true),
  });
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        <Stack direction="row" spacing={1} alignItems="center"><AutoAwesomeIcon color="secondary" /> AI match against a job description</Stack>
      </DialogTitle>
      <DialogContent>
        {feedback.node}
        <Stack spacing={2}>
          <TextField select label="Job requirement" value={reqId} onChange={(e) => setReqId(e.target.value)} disabled={match.isPending}>
            {eligible.map((r: any) => <MenuItem key={r.id} value={r.id}>{r.requisitionNumber} — {r.jobTitle}</MenuItem>)}
          </TextField>
          <Button variant="contained" color="secondary" disabled={!reqId || match.isPending} onClick={() => match.mutate()} sx={{ alignSelf: 'flex-start', borderRadius: 2 }}>
            {match.isPending ? 'Scoring pool…' : 'Score candidates'}
          </Button>
          {match.data && (
            <>
              <Alert severity="info" sx={{ borderRadius: 2 }}>
                {match.data.source === 'AI' ? '🤖 AI-scored' : '⚠ AI unavailable — skill-overlap fallback'} · explanations only — you decide
              </Alert>
              <Stack spacing={1}>
                {(match.data.matches || []).map((m: any) => (
                  <Paper key={m.id} variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
                    <Stack direction="row" spacing={1.5} alignItems="center">
                      <Chip color="secondary" label={`${m.aiScore}%`} />
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={700}>{m.fullName}</Typography>
                        <Typography variant="caption" color="text.secondary">{m.aiReason}</Typography>
                        {m.aiGaps && <Typography variant="caption" color="warning.main" display="block">⚠ {m.aiGaps}</Typography>}
                      </Box>
                      <Button size="small" startIcon={<WorkIcon />} onClick={() => onAdd(m.id)}>Add to role</Button>
                    </Stack>
                  </Paper>
                ))}
                {!match.data.matches?.length && <Alert severity="info">No candidates matched.</Alert>}
              </Stack>
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

// ================= compare dialog =================

function CompareDialog({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const { data, isLoading } = useQuery({
    queryKey: ['talent-compare', ids],
    queryFn: () => api.post('/recruitment/talent/compare', { ids }).then((r) => r.data),
  });
  const rowsDef = [
    { label: 'Experience (yrs)', get: (c: any) => c.totalExperienceYears ?? '—' },
    { label: 'Current role', get: (c: any) => c.currentDesignation || '—' },
    { label: 'Company', get: (c: any) => c.currentCompany || '—' },
    { label: 'Location', get: (c: any) => c.location || '—' },
    { label: 'Expected CTC', get: (c: any) => fmtCtc(c.expectedCtc) },
    { label: 'Notice period', get: (c: any) => (c.noticePeriodDays != null ? `${c.noticePeriodDays}d` : '—') },
    { label: 'Applications', get: (c: any) => c.applicationCount ?? 0 },
    { label: 'Interviews', get: (c: any) => c.interviewCount ?? 0 },
    { label: 'Technical', get: (c: any) => c.avgRatings?.technicalSkills ?? '—' },
    { label: 'Problem solving', get: (c: any) => c.avgRatings?.problemSolving ?? '—' },
    { label: 'Communication', get: (c: any) => c.avgRatings?.communication ?? '—' },
    { label: 'Recommendations', get: (c: any) => c.recommendations?.length ? c.recommendations.map(pretty).join(', ') : '—' },
    { label: 'Top skills', get: (c: any) => (c.skills || []).slice(0, 6).join(', ') || '—' },
    { label: 'Education', get: (c: any) => c.education || '—' },
    { label: 'AI summary', get: (c: any) => c.aiSummary || '—' },
  ];
  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle>Compare candidates ({ids.length})</DialogTitle>
      <DialogContent>
        {isLoading ? <Skeleton variant="rounded" height={400} /> : (
          <Box sx={{ overflowX: 'auto' }}>
            <Grid container>
              <Grid item xs={2} />
              {data?.map((c: any) => (
                <Grid item xs={10 / Math.max(2, data.length)} key={c.id} sx={{ minWidth: 200 }}>
                  <Stack alignItems="center" spacing={1} sx={{ mb: 1 }}>
                    <Avatar sx={{ bgcolor: 'secondary.main', width: 48, height: 48, fontWeight: 800 }}>{initials(c.fullName)}</Avatar>
                    <Typography variant="subtitle2" fontWeight={800} align="center">{c.fullName}</Typography>
                  </Stack>
                </Grid>
              ))}
              {rowsDef.map((row) => (
                <Stack direction="row" key={row.label} sx={{ width: '100%', flexWrap: 'wrap' }}>
                  <Grid item xs={12} sm={2}><Typography variant="caption" fontWeight={800}>{row.label}</Typography></Grid>
                  {data?.map((c: any) => (
                    <Grid item xs={12 / Math.max(2, data.length)} key={c.id + row.label} sx={{ minWidth: 160, borderTop: '1px solid', borderColor: 'divider', py: 0.75 }}>
                      <Typography variant="body2">{String(row.get(c))}</Typography>
                    </Grid>
                  ))}
                </Stack>
              ))}
            </Grid>
          </Box>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

// ================= candidate profile drawer =================

function CandidateProfileDrawer({ id, onClose, onAddToRole }: { id: string; onClose: () => void; onAddToRole: (c: any) => void }) {
  const feedback = useFeedback();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState(0);
  const [resumeUrl, setResumeUrl] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const { data: c, isLoading } = useQuery({
    queryKey: ['candidate', id],
    queryFn: () => api.get(`/recruitment/candidates/${id}`).then((r) => r.data),
  });

  const loadResume = useMutation({
    mutationFn: () => api.get(`/recruitment/candidates/${id}/resume-url`).then((r) => r.data),
    onSuccess: (d) => setResumeUrl(d.url),
    onError: (e) => feedback.show(apiError(e), true),
  });

  const addNote = useMutation({
    mutationFn: () => api.post(`/recruitment/candidates/${id}/note`, { text: note }),
    onSuccess: () => { setNote(''); feedback.show('Note added'); queryClient.invalidateQueries({ queryKey: ['candidate', id] }); },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const timelineIcon: Record<string, string> = {
    CREATED: '➕', SOURCE: '🔍', RESUME: '📄', NOTE: '📝', STAGE: '➡️', INTERVIEW: '🗓️',
  };

  return (
    <Drawer open onClose={onClose} anchor="right" sx={{ '& .MuiDrawer-paper': { width: { xs: '100%', sm: 620 }, p: 3 } }}>
      {feedback.node}
      {isLoading || !c ? (
        <Stack spacing={1.5} sx={{ p: 1 }}><Skeleton variant="rounded" height={90} /><Skeleton variant="rounded" height={300} /></Stack>
      ) : (
        <Stack spacing={2} sx={{ p: 1 }}>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Avatar sx={{ bgcolor: 'secondary.main', width: 56, height: 56, fontWeight: 800, fontSize: 20 }}>{initials(c.fullName)}</Avatar>
            <Box sx={{ flex: 1 }}>
              <Typography variant="h6" fontWeight={800}>{c.fullName}</Typography>
              <Typography variant="body2" color="text.secondary">
                {c.currentDesignation || '—'}{c.currentCompany ? ` @ ${c.currentCompany}` : ''} · {c.totalExperienceYears ?? '?'} yrs
              </Typography>
            </Box>
            <Button variant="contained" startIcon={<WorkIcon />} onClick={() => onAddToRole(c)} sx={{ borderRadius: 2 }}>Add to role</Button>
            <Button onClick={onClose}>Close</Button>
          </Stack>
          {c.aiSummary && <Alert severity="info" sx={{ borderRadius: 2 }}>🤖 {c.aiSummary}</Alert>}
          <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
            {(c.skills || []).map((s: string) => <Chip key={s} label={s} size="small" sx={{ height: 22, bgcolor: 'action.selected' }} />)}
            {(c.tags || []).map((t: string) => <Chip key={t} label={`#${t}`} size="small" variant="outlined" color="secondary" />)}
          </Stack>

          <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto">
            <Tab label="Overview" /><Tab label="Resume" /><Tab label="History" /><Tab label={`Interviews (${c.interviews?.length || 0})`} /><Tab label="Notes" /><Tab label="Timeline" />
          </Tabs>

          {tab === 0 && (
            <Stack spacing={1.5}>
              <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
                <Typography variant="subtitle2" sx={{ mb: 1 }}>Contact & compensation</Typography>
                <Grid container spacing={1}>
                  <Grid item xs={6}><Typography variant="caption" display="block" color="text.secondary">Email</Typography><b>{c.email}</b></Grid>
                  <Grid item xs={6}><Typography variant="caption" display="block" color="text.secondary">Phone</Typography><b>{c.phone || '—'}</b></Grid>
                  <Grid item xs={6}><Typography variant="caption" display="block" color="text.secondary">Location</Typography><b>{c.location || '—'}</b></Grid>
                  <Grid item xs={6}><Typography variant="caption" display="block" color="text.secondary">Notice period</Typography><b>{c.noticePeriodDays != null ? `${c.noticePeriodDays} days` : '—'}</b></Grid>
                  <Grid item xs={6}><Typography variant="caption" display="block" color="text.secondary">Current CTC</Typography><b>{fmtCtc(c.currentCtc)}</b></Grid>
                  <Grid item xs={6}><Typography variant="caption" display="block" color="text.secondary">Expected CTC</Typography><b>{fmtCtc(c.expectedCtc)}</b></Grid>
                  {(c.links?.linkedin || c.links?.github || c.links?.portfolio) && (
                    <Grid item xs={12}>
                      {c.links?.linkedin && <Chip size="small" label="LinkedIn" component="a" href={c.links.linkedin} target="_blank" clickable sx={{ mr: 0.5 }} />}
                      {c.links?.github && <Chip size="small" label="GitHub" component="a" href={c.links.github} target="_blank" clickable sx={{ mr: 0.5 }} />}
                      {c.links?.portfolio && <Chip size="small" label="Portfolio" component="a" href={c.links.portfolio} target="_blank" clickable />}
                    </Grid>
                  )}
                </Grid>
              </Paper>
              <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
                <Typography variant="subtitle2" sx={{ mb: 1 }}>Education & certifications</Typography>
                <Typography variant="body2">{c.education || '—'}</Typography>
                {c.certifications && <Typography variant="body2" color="text.secondary">🎓 {c.certifications}</Typography>}
              </Paper>
              {!!c.applications?.length && (
                <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
                  <Typography variant="subtitle2" sx={{ mb: 1 }}>Pipelines</Typography>
                  {c.applications.map((a: any) => (
                    <Stack key={a.id} direction="row" spacing={1} alignItems="center" sx={{ py: 0.5 }}>
                      <StatusChip status={a.currentStage} />
                      <Typography variant="body2" sx={{ flex: 1 }}>{a.jobTitle} ({a.requisitionNumber})</Typography>
                    </Stack>
                  ))}
                </Paper>
              )}
            </Stack>
          )}

          {tab === 1 && (
            <Stack spacing={1.5} sx={{ height: '100%' }}>
              <Stack direction="row" spacing={1}>
                <Button variant="contained" startIcon={<DescriptionIcon />} onClick={() => loadResume.mutate()} disabled={loadResume.isPending} sx={{ borderRadius: 2 }}>
                  {loadResume.isPending ? 'Opening…' : `Preview resume (${c.resumeVersions?.length || 0} version${c.resumeVersions?.length === 1 ? '' : 's'})`}
                </Button>
              </Stack>
              {resumeUrl ? (
                <Box component="iframe" src={resumeUrl} sx={{ flex: 1, minHeight: 480, borderRadius: 3, border: '1px solid', borderColor: 'divider' }} />
              ) : (
                <Alert severity={c.resumeVersions?.length ? 'info' : 'warning'} sx={{ borderRadius: 2 }}>
                  {c.resumeVersions?.length ? 'Click preview for a signed, embedded PDF view.' : 'No resume on file — upload one from the Talent Pool toolbar.'}
                </Alert>
              )}
              {(c.resumeVersions || []).map((v: any, i: number) => (
                <Typography key={i} variant="caption" color="text.secondary">
                  v{i + 1}: {v.fileName} · uploaded {fmtDate(v.uploadedAt)}{v.parseSource === 'DEEPSEEK' ? ' · 🤖 AI-parsed' : ''}
                </Typography>
              ))}
            </Stack>
          )}

          {tab === 2 && (
            <Stack spacing={1}>
              {(c.employmentHistory || []).map((h: any, i: number) => (
                <Paper key={i} variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
                  <Stack direction="row" justifyContent="space-between">
                    <Typography variant="body2" fontWeight={800}>{h.designation || '—'}</Typography>
                    <Typography variant="caption" color="text.secondary">{h.startDate || '?'} → {h.endDate || 'Present'}</Typography>
                  </Stack>
                  <Typography variant="body2" color="text.secondary">{h.company || '—'}</Typography>
                  {h.description && <Typography variant="caption" display="block" sx={{ mt: 0.5 }}>{h.description}</Typography>}
                </Paper>
              ))}
              {!c.employmentHistory?.length && <Alert severity="info" sx={{ borderRadius: 2 }}>No employment history recorded.</Alert>}
            </Stack>
          )}

          {tab === 3 && (
            <Stack spacing={1}>
              {(c.interviews || []).map((i: any) => (
                <Paper key={i.id} variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
                  <Stack direction="row" justifyContent="space-between">
                    <Typography variant="body2" fontWeight={800}>Round {i.roundNumber}: {i.roundName}</Typography>
                    <StatusChip status={i.status} />
                  </Stack>
                  <Typography variant="caption" color="text.secondary">
                    {i.jobTitle} · {fmtDate(i.scheduledAt)} · interviewer {i.interviewerName || '—'}
                  </Typography>
                  {i.feedback?.submittedAt && (
                    <Stack spacing={0.5} sx={{ mt: 1 }}>
                      <Stack direction="row" spacing={2}>
                        {(['technicalSkills', 'problemSolving', 'communication', 'relevantExperience', 'roleCompetency'] as const).map((k) => (
                          <Box key={k}>
                            <Typography variant="caption" display="block" color="text.secondary">{pretty(k)}</Typography>
                            <Rating value={(i.feedback[k] || 0) / 2} precision={0.5} readOnly size="small" />
                          </Box>
                        ))}
                      </Stack>
                      {i.feedback.recommendation && <Chip size="small" color={String(i.feedback.recommendation).includes('HIRE') ? 'success' : 'warning'} label={pretty(i.feedback.recommendation)} />}
                      {i.feedback.strengths && <Typography variant="caption" display="block">💪 {i.feedback.strengths}</Typography>}
                      {i.feedback.concerns && <Typography variant="caption" display="block">⚠ {i.feedback.concerns}</Typography>}
                    </Stack>
                  )}
                </Paper>
              ))}
              {!c.interviews?.length && <Alert severity="info" sx={{ borderRadius: 2 }}>No interviews yet.</Alert>}
            </Stack>
          )}

          {tab === 4 && (
            <Stack spacing={1.5}>
              {(c.notes || []).slice().reverse().map((n: any, i: number) => (
                <Paper key={i} variant="outlined" sx={{ p: 1.5, borderRadius: 2, bgcolor: 'action.hover' }}>
                  <Typography variant="caption" fontWeight={800}>{n.byName} · {fmtDate(n.at)}</Typography>
                  <Typography variant="body2">{n.text}</Typography>
                </Paper>
              ))}
              <Stack direction="row" spacing={1}>
                <TextField size="small" placeholder="Add an internal note…" value={note} onChange={(e) => setNote(e.target.value)} sx={{ flex: 1 }} multiline />
                <Button variant="contained" disabled={!note.trim() || addNote.isPending} onClick={() => addNote.mutate()} sx={{ borderRadius: 2, alignSelf: 'flex-start' }}>Save</Button>
              </Stack>
            </Stack>
          )}

          {tab === 5 && (
            <Stack spacing={0.5}>
              {(c.timeline || []).map((t: any, i: number) => (
                <Stack key={i} direction="row" spacing={1} sx={{ py: 0.25 }}>
                  <Typography sx={{ width: 22 }}>{timelineIcon[t.type] || '•'}</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ width: 90 }}>{fmtDate(t.at)}</Typography>
                  <Typography variant="body2">{t.detail}</Typography>
                </Stack>
              ))}
              {!c.timeline?.length && <Alert severity="info" sx={{ borderRadius: 2 }}>No activity yet.</Alert>}
            </Stack>
          )}
        </Stack>
      )}
    </Drawer>
  );
}
