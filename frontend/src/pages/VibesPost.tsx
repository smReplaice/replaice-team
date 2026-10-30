import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  Typography,
} from '@mui/material';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { api, apiError } from '../api/client';
import { Page, Loading, fmtDate, useFeedback } from '../components/ui';
import { useAuth } from '../store/auth';

const EMOJI_REACTIONS = ['👏', '❤️', '🎉', '🔥', '🙌'];

/** Focused single-post view — reached from notification deep links; works for any post age. */
export default function VibesPostPage() {
  const { postId } = useParams();
  const nav = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [commentText, setCommentText] = useState('');

  const { data: c, isLoading, error } = useQuery({
    queryKey: ['vibes-post', postId],
    queryFn: () => api.get(`/team-vibes/posts/${postId}`).then((r) => r.data),
    retry: false,
  });

  const react = useMutation({
    mutationFn: (emoji: string) => api.post(`/team-vibes/cards/${postId}/react`, { emoji }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['vibes-post'] }),
    onError: (e) => feedback.show(apiError(e), true),
  });
  const comment = useMutation({
    mutationFn: () => api.post(`/team-vibes/cards/${postId}/comments`, { body: commentText }),
    onSuccess: () => {
      setCommentText('');
      feedback.show('Comment posted');
      queryClient.invalidateQueries({ queryKey: ['vibes-post'] });
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  if (isLoading) return <Loading label="Opening the post…" />;
  if (error || !c) {
    return (
      <Page title="Post not available">
        <Alert severity="warning" sx={{ borderRadius: 3 }}>
          This post doesn't exist, was moderated, or isn't visible to you.
        </Alert>
        <Button startIcon={<ArrowBackIcon />} sx={{ mt: 2 }} onClick={() => nav('/team-vibes')}>
          Back to Team Vibes
        </Button>
      </Page>
    );
  }

  return (
    <Page
      title=""
      actions={
        <Button startIcon={<ArrowBackIcon />} onClick={() => nav('/team-vibes')}>
          Back to feed
        </Button>
      }
    >
      {feedback.node}
      <Box sx={{ maxWidth: 640, mx: 'auto' }}>
        <Card>
          <Box sx={{ height: 6, background: c.themeMeta?.gradient || 'linear-gradient(135deg,#2563EB,#60A5FA)' }} />
          <CardContent sx={{ p: 3 }}>
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
              <Avatar sx={{ bgcolor: c.sender.id === 'SYSTEM' ? 'secondary.main' : 'primary.main', width: 44, height: 44 }}>
                {c.sender.fullName?.[0]}
              </Avatar>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body1" fontWeight={700}>
                  <Box component="span" sx={{ cursor: 'pointer' }} onClick={() => c.sender.id !== 'SYSTEM' && nav(`/team-vibes/people/${c.sender.id}`)}>
                    {c.sender.fullName}
                  </Box>
                  {c.sender.id !== 'SYSTEM' && (
                    <>
                      {' → '}
                      <Box component="span" sx={{ cursor: 'pointer', color: 'primary.main' }} onClick={() => nav(`/team-vibes/people/${c.recipient.id}`)}>
                        {c.recipient.fullName}
                      </Box>
                    </>
                  )}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {fmtDate(c.publishedAt || c.createdAt)} · {c.sender.designation}
                </Typography>
              </Box>
              <Chip label={`${c.themeMeta?.emoji || ''} ${c.themeMeta?.label || c.theme}`} sx={{ borderRadius: 2, background: c.themeMeta?.gradient, color: '#fff' }} />
            </Stack>
            <Typography variant="h6" sx={{ lineHeight: 1.6 }}>{c.message}</Typography>
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 2 }}>
              {EMOJI_REACTIONS.map((e) => {
                const count = (c.reactions || []).filter((r: any) => r.emoji === e).length;
                const mine = (c.reactions || []).some((r: any) => r.emoji === e && r.userId === user?.id);
                return (
                  <Chip
                    key={e}
                    label={`${e}${count ? ` ${count}` : ''}`}
                    onClick={() => react.mutate(e)}
                    sx={{ mr: 0.5, mb: 0.5, borderRadius: 2, transition: 'transform .15s', '&:hover': { transform: 'scale(1.1)' }, ...(mine ? { outline: '2px solid', outlineColor: 'primary.main' } : {}) }}
                  />
                );
              })}
            </Stack>
          </CardContent>
        </Card>

        <Card sx={{ mt: 2, p: 2.5 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
            <ChatBubbleOutlineIcon fontSize="small" color="action" />
            <Typography variant="subtitle2">Comments ({(c.comments || []).filter((cm: any) => cm.status !== 'HIDDEN').length})</Typography>
          </Stack>
          <Stack spacing={1.5} sx={{ mb: 2 }}>
            {(c.comments || []).filter((cm: any) => cm.status !== 'HIDDEN').map((cm: any, i: number) => (
              <Stack key={i} direction="row" spacing={1.25} alignItems="flex-start">
                <Avatar sx={{ width: 28, height: 28, fontSize: 12, bgcolor: 'secondary.main' }}>{cm.authorName?.[0]}</Avatar>
                <Box sx={{ bgcolor: 'action.hover', borderRadius: 2, px: 1.5, py: 1, flex: 1 }}>
                  <Typography variant="caption" fontWeight={800}>{cm.authorName}</Typography>
                  <Typography variant="body2">{cm.body}</Typography>
                </Box>
              </Stack>
            ))}
            {(c.comments || []).length === 0 && (
              <Typography variant="body2" color="text.secondary">Be the first to say something nice 💙</Typography>
            )}
          </Stack>
          <Stack direction="row" spacing={1}>
            <TextFieldish value={commentText} onChange={setCommentText} />
            <Button
              variant="contained"
              disabled={comment.isPending || commentText.trim().length < 1}
              onClick={() => comment.mutate()}
            >
              Post
            </Button>
          </Stack>
        </Card>
      </Box>
    </Page>
  );
}

function TextFieldish({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Box
      component="input"
      value={value}
      onChange={(e: any) => onChange(e.target.value)}
      placeholder="Write a comment…"
      style={{
        flex: 1,
        padding: '10px 14px',
        borderRadius: 10,
        border: '1px solid rgba(148,163,184,0.4)',
        background: 'transparent',
        color: 'inherit',
        fontSize: 14,
        fontFamily: 'inherit',
        outline: 'none',
      }}
    />
  );
}
