import React, { useEffect, useRef, useState } from 'react';
import { Button, Group, Stack, Text, Textarea, Title } from '@mantine/core';
import { PlainButton } from "../shared/PlainButton.jsx";
import { AppThemeProvider } from '@/lib/ui';
import { MEDIA_PACK } from '../theme/mediaTheme.js';
import useDocumentTitle from '@/hooks/useDocumentTitle.js';
import { ClientIdentityProvider } from '../identity/ClientIdentityProvider.jsx';
import { FleetProvider } from '../fleet/FleetProvider.jsx';
import { PeekProvider } from '../peek/PeekProvider.jsx';
import { bookmarklet } from '../../../../household/share/chromium/share/bookmarklet.js';
import { ShareTabs } from './ShareTabs.jsx';
import { readShare, shareProposal } from './shareInput.js';
import { clearHistory, forgetShare, readHistory, recordShare } from './shareHistory.js';
import { syncShareLocation } from './shareLocation.js';
import './SharePage.scss';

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
        value={bookmarklet(location.origin)} />
    </details>
  </Stack>;
}

/** Its own window: it must stay open while it shares, and Dispatch's popout closes at the first press elsewhere. */
const openScreenShare = () => window.open('/share/screen', 'dayside-screen-share', 'popup,width=460,height=620');
const canShareScreen = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia;

const PROBLEM = 'This share is invalid or too long. Try a shorter link or note.';

function ShareContent({ proposal, destinations, onSent, onPick }) {
  if (!proposal.text) return <Text role="alert">{proposal.problem ?? PROBLEM}</Text>;
  const tabs = <ShareTabs key={proposal.url ?? proposal.text} proposal={proposal} destinations={destinations} onSent={onSent} onPick={onPick} />;
  return proposal.kind === 'link'
    ? <ClientIdentityProvider><FleetProvider><PeekProvider>{tabs}</PeekProvider></FleetProvider></ClientIdentityProvider> : tabs;
}

/** Inside Dispatch's popout, tells it how tall this page is, so that the popout is no taller. */
function useFittedFrame() {
  const ref = useRef(null);
  useEffect(() => {
    if (window.parent === window || typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(() => window.parent.postMessage({ dayside: 'size', height: Math.ceil(ref.current.getBoundingClientRect().height) }, '*'));
    watch.observe(ref.current, { box: 'border-box' });
    return () => watch.disconnect();
  }, []);
  return ref;
}

export default function SharePage({ takeEntry, destinations }) {
  useDocumentTitle('Dayside Dispatch');
  const page = useFittedFrame();
  const [proposal, setProposal] = useState(() => readShare(takeEntry()));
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
  const open = ({ url, sent }) => go({ ...shareProposal({ url }), ...(sent && { sent }) });
  const pick = ({ url, title, cover }) => go(shareProposal({ url, title, name: title, cover: cover ?? '' }));
  return <AppThemeProvider pack={MEDIA_PACK} forceColorScheme="dark"><main className="share-page">
    <div className="share-page__fit" ref={page}>
        <Stack gap="md">
          <Group justify="space-between" className="share-page__head">
            <Group gap="xs"><img src="/icon.svg" width="28" height="28" alt="" /><Title order={1} size="h3">Dayside Dispatch</Title></Group>
            {proposal.kind !== 'empty' && <Button variant="subtle" size="xs" onClick={() => go({ kind: 'empty' })}>Clear</Button>}
          </Group>
          {proposal.kind === 'empty' ? <ManualEntry onSubmit={go} />
            : <ShareContent proposal={proposal} destinations={destinations} onPick={pick} onSent={entry => setRecent(recordShare(entry))} />}
          {canShareScreen && <Button variant="subtle" className="share-page__screen" onClick={openScreenShare}>Share your screen instead</Button>}
          <RecentShares items={recent.filter(e => proposal.kind !== 'link' || e.url !== proposal.url)} onOpen={open}
            onForget={url => setRecent(forgetShare(url))} onClear={() => setRecent(clearHistory())} />
        </Stack>
    </div>
  </main></AppThemeProvider>;
}
