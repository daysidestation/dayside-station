import React, { useContext, useRef, useState } from 'react';
import { Button, Group, Paper, Stack, Text, Textarea, Title } from '@mantine/core';
import { IconDeviceTv, IconPlaylistAdd, IconPlayerTrackNext, IconNotes, IconBookmark, IconBook } from '@tabler/icons-react';
import { AppChrome, AppThemeProvider } from '@/lib/ui';
import { MEDIA_PACK } from '../theme/mediaTheme.js';
import useDocumentTitle from '@/hooks/useDocumentTitle.js';
import { ClientIdentityProvider } from '../identity/ClientIdentityProvider.jsx';
import { FleetProvider } from '../fleet/FleetProvider.jsx';
import { PeekProvider } from '../peek/PeekProvider.jsx';
import { PeekContext } from '../peek/PeekContext.js';
import { ZoomLinkResult } from '../search/link/ZoomLinkResult.jsx';
import { formatLength } from '../search/link/linkCandidate.js';
import { describeShare, fetchShareTargets, playLinkOn } from '../search/link/shareLinkApi.js';
import { useSharePreview } from '../search/link/useLinkResult.js';
import { readShare, shareProposal } from './shareInput.js';
import './SharePage.scss';

const previewApi = { fetchLinkPreview: describeShare, fetchShareTargets };

function NoteActions({ proposal, onDraft }) {
  const article = proposal.kind === 'link';
  const draft = collection => onDraft({ collection, text: proposal.text });
  return (
    <Group gap="xs" className="share-page__notes">
      <Button variant="light" leftSection={<IconNotes size={18} />} onClick={() => draft('Inbox')}>New note</Button>
      <Button variant="subtle" leftSection={article ? <IconBookmark size={18} /> : <IconBook size={18} />}
        onClick={() => draft(article ? 'Read Later' : 'Journal')}>
        {article ? 'Read later' : 'Journal note'}
      </Button>
    </Group>
  );
}

function MediaActions({ proposal, onDraft }) {
  const { url } = proposal;
  const { card, answer, destinations, playable, loading, failed } = useSharePreview(url, previewApi);
  const peek = useContext(PeekContext);
  const sending = useRef(false);
  const [status, setStatus] = useState('');
  const [roomId, setRoomId] = useState(null);
  const room = destinations.find(d => d.target === roomId);
  const dispatch = async (action, destination) => {
    if (sending.current) return;
    sending.current = true;
    setStatus('Sending…');
    try {
      if (action === 'play') {
        const result = await playLinkOn(url, destination.target);
        if (!result?.ok) {
          setStatus('This link could not be played. Check the screen and try again.');
          return;
        }
      } else {
        const controller = peek.getController(destination.deviceId);
        await controller.queue[action]({ contentId: answer.contentId });
      }
      setStatus(action === 'play' ? `Sent to ${destination.name}` : `Queued on ${destination.name}`);
    } catch {
      setStatus(`Couldn’t confirm delivery. Check ${destination.name} before trying again.`);
    }
  };
  const subtitle = [new URL(url).hostname, card?.channel, formatLength(card?.durationSec),
    !answer?.playlist && answer?.startSeconds && 'Starts at ' + formatLength(answer.startSeconds)].filter(Boolean).join(' · ');
  return (
    <Stack>
      <Group wrap="nowrap">
        {card?.thumbnail && <img className="share-page__cover" src={card.thumbnail} referrerPolicy="no-referrer" alt="" />}
        <div style={{ minWidth: 0 }}>
          <Title order={2} size="h3">{card?.title || answer?.title || new URL(url).hostname}</Title>
          <Text c="dimmed" size="sm">{card?.title || answer?.title ? subtitle : new URL(url).pathname}</Text>
        </div>
      </Group>
      {status ? <Text role="status">{status}</Text> : loading ? <Text role="status">Checking link and screens…</Text> : <>
        {failed && <Text role="alert">Couldn’t check this link for playback.</Text>}
        {playable && !destinations.length && <Text role="status">No screens available.</Text>}
        {playable && destinations.length > 0 && <>
          <Text fw={600}>Choose a screen</Text>
          <Group gap="xs">
            {destinations.map(d => <Button key={d.target} variant={room === d ? 'filled' : 'light'}
              leftSection={<IconDeviceTv size={18} />} aria-pressed={room === d} onClick={() => setRoomId(d.target)}>{d.name}</Button>)}
          </Group>
          {room && <Stack gap="xs">
            <Button onClick={() => dispatch('play', room)}>Play now on {room.name}</Button>
            {answer.contentId && <>
              <Group grow gap="xs" className="share-page__queue">
                <Button variant="default" leftSection={<IconPlayerTrackNext size={16} />} onClick={() => dispatch('playNext', room)}>Play next</Button>
                <Button variant="default" leftSection={<IconPlaylistAdd size={16} />} onClick={() => dispatch('add', room)}>Add to queue</Button>
              </Group>
              {answer.playlist && <Text size="xs" c="dimmed">Play now opens the playlist. Queue actions add this video only.</Text>}
              {!answer.playlist && answer.startSeconds > 0 && <Text size="xs" c="dimmed">Queued videos start from the beginning.</Text>}
            </>}
          </Stack>}
        </>}
        <NoteActions proposal={proposal} onDraft={onDraft} />
      </>}
    </Stack>
  );
}

function ManualEntry({ onSubmit }) {
  const [text, setText] = useState('');
  return <Stack>
    <Textarea aria-label="Link or text" placeholder="Paste a link, Zoom invitation, or note" autoComplete="off"
      spellCheck={false} rows={5} value={text} onChange={e => setText(e.currentTarget.value)} />
    <Button disabled={!text.trim()} onClick={() => onSubmit(shareProposal({ text }))}>Continue</Button>
    <details>
      <summary>Share from your bookmarks bar</summary>
      <Text size="sm" mt="xs">Create a bookmark named Share to Dayside and paste this code into its URL field. Open it on a page to review the link here.</Text>
      <Textarea mt="xs" label="Bookmark URL" readOnly autosize onFocus={event => event.target.select()}
        value={`javascript:void(window.open('${location.origin}/share#url='+encodeURIComponent(location.href),'_blank','noopener,noreferrer'))`} />
    </details>
  </Stack>;
}

export function ShareContent({ proposal, onDraft }) {
  switch (proposal.kind) {
    case 'join': return <ZoomLinkResult url={proposal.url} />;
    case 'link': return <MediaActions proposal={proposal} onDraft={onDraft} />;
    case 'text': return <Stack>
      <Text lineClamp={6} style={{ whiteSpace: 'pre-line' }}>{proposal.text}</Text>
      <NoteActions proposal={proposal} onDraft={onDraft} />
    </Stack>;
    case 'unsupported': return <Text role="alert">Share one direct Zoom meeting or webinar link.</Text>;
    default: return <Text role="alert">This share is invalid or too long. Try a shorter link or note.</Text>;
  }
}

export default function SharePage({ takeEntry, Notes }) {
  useDocumentTitle('Share');
  const [proposal, setProposal] = useState(() => readShare(takeEntry()));
  const [draft, setDraft] = useState(null);
  if (draft) return <Notes capture={draft} />;
  const content = <ShareContent proposal={proposal} onDraft={setDraft} />;
  return <AppThemeProvider pack={MEDIA_PACK} forceColorScheme="dark"><AppChrome title="Share">
    <div className="share-page">
      <Paper p="md" radius="lg" withBorder>
        <Stack gap="lg">
          <Group justify="space-between">
            <Group gap="xs"><img src="/icon.svg" width="28" height="28" alt="" /><Text fw={700}>Dayside</Text></Group>
            {proposal.kind !== 'empty' && <Button variant="subtle" size="xs" onClick={() => setProposal({ kind: 'empty' })}>Clear</Button>}
          </Group>
          {proposal.kind === 'empty' ? <ManualEntry onSubmit={setProposal} />
            : ['link', 'join'].includes(proposal.kind)
              ? <ClientIdentityProvider><FleetProvider><PeekProvider>{content}</PeekProvider></FleetProvider></ClientIdentityProvider>
              : content}
        </Stack>
      </Paper>
    </div>
  </AppChrome></AppThemeProvider>;
}
