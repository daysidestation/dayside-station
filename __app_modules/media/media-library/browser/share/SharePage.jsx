import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { ActionIcon, Button, Group, Stack, Text, Textarea, Title } from '@mantine/core';
import { IconLink, IconPlus, IconScreenShare, IconX } from '@tabler/icons-react';
import { PlainButton } from "../shared/PlainButton.jsx";
import { AppThemeProvider } from '@/lib/ui';
import { getToken } from '@/lib/auth.js';
import { confirmedStorageOwner, onResourceSessionChange, resourceSession } from '@/lib/resourceSession.js';
import { stationOrigin } from '@/lib/stationAddress.js';
import { MEDIA_PACK } from '../theme/mediaTheme.js';
import useDocumentTitle from '@/hooks/useDocumentTitle.js';
import { ClientIdentityProvider } from '../identity/ClientIdentityProvider.jsx';
import { FleetProvider } from '../fleet/FleetProvider.jsx';
import { PeekProvider } from '../peek/PeekProvider.jsx';
import { bookmarklet } from '../../../../household/share/chromium/share/bookmarklet.js';
import { inDispatch } from '../search/link/sharedPage.js';
import { mayPlay } from '../search/link/screenSender.js';
import { forgetLinks } from '../search/link/linkMemory.js';
import { stationPicture } from '../shell/useScreenPages.js';
import { ShareTabs } from './ShareTabs.jsx';
import { readShare, shareProposal } from './shareInput.js';
import { clearHistory, forgetShare, readHistory, recordShare, restoreHistory } from './shareHistory.js';
import { syncShareLocation } from './shareLocation.js';
import './SharePage.scss';

const ago = at => {
  const m = Math.max(0, Math.round((Date.now() - at) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};

/** A small button with no words on it: `label` names it, on hover too. */
const IconButton = ({ label, icon: Icon, ...rest }) => <ActionIcon variant="subtle" color="gray" size={44} aria-label={label} title={label} {...rest}><Icon size={20} stroke={1.75} /></ActionIcon>;

function RecentShares({ items, onOpen, onForget, onClear, onUndo }) {
  if (!items.length && !onUndo) return null;
  return <Stack gap={0} component="section" aria-label="Recently shared">
    <Group justify="space-between">
      <Text size="sm" c="dimmed">Recently shared</Text>
      <Group gap={0}>
        {onUndo && <Button variant="subtle" size="compact-sm" className={items.length ? undefined : 'share-page__edge'} onClick={onUndo}>Undo</Button>}
        {items.length > 0 && <Button variant="subtle" size="compact-sm" className="share-page__edge" onClick={onClear}>Clear all</Button>}
      </Group>
    </Group>
    {items.map(e => <Group key={e.url} wrap="nowrap" gap="xs" className="share-page__recent-row">
      <PlainButton className="share-page__recent-open" onClick={() => onOpen(e)} aria-label={`Share again: ${e.title || e.url}`}>
        {e.thumbnail ? <img className="share-page__recent-cover" src={stationPicture(e.thumbnail)} referrerPolicy="no-referrer" alt="" />
          : <span className="share-page__recent-cover"><IconLink size={18} stroke={1.75} aria-hidden /></span>}
        <span style={{ minWidth: 0 }}>
          <Text size="sm" c="dark.0" lineClamp={1}>{e.title || new URL(e.url).hostname}</Text>
          <Text size="xs" c="dimmed" lineClamp={1}>{[e.screen, ago(e.at)].filter(Boolean).join(' · ')}</Text>
        </span>
      </PlainButton>
      <IconButton label={`Remove ${e.title || e.url} from history`} icon={IconX} className="share-page__edge" onClick={() => onForget(e.url)} />
    </Group>)}
  </Stack>;
}

/** Where a share starts by hand, and where one that could not be read is put right. */
function ManualEntry({ problem, onSubmit }) {
  const [text, setText] = useState('');
  const submit = words => { if (words.trim()) onSubmit(shareProposal({ text: words })); };
  return <Stack gap="sm">
    {problem && <Text size="sm" role="alert" id="share-problem">{problem}</Text>}
    <Textarea aria-label="Link or text" aria-describedby={problem ? 'share-problem' : undefined} placeholder="Paste a link or write a note" autoComplete="off" autoFocus data-autofocus
      spellCheck={false} rows={4} value={text}
      onChange={e => setText(e.currentTarget.value)}
      onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(text); } }}
      // What is pasted into the empty field is the whole share, and nothing is sent by looking at it.
      onPaste={e => { const words = e.clipboardData?.getData('text') ?? ''; if (!text && words.trim()) { e.preventDefault(); submit(words); } }} />
    {text.trim() && <Button style={{ alignSelf: 'flex-end' }} onClick={() => submit(text)}>Continue</Button>}
    {!inDispatch() && <details>
      <summary>Share from your bookmarks bar</summary>
      <Text size="sm" mt="xs">Create a bookmark named Share to Dayside and paste this code into its URL field. Open it on a page to review the link here.</Text>
      <Textarea mt="xs" label="Bookmark URL" readOnly autosize onFocus={event => event.target.select()}
        value={bookmarklet(location.origin)} />
    </details>}
  </Stack>;
}

/** Its own window: it must stay open while it shares, and Dispatch's popout closes at the first press elsewhere. It fits itself to what is in it. */
const openScreenShare = () => window.open(stationOrigin() + '/share/screen', 'dayside-screen-share', 'popup,width=460,height=300');
const canShareScreen = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia;

const PROBLEM = 'This could not be read as a link or a note. Paste it here.';

function ShareContent({ proposal, destinations, onSent, onPick }) {
  const tabs = <ShareTabs key={proposal.url ?? proposal.text} proposal={proposal} destinations={destinations} onSent={onSent} onPick={onPick} />;
  return proposal.kind === 'link' && mayPlay(proposal.url, proposal.sent, proposal.title)
    ? <ClientIdentityProvider><FleetProvider><PeekProvider>{tabs}</PeekProvider></FleetProvider></ClientIdentityProvider> : tabs;
}

function shareOwner() {
  try { return confirmedStorageOwner() || getToken() ? resourceSession() : null; }
  catch { return resourceSession(); } // Blocked storage cannot establish a signed-out visit.
}

/** `mark`: the logo's address. `tools`: more buttons in the header. `over`: what stands in place of the share, which keeps its words meanwhile. */
export default function SharePage({ takeEntry, destinations, mark = '/icon.svg', tools = null, over = null }) {
  useDocumentTitle('Dayside Dispatch');
  // A share belongs to the session that received it, including while
  // another tab is selected. A signed-out visitor can still sign in once.
  const session = useSyncExternalStore(onResourceSessionChange, resourceSession);
  const [entry, setEntry] = useState(() => ({ proposal: readShare(takeEntry()), owner: shareOwner() }));
  const { proposal, owner } = entry;
  if (owner === null && shareOwner() !== null) setEntry({ proposal, owner: session });
  const retired = Boolean(proposal.text) && owner !== null && owner !== session;
  useEffect(() => {
    if (retired) syncShareLocation(null, 'replace');
  }, [retired]);
  const setProposal = next => setEntry({ proposal: next, owner: shareOwner() });
  const [recent, setRecent] = useState(readHistory);
  const [before, setBefore] = useState(null);
  const remove = change => { setBefore(recent); setRecent(change()); };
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
  const readable = Boolean(proposal.text);
  const pick = ({ url, title, cover }) => go(shareProposal({ url, title, name: title, cover: cover ?? '' }));
  return <AppThemeProvider pack={MEDIA_PACK} forceColorScheme="dark"><main className="share-page">
    <div className="share-page__fit">
        <Stack gap="xs">
          <Group justify="space-between" className="share-page__head">
            <Group gap="xs"><img src={mark} width="28" height="28" alt="" /><Title order={1} size="h2">Dayside Dispatch</Title></Group>
            <Group gap={0} wrap="nowrap" className="share-page__edge">
              {tools}
              {canShareScreen && <IconButton label="Share your screen" icon={IconScreenShare} onClick={openScreenShare} />}
              {readable && <IconButton label="Share something else" icon={IconPlus} onClick={() => go({ kind: 'empty' })} />}
            </Group>
          </Group>
          {over}
          <Stack gap="md" display={over ? 'none' : undefined}>
          {retired ? <Text role="alert">Sign-in changed. Share again to save a new note.</Text>
            : readable ? <ShareContent proposal={proposal} destinations={destinations} onPick={pick} onSent={entry => { setBefore(null); setRecent(recordShare(entry)); }} />
            : <ManualEntry problem={proposal.kind === 'empty' ? null : proposal.problem ?? PROBLEM} onSubmit={go} />}
          {!readable && <RecentShares items={recent} onOpen={open}
            onForget={url => { forgetLinks(url); remove(() => forgetShare(url)); }} onClear={() => { forgetLinks(); remove(clearHistory); }}
            onUndo={before && (() => { setRecent(restoreHistory(before)); setBefore(null); })} />}
          </Stack>
        </Stack>
    </div>
  </main></AppThemeProvider>;
}
