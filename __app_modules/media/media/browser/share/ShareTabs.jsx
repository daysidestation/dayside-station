import React, { useContext, useEffect, useRef, useState } from 'react';
import { Button, Group, Stack, Tabs, Text, Textarea } from '@mantine/core';
import { getToken } from '@/lib/auth.js';
import getLogger from '@/lib/logging/Logger.js';
import LoginScreen from '@/modules/Auth/LoginScreen.jsx';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { useScreenSender } from '../search/link/screenSender.js';
import { SendToScreen } from '../search/link/SendToScreen.jsx';
import { sortShare } from './shareSortApi.js';

const SCREEN = 'screen';
const DEFAULT = 'note';

let _logger;
const logger = () => (_logger ??= getLogger().child({ component: 'share' }));

/** Asks once where words belong. `done` with no answer means the default. */
function useSorted(text) {
  const [sorted, setSorted] = useState({ done: text === null });
  useEffect(() => {
    if (text === null) return undefined;
    const ctrl = new AbortController();
    sortShare(text, { signal: ctrl.signal }).then(answer => {
      if (!ctrl.signal.aborted) setSorted({ done: true, answer });
    });
    return () => ctrl.abort();
  }, [text]);
  return sorted;
}

/** One line when this site's own mapping did not give what plays, with the way to it when Dispatch is showing this page. */
function MappingNote({ sent, url, sender: { state, offer } }) {
  const failed = (state === 'none' || (state === 'ready' && Boolean(sent.missed?.includes('play') || offer.missed)));
  const host = new URL(url).hostname;
  // A site that changed can be noticed here: which rules found nothing, never the address.
  const rules = [...new Set([...(failed ? ['play'] : []), ...(sent?.missed ?? [])])].join();
  useEffect(() => { if (rules) logger().info('share.mapping.missed', { site: host, rules }); }, [host, rules]);
  if (!failed) return null;
  return <Group justify="space-between" wrap="nowrap" mb="sm">
    <Text size="sm" role="status">{state === 'none' ? `Your mapping for ${host} found nothing to play.`
      : `Your mapping for ${host} did not work, so this is the next thing it could find.`}</Text>
    {window.parent !== window && <Button variant="subtle" size="compact-sm" style={{ flexShrink: 0 }}
      onClick={() => window.parent.postMessage({ dayside: 'settings', about: url }, '*')}>Fix mapping</Button>}
  </Group>;
}

/**
 * Where one share goes. The station picks the tab that opens; the person can
 * take another, and nothing is sent or saved until they tap a screen or Save.
 * `destinations` are the apps that keep words: { label, title, placeholder, saved, save(text, id) }.
 */
export function ShareTabs({ proposal, destinations, onSent, onPick }) {
  const link = proposal.kind === 'link' ? proposal.url : null;
  const sender = useScreenSender(link, proposal.sent, proposal.title);
  const sorted = useSorted(link ? null : proposal.text);
  const [picked, setPicked] = useState(null);
  const [text, setText] = useState(proposal.text);
  const [state, setState] = useState('editing');
  const [savedTo, setSavedTo] = useState(null);
  const [problem, setProblem] = useState('');
  const [askSignIn, setAskSignIn] = useState(false);
  // A scoped session is a cookie this page cannot see; the save's 401 asks for it.
  const scoped = useContext(PublicAuthContext)?.data?.sessionMode === 'scoped';
  const attempt = useRef({});

  const screens = link && sender.state !== 'none';
  const guess = Object.hasOwn(destinations, sorted.answer ?? '') ? sorted.answer : DEFAULT;
  const tab = picked ?? (screens ? SCREEN : guess);
  const destination = destinations[tab];
  const deciding = !picked && !sorted.done;

  function pick(next) {
    logger().info('share.tab-picked', { from: tab, to: next });
    setPicked(next);
    setProblem('');
  }

  async function save() {
    const value = text.trim();
    if (!value || state === 'saving' || deciding) return;
    if (!scoped && !getToken()) return setAskSignIn(true);
    // A repeat of the same text is the same entry, so trying again cannot save it twice.
    if (attempt.current.value !== value || attempt.current.to !== tab)
      attempt.current = { value, to: tab, id: crypto.randomUUID() };
    // The tab stays where it was saved, whatever answer is still on its way.
    setPicked(tab);
    setState('saving');
    setProblem('');
    try {
      const refusal = await destination.save(value, attempt.current.id);
      logger().info(refusal ? 'share.save-refused' : 'share.saved', { to: tab, guess, length: value.length });
      setProblem(refusal ?? '');
      if (!refusal) setSavedTo(tab);
    } catch (error) {
      logger().warn('share.save-failed', { to: tab, status: error.status ?? null });
      if (error.status === 401) setAskSignIn(true);
      else setProblem(destination.unconfirmed ?? 'Not confirmed as saved. Try again; it will not be added twice.');
    }
    setState('editing');
  }

  if (askSignIn) return <LoginScreen onLogin={() => setAskSignIn(false)} />;
  return <>{link && !proposal.sent && sender.state === 'none' && <Text size="sm" mb="sm" role="status">Nothing at this link plays on a screen. You can keep it here instead.</Text>}
    {link && proposal.sent && <MappingNote sent={proposal.sent} url={link} sender={sender} />}<Tabs value={tab} onChange={pick} keepMounted={false}>
    <Tabs.List mb="md">
      {screens && <Tabs.Tab value={SCREEN} disabled={state === 'saving'}>Screen</Tabs.Tab>}
      {Object.entries(destinations).map(([id, { label }]) =>
        <Tabs.Tab key={id} value={id} disabled={state === 'saving'}>{label}</Tabs.Tab>)}
    </Tabs.List>
    <Tabs.Panel value={tab}>
      {!destination ? <SendToScreen url={link} sender={sender} title={proposal.title} sent={proposal.sent} onSent={onSent} onPick={onPick} />
        : savedTo === tab ? <Stack gap="xs">
          <Text role="status" fw={600}>{destination.saved}</Text>
          <Text lineClamp={6} style={{ whiteSpace: 'pre-line' }}>{text}</Text>
        </Stack> : <Stack>
          <Textarea aria-label={destination.title} placeholder={destination.placeholder} autosize minRows={4} data-autofocus autoFocus
            value={text} readOnly={state === 'saving'} onChange={event => setText(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              save();
            }} />
          {problem && <Text role="alert">{problem}</Text>}
          <Group justify="space-between">
            <Text size="sm" c="dimmed" role={deciding ? 'status' : undefined}>
              {deciding ? 'Choosing where this goes…' : 'Enter to save, Shift+Enter for a new line'}</Text>
            <Button autoContrast loading={state === 'saving'} disabled={!text.trim() || deciding} onClick={save}>Save</Button>
          </Group>
        </Stack>}
    </Tabs.Panel>
  </Tabs></>;
}
