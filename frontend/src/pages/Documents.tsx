import { useQuery } from '@tanstack/react-query';
import { Button, Card, Stack, Typography } from '@mui/material';
import DescriptionIcon from '@mui/icons-material/Description';
import { api } from '../api/client';
import { Page, fmtDate, Loading, prettyStatus } from '../components/ui';

export default function DocumentsPage() {
  const { data: docs, isLoading } = useQuery({
    queryKey: ['my-documents'],
    queryFn: () => api.get('/documents/generated').then((r) => r.data),
  });

  if (isLoading) return <Loading />;

  const open = (key: string) =>
    api.get(`/uploads/url/${encodeURIComponent(key)}`).then((r) => window.open(r.data.url, '_blank'));

  return (
    <Page
      title="My Documents"
      subtitle="Letters and documents generated for you by HR (DOCX + PDF)"
    >
      <Stack spacing={2}>
        {(docs || []).map((d: any) => (
          <Card key={d.id} sx={{ p: 2.5 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1.5}>
              <Stack spacing={0.5}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <DescriptionIcon color="primary" fontSize="small" />
                  <Typography variant="subtitle1">{d.title}</Typography>
                </Stack>
                <Typography variant="caption" color="text.secondary">
                  {prettyStatus(d.type)} · v{d.version} · {fmtDate(d.createdAt)}
                </Typography>
              </Stack>
              <Stack direction="row" spacing={1}>
                {d.fileKey ? (
                  <Button size="small" variant="contained" onClick={() => open(d.fileKey).catch(() => undefined)}>
                    Open {d.fileMime === 'application/pdf' ? 'PDF' : 'DOCX'}
                  </Button>
                ) : (
                  <>
                    <Button size="small" onClick={() => open(d.docxKey).catch(() => undefined)}>DOCX</Button>
                    <Button size="small" variant="contained" onClick={() => open(d.pdfKey).catch(() => undefined)}>PDF</Button>
                  </>
                )}
              </Stack>
            </Stack>
          </Card>
        ))}
        {(docs || []).length === 0 && (
          <Typography variant="body2" color="text.secondary">
            No documents yet. Letters issued by HR (appointment letter, confirmations, etc.) will appear here.
          </Typography>
        )}
      </Stack>
    </Page>
  );
}
