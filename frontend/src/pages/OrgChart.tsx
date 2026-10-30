import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  Handle,
  Position,
  ReactFlowProvider,
  type Node,
  type Edge,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Avatar,
  Box,
  Button,
  Card,
  Chip,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
  useTheme,
} from '@mui/material';
import UnfoldLessIcon from '@mui/icons-material/UnfoldLess';
import UnfoldMoreIcon from '@mui/icons-material/UnfoldMore';
import CenterFocusStrongIcon from '@mui/icons-material/CenterFocusStrong';
import { api } from '../api/client';
import { Page, Loading } from '../components/ui';

/* ---------- layout constants ---------- */
const NODE_W = 240;
const NODE_H = 108;
const DIRECTOR_W = 270;
const DIRECTOR_H = 124;
const GAP_X = 36;
const GAP_Y = 130;

type GraphData = {
  nodes: { id: string; name: string; designation: string; department: string | null; departmentId: string | null; photoUrl: string | null; leadershipLevel: string | null }[];
  edges: { source: string; target: string }[];
  leadershipGroup: { memberIds: string[] };
  unassigned: { memberIds: string[] };
  issues: { code: string; employeeId: string }[];
};

/* ---------- custom node card ---------- */
function OrgNode({ data, selected }: NodeProps) {
  const d = data as any;
  const theme = useTheme();
  if (d.kind === 'COMPANY') {
    return (
      <Box
        sx={{
          px: 3.5,
          py: 1.6,
          borderRadius: '16px',
          background: 'linear-gradient(120deg,#0B1220,#1D3A6E)',
          color: '#fff',
          border: '1px solid rgba(96,165,250,0.4)',
          textAlign: 'center',
          boxShadow: '0 10px 30px rgba(11,18,32,0.35)',
        }}
      >
        <Typography variant="overline" sx={{ letterSpacing: 3, opacity: 0.75, display: 'block', lineHeight: 1 }}>
          Directors
        </Typography>
        <Typography variant="subtitle1" fontWeight={800} sx={{ mt: 0.5 }}>
          Replaice Technologies
        </Typography>
        <Handle type="source" position={Position.Bottom} style={{ background: '#60A5FA' }} />
      </Box>
    );
  }
  const isDirector = d.kind === 'DIRECTOR';
  const highlight = d.highlight || selected;
  return (
    <Card
      onClick={() => d.onOpen?.(d.id)}
      sx={{
        width: isDirector ? DIRECTOR_W : NODE_W,
        minHeight: isDirector ? DIRECTOR_H : NODE_H,
        p: 1.5,
        cursor: 'pointer',
        borderRadius: '14px',
        border: highlight ? '2px solid' : '1px solid',
        borderColor: isDirector ? 'primary.main' : highlight ? 'primary.main' : 'divider',
        boxShadow: isDirector
          ? `0 10px 28px rgba(37,99,235,${highlight ? 0.4 : 0.22})`
          : theme.shadows[highlight ? 4 : 1],
        transition: 'box-shadow .2s, border-color .2s',
        '&:hover': { boxShadow: 4 },
        ...(d.dimmed ? { opacity: 0.25 } : {}),
      }}
    >
      <Handle type="target" position={Position.Top} style={{ background: '#94A3B8' }} />
      <Stack direction="row" spacing={1.25} alignItems="center">
        <Avatar
          src={d.photoUrl || undefined}
          sx={{
            width: isDirector ? 46 : 38,
            height: isDirector ? 46 : 38,
            fontSize: isDirector ? 18 : 15,
            fontWeight: 800,
            bgcolor: isDirector ? 'primary.main' : 'secondary.main',
          }}
        >
          {d.name?.[0]}
        </Avatar>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Stack direction="row" spacing={0.5} alignItems="center">
            <Typography variant="body2" fontWeight={800} noWrap sx={{ flex: 1 }}>
              {d.name}
            </Typography>
            {isDirector && <Chip label="DIRECTOR" size="small" color="primary" sx={{ height: 18, fontSize: 9, borderRadius: 1.5 }} />}
          </Stack>
          <Typography variant="caption" color="text.secondary" noWrap display="block">
            {d.designation}
          </Typography>
          {d.department && (
            <Typography variant="caption" color="text.secondary" noWrap display="block" sx={{ opacity: 0.75 }}>
              {d.department}
            </Typography>
          )}
        </Box>
      </Stack>
      {d.reportCount > 0 && (
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 0.75 }}>
          <Typography variant="caption" color="text.secondary">
            {d.reportCount} report{d.reportCount > 1 ? 's' : ''}
          </Typography>
          <Tooltip title={d.collapsed ? 'Expand team' : 'Collapse team'}>
            <Button
              size="small"
              startIcon={d.collapsed ? <UnfoldMoreIcon /> : <UnfoldLessIcon />}
              onClick={(e) => {
                e.stopPropagation();
                d.onToggle?.(d.id);
              }}
              sx={{ minWidth: 0, px: 1, fontSize: 11 }}
            >
              {d.collapsed ? 'Expand' : 'Collapse'}
            </Button>
          </Tooltip>
        </Stack>
      )}
      <Handle type="source" position={Position.Bottom} style={{ background: '#94A3B8' }} />
    </Card>
  );
}

const nodeTypes = { org: OrgNode };

export default function OrgChartPage() {
  const nav = useNavigate();
  const theme = useTheme();
  const { data, isLoading } = useQuery({
    queryKey: ['org-graph'],
    queryFn: () => api.get('/employees/org/chart').then((r) => r.data as GraphData),
  });
  const { data: departments } = useQuery({
    queryKey: ['departments'],
    queryFn: () => api.get('/departments').then((r) => r.data),
  });

  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [highlightChain, setHighlightChain] = useState<Set<string>>(new Set());
  const [rfInstance, setRfInstance] = useState<any>(null);

  /* build the tree + positions */
  const { flowNodes, flowEdges } = useMemo(() => {
    if (!data) return { flowNodes: [] as Node[], flowEdges: [] as Edge[] };
    const childrenOf = new Map<string, string[]>();
    const parentOf = new Map<string, string>();
    for (const e of data.edges) {
      if (!childrenOf.has(e.source)) childrenOf.set(e.source, []);
      childrenOf.get(e.source)!.push(e.target);
      parentOf.set(e.target, e.source);
    }
    const reportCount = (id: string): number => {
      const kids = childrenOf.get(id) || [];
      return kids.length + kids.reduce((a, k) => a + reportCount(k), 0);
    };

    const COMPANY = 'company-root';
    const roots = [...data.leadershipGroup.memberIds, ...data.unassigned.memberIds];
    childrenOf.set(COMPANY, roots);
    roots.forEach((r) => parentOf.set(r, COMPANY));

    // visibility: collapse hides subtrees; department filter keeps dept + ancestors
    const inDept = (id: string) => {
      if (deptFilter === 'ALL') return true;
      const n = data.nodes.find((x) => x.id === id);
      return n?.departmentId === deptFilter;
    };
    const subtreeMatches = (id: string): boolean => {
      if (inDept(id)) return true;
      return (childrenOf.get(id) || []).some(subtreeMatches);
    };
    const visible = new Set<string>([COMPANY]);
    const walk = (id: string) => {
      if (id !== COMPANY) visible.add(id);
      if (collapsed.has(id)) return;
      for (const c of childrenOf.get(id) || []) {
        if (deptFilter !== 'ALL' && !subtreeMatches(c)) continue;
        walk(c);
      }
    };
    walk(COMPANY);

    // tidy-tree layout: leaves sequential, parents centered over children
    const positions = new Map<string, { x: number; y: number }>();
    let leafX = 0;
    const depthOf = (id: string): number => {
      let d = 0;
      let cur: string | undefined = id;
      while (cur && cur !== COMPANY) {
        cur = parentOf.get(cur);
        d += 1;
      }
      return d;
    };
    const assign = (id: string): number => {
      const kids = (childrenOf.get(id) || []).filter((c) => visible.has(c));
      const depth = depthOf(id);
      let x: number;
      if (!kids.length) {
        x = leafX * (NODE_W + GAP_X);
        leafX += 1;
      } else {
        const xs = kids.map(assign);
        x = (xs[0] + xs[xs.length - 1]) / 2;
      }
      positions.set(id, { x, y: depth * (DIRECTOR_H + GAP_Y) });
      return x;
    };
    assign(COMPANY);

    const nameOf = (id: string) => data.nodes.find((n) => n.id === id)?.name || 'Unassigned';

    const flowNodes: Node[] = [...visible]
      .map((id): Node | null => {
        if (id === COMPANY) {
          return {
            id: COMPANY,
            type: 'org',
            position: positions.get(COMPANY)!,
            data: { kind: 'COMPANY' },
            draggable: false,
          };
        }
        const n = data.nodes.find((x) => x.id === id);
        if (!n) return null;
        const isDirector = data.leadershipGroup.memberIds.includes(id);
        return {
          id,
          type: 'org',
          position: positions.get(id)!,
          data: {
            kind: isDirector ? 'DIRECTOR' : 'EMPLOYEE',
            ...n,
            reportCount: reportCount(id),
            collapsed: collapsed.has(id),
            onToggle: (nid: string) =>
              setCollapsed((prev) => {
                const next = new Set(prev);
                if (next.has(nid)) next.delete(nid);
                else next.add(nid);
                return next;
              }),
            onOpen: (nid: string) => nav(`/team-vibes/people/${nid}`),
            highlight: highlightChain.has(id),
            dimmed: highlightChain.size > 0 && !highlightChain.has(id),
          },
        };
      })
      .filter(Boolean) as Node[];

    const flowEdges: Edge[] = data.edges
      .filter((e) => visible.has(e.source) && visible.has(e.target))
      .map((e) => ({
        id: `${e.source}->${e.target}`,
        source: e.source,
        target: e.target,
        type: 'smoothstep',
        animated: highlightChain.has(e.target),
        style: {
          stroke: highlightChain.has(e.target) ? '#2563EB' : theme.palette.divider,
          strokeWidth: highlightChain.has(e.target) ? 2.5 : 1.5,
        },
      }));
    // company → directors edges
    for (const r of roots) {
      if (!visible.has(r)) continue;
      flowEdges.push({
        id: `company->${r}`,
        source: COMPANY,
        target: r,
        type: 'smoothstep',
        animated: highlightChain.has(r),
        style: {
          stroke: highlightChain.has(r) ? '#2563EB' : 'rgba(96,165,250,0.7)',
          strokeWidth: highlightChain.has(r) ? 2.5 : 2,
        },
      });
    }
    return { flowNodes, flowEdges };
  }, [data, collapsed, deptFilter, highlightChain, nav, theme.palette.divider]);

  /* search: expand ancestors, highlight chain, center */
  const runSearch = useCallback(
    (q: string) => {
      if (!data || !q.trim()) {
        setHighlightChain(new Set());
        return;
      }
      const term = q.toLowerCase();
      const hit = data.nodes.find(
        (n) => n.name.toLowerCase().includes(term) || (n.designation || '').toLowerCase().includes(term),
      );
      if (!hit) {
        setHighlightChain(new Set());
        return;
      }
      // ancestor chain
      const parentOf = new Map<string, string>();
      data.edges.forEach((e) => parentOf.set(e.target, e.source));
      const chain = new Set<string>([hit.id]);
      let cur: string | undefined = parentOf.get(hit.id);
      while (cur) {
        chain.add(cur);
        cur = parentOf.get(cur);
      }
      setCollapsed(new Set()); // expand everything so the node is visible
      setHighlightChain(chain);
      const node = flowNodes.find((n) => n.id === hit.id);
      if (node && rfInstance) {
        setTimeout(() => {
          rfInstance.setCenter(node.position.x + NODE_W / 2, node.position.y + NODE_H / 2, { zoom: 1, duration: 700 });
        }, 120);
      }
    },
    [data, flowNodes, rfInstance],
  );

  useEffect(() => {
    const t = setTimeout(() => runSearch(search), 300);
    return () => clearTimeout(t);
  }, [search, runSearch]);

  if (isLoading || !data) return <Loading label="Building the organization…" />;

  return (
    <Page
      title="Organization Chart"
      subtitle={`${data.nodes.length} people · one unified hierarchy`}
      actions={
        <>
          <TextField
            size="small"
            label="Search people"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            sx={{ width: 210 }}
          />
          <TextField
            select
            size="small"
            label="View"
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            sx={{ width: 190 }}
          >
            <MenuItem value="ALL">Entire organization</MenuItem>
            {(departments || []).map((d: any) => (
              <MenuItem key={d.id} value={d.id}>
                {d.name}
              </MenuItem>
            ))}
          </TextField>
          <Button
            size="small"
            startIcon={<UnfoldMoreIcon />}
            onClick={() => setCollapsed(new Set())}
          >
            Expand all
          </Button>
          <Button
            size="small"
            startIcon={<CenterFocusStrongIcon />}
            onClick={() => rfInstance?.fitView({ duration: 600, padding: 0.15 })}
          >
            Fit
          </Button>
        </>
      }
    >
      {data.issues.length > 0 && (
        <Chip
          color="warning"
          label={`${data.issues.length} reporting issue(s) detected — visible to HR for correction`}
          sx={{ mb: 1.5, borderRadius: 2 }}
        />
      )}
      <Card sx={{ height: 'calc(100vh - 230px)', minHeight: 520, p: 0, overflow: 'hidden' }}>
       <ReactFlowProvider>
        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          onInit={setRfInstance}
          fitView
          fitViewOptions={{ padding: 0.15 }}
          minZoom={0.15}
          maxZoom={1.8}
          proOptions={{ hideAttribution: true }}
          colorMode={theme.palette.mode}
        >
          <Background gap={26} />
          <Controls showInteractive={false} />
          <MiniMap pannable zoomable nodeColor={() => (theme.palette.mode === 'dark' ? '#1D3A6E' : '#BFDBFE')} />
        </ReactFlow>
       </ReactFlowProvider>
      </Card>
    </Page>
  );
}
