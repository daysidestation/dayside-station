import React, { useContext, useEffect, useRef, useState } from 'react';
import { Button, Group, SegmentedControl, Stack, Text, Textarea, Title } from '@mantine/core';
import { PlainButton } from "../shared/PlainButton.jsx";
import { IconDeviceTv, IconPlaylistAdd, IconPlayerTrackNext, IconNotes, IconBookmark, IconBook } from '@tabler/icons-react';
import { AppChrome, AppThemeProvider, SectionCard } from '@/lib/ui';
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
import { clearHistory, forgetShare, readHistory, recordShare } from './shareHistory.js';
import { syncShareLocation } from './shareLocation.js';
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

const ACTIONS = [
  { value: 'play', label: 'Play now' },
  { value: 'playNext', label: 'Play next' },
  { value: 'add', label: 'Add to queue' },
];
const DONE = { play: 'Sent to', playNext: 'Queued next on', add: 'Queued on' };

function MediaActions({ proposal, onDraft, onSent }) {
  const { url } = proposal;
  const { card, answer, destinations, playable, loading, failed } = useSharePreview(url, previewApi);
  const peek = useContext(PeekContext);
  const sending = useRef(false);
  const [status, setStatus] = useState('');
  const [action, setAction] = useState('play');
  // A screen tap is the whole gesture: it sends with the action chosen above.
  const dispatch = async destination => {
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
      onSent?.({ url, title: card?.title || answer?.title || '', thumbnail: card?.thumbnail || '', screen: destination.name, action });
      setStatus(`${DONE[action]} ${destination.name}`);
    } catch {
      setStatus(`Couldn’t confirm delivery. Check ${destination.name} before trying again.`);
    } finally {
      sending.current = false;
    }
  };
  const canQueue = Boolean(answer?.contentId);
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
      {loading && !status ? <Text role="status">Checking link and screens…</Text> : <>
        {failed && <Text role="alert">Couldn’t check this link for playback.</Text>}
        {playable && !destinations.length && <Text role="status">No screens available.</Text>}
        {playable && destinations.length > 0 && <>
          {canQueue && <SegmentedControl fullWidth aria-label="What to do" value={action} onChange={setAction} data={ACTIONS} />}
          <Text fw={600}>{status ? 'Send to another screen' : 'Tap a screen to send'}</Text>
          <Group gap="xs" className="share-page__screens">
            {destinations.map(d => <Button key={d.target} variant="light" size="md"
              leftSection={<IconDeviceTv size={18} />} onClick={() => dispatch(d)}>{d.name}</Button>)}
          </Group>
          {status && <Text role="status">{status}</Text>}
          {answer.playlist && action === 'play' && <Text size="xs" c="dimmed">Play now opens the playlist. Queue actions add this video only.</Text>}
          {!answer.playlist && answer.startSeconds > 0 && action !== 'play' && <Text size="xs" c="dimmed">Queued videos start from the beginning.</Text>}
        </>}
        {!playable && status && <Text role="status">{status}</Text>}
        <NoteActions proposal={proposal} onDraft={onDraft} />
      </>}
    </Stack>
  );
}

const ago = at => {
  const m = Math.max(0, Math.round((Date.now() - at) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};

function RecentShares({ items, onOpen, onForget, onClear }) {
  if (!items.length) return null;
  return <Stack gap="xs" className="share-page__recent">
    <Group justify="space-between">
      <Text fw={600}>Recently shared</Text>
      <Button variant="subtle" size="compact-xs" onClick={onClear}>Clear history</Button>
    </Group>
    {items.map(e => <Group key={e.url} wrap="nowrap" gap="xs" className="share-page__recent-row">
      <PlainButton className="share-page__recent-open" onClick={() => onOpen(e)} aria-label={`Share again: ${e.title || e.url}`}>
        {e.thumbnail ? <img className="share-page__recent-cover" src={e.thumbnail} referrerPolicy="no-referrer" alt="" /> : <span className="share-page__recent-cover" />}
        <span style={{ minWidth: 0 }}>
          <Text size="sm" fw={500} lineClamp={1}>{e.title || new URL(e.url).hostname}</Text>
          <Text size="xs" c="dimmed" lineClamp={1}>{[e.screen && `${e.screen}`, ago(e.at)].filter(Boolean).join(' · ')}</Text>
        </span>
      </PlainButton>
      <Button variant="subtle" size="compact-xs" color="gray" onClick={() => onForget(e.url)} aria-label={`Remove ${e.title || e.url} from history`}>✕</Button>
    </Group>)}
  </Stack>;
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

export function ShareContent({ proposal, onDraft, onSent }) {
  switch (proposal.kind) {
    case 'join': return <ZoomLinkResult url={proposal.url} />;
    case 'link': return <MediaActions proposal={proposal} onDraft={onDraft} onSent={onSent} />;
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
  const [recent, setRecent] = useState(readHistory);
  // The entry module strips the payload from the address for telemetry; put a
  // plain link back once mounted so reload and back return to this share.
  useEffect(() => { syncShareLocation(proposal, 'replace'); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onPop = () => setProposal(readShare(location.href));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const go = next => { setProposal(next); syncShareLocation(next, 'push'); };
  if (draft) return <Notes capture={draft} />;
  const open = entry => go(shareProposal({ url: entry.url }));
  const content = <ShareContent proposal={proposal} onDraft={setDraft} onSent={entry => setRecent(recordShare(entry))} />;
  return <AppThemeProvider pack={MEDIA_PACK} forceColorScheme="dark"><AppChrome title="Share">
    <div className="share-page">
      <SectionCard>
        <Stack gap="lg">
          <Group justify="space-between">
            <Group gap="xs"><img src="/icon.svg" width="28" height="28" alt="" /><Text fw={700}>Dayside</Text></Group>
            {proposal.kind !== 'empty' && <Button variant="subtle" size="xs" onClick={() => go({ kind: 'empty' })}>Clear</Button>}
          </Group>
          {proposal.kind === 'empty' ? <ManualEntry onSubmit={go} />
            : ['link', 'join'].includes(proposal.kind)
              ? <ClientIdentityProvider><FleetProvider><PeekProvider>{content}</PeekProvider></FleetProvider></ClientIdentityProvider>
              : content}
          <RecentShares items={recent.filter(e => proposal.kind !== 'link' || e.url !== proposal.url)} onOpen={open}
            onForget={url => setRecent(forgetShare(url))} onClear={() => setRecent(clearHistory())} />
        </Stack>
      </SectionCard>
    </div>
  </AppChrome></AppThemeProvider>;
}
