import React, { useContext, useEffect, useRef, useState } from 'react';
import { ActionIcon, Button, Group, Stack, Tabs, Text, Textarea } from '@mantine/core';
import { IconDeviceTv, IconExternalLink, IconLink } from '@tabler/icons-react';
import { resourceSession } from '@/lib/resourceSession.js';
import { getToken } from '@/lib/auth.js';
import { inPhoneApp } from '@/lib/daysideKiosk.js';
import { phoneNotSignedIn, phoneRefusedWords } from '@/lib/phoneSignIn.js';
import getLogger from '@/lib/logging/Logger.js';
import LoginScreen from '@/modules/Auth/LoginScreen.jsx';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { useScreenSender } from '../search/link/screenSender.js';
import { SendToScreen } from '../search/link/SendToScreen.jsx';
import { carriedAlong, inDispatch, pageHtml, pageSettings } from '../search/link/sharedPage.js';
import { stationOrigin } from '@/lib/stationAddress.js';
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

/** One line when this site's own mapping did not give what plays, with the way to it in Dispatch. */
function MappingNote({ sent, url, sender: { state, offer } }) {
  const failed = (state === 'none' || (state === 'ready' && Boolean(sent.missed?.includes('play') || offer.missed)));
  const host = new URL(url).hostname;
  // A site that changed can be noticed here: which rules found nothing, never the address.
  const rules = [...new Set([...(failed ? ['play'] : []), ...(sent?.missed ?? [])])].join();
  useEffect(() => { if (rules) logger().info('share.mapping.missed', { site: host, rules }); }, [host, rules]);
  if (!failed) return null;
  return <Group justify="space-between" wrap="nowrap" mt="md">
    <Text size="sm" role="status">{state === 'none' ? `Your mapping for ${host} found nothing to play.`
      : `Your mapping for ${host} did not work, so this is the next thing it could find.`}</Text>
    {inDispatch() && <Button variant="subtle" size="compact-sm" style={{ flexShrink: 0 }}
      onClick={() => pageSettings(url)}>Fix mapping</Button>}
  </Group>;
}

/**
 * Where one share goes. The station picks the tab that opens; the person can
 * take another, and nothing is sent or saved until they tap a screen or Save.
 * `destinations` are the apps that keep words: { label, icon, title, placeholder, saved, app?: { label, path, saved?: { label, path(id) } }, save(entry, id) }, where an entry
 * is `{ text, source, at }` and the answer is null once it is kept, `{ waiting }` when it will be sent later, or a refusal in words;
 * and `takesLinks: false` for one that a page's address means nothing to: it opens empty then. One with a `Page`
 * keeps the page itself, not its address: it draws what it found there and calls `onSave(entry, name)`. One with a
 * `Picture` does the same for a picture taken from a page, which only those are offered, and one with a `Text`, `{ Clip, takes(text) }`, for copied words it `takes`.
 * In the phone app nobody is asked to sign in (lib/phoneSignIn.js): a refused save stays as it is, to be sent again.
 * In Dispatch an entry is kept on the computer first, so nobody has to be signed in to save one.
 */
export function ShareTabs({ proposal, destinations: all, onSent, onPick }) {
  const pictured = proposal.kind === 'picture';
  const destinations = pictured ? Object.fromEntries(Object.entries(all).filter(([, { Picture }]) => Picture)) : all;
  const link = proposal.kind === 'link' ? proposal.url : null;
  const sender = useScreenSender(link, proposal.sent, proposal.title);
  // Words taken from a page are a note with that page as its source; nothing has to be guessed.
  const sorted = useSorted(link || proposal.source || proposal.to ? null : proposal.text);
  const [picked, setPicked] = useState(proposal.to ?? null);
  const [shared, setShared] = useState(proposal.text);
  // What was typed where the link itself is not wanted, by tab.
  const [typed, setTyped] = useState({});
  const [state, setState] = useState('editing');
  const [savedTo, setSavedTo] = useState(null);
  const [problem, setProblem] = useState('');
  const [askSignIn, setAskSignIn] = useState(false);
  // A scoped session is a cookie this page cannot see; the save's 401 asks for it.
  const scoped = useContext(PublicAuthContext)?.data?.sessionMode === 'scoped';
  const attempt = useRef({});

  // Nothing here plays on a screen: a note takes it, and there is no Screen tab.
  const unplayable = Boolean(link) && sender.state === 'none';
  // It was looked up in vain. A link that is on no list is simply a note, with nothing to say about screens.
  const inVain = unplayable && sender.asked !== false;
  const guess = Object.hasOwn(destinations, sorted.answer ?? '') ? sorted.answer : DEFAULT;
  const chosen = unplayable && picked === SCREEN ? null : picked;
  const tab = chosen ?? (link && !unplayable ? SCREEN : guess);
  const destination = destinations[tab];
  const deciding = !chosen && !sorted.done;
  // A page is kept whole, whether or not something on it plays.
  const clips = Boolean(link && destination?.Page);
  // Words that came along, as they came: what the person writes here stays a plain field.
  const Words = !link && !proposal.now && proposal.text && destination?.Text?.takes(proposal.text) ? destination.Text.Clip : null;
  // What was saved opens by itself, once the station has it.
  const opens = savedTo && !savedTo.waiting ? destination?.app?.saved : null;
  const linkFree = Boolean(link) && destination?.takesLinks === false;
  const text = linkFree ? typed[tab] ?? '' : shared;
  const setText = value => (linkFree ? setTyped(was => ({ ...was, [tab]: value })) : setShared(value));

  function pick(next) {
    logger().info('share.tab-picked', { from: tab, to: next });
    setPicked(next);
    setProblem('');
  }

  /** `value` is what makes two attempts the same one. */
  async function save(value, entry, shows = value) {
    if (!value || state === 'saving' || deciding) return;
    if (!inDispatch() && !inPhoneApp() && !scoped && !getToken()) return setAskSignIn(true);
    const session = resourceSession();
    // A repeat of the same text is the same entry, so trying again cannot save it twice.
    if (attempt.current.value !== value || attempt.current.to !== tab)
      attempt.current = { value, to: tab, id: crypto.randomUUID(), at: Date.now() };
    // The tab stays where it was saved, whatever answer is still on its way.
    setPicked(tab);
    setState('saving');
    setProblem('');
    try {
      const answer = await destination.save({ ...entry, at: attempt.current.at }, attempt.current.id);
      if (resourceSession() !== session) return;
      const refusal = typeof answer === 'string' ? answer : null;
      logger().info(refusal ? 'share.save-refused' : 'share.saved', { to: tab, guess, length: value.length });
      setProblem(refusal ?? '');
      if (!refusal) setSavedTo({ tab, shows, waiting: answer?.waiting, id: attempt.current.id });
    } catch (error) {
      if (resourceSession() !== session) return;
      logger().warn('share.save-failed', { to: tab, status: error.status ?? null });
      if (phoneNotSignedIn(error)) setProblem(phoneRefusedWords());
      else if (error.status === 401) setAskSignIn(true);
      else setProblem('Not confirmed as saved. Try again; it will not be added twice.');
    }
    setState('editing');
  }

  const saveWords = () => { const value = text.trim(); return save(value, { text: value, source: proposal.source ?? null }); };
  // Decided where it was typed (shareInput.js), so it is saved as it opens, once.
  const begun = useRef(false);
  useEffect(() => { if (proposal.now && !begun.current) { begun.current = true; saveWords(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (askSignIn) return <LoginScreen onLogin={() => setAskSignIn(false)} />;
  const entry = (value, label, Icon) => <Tabs.Tab key={value} value={value} disabled={state === 'saving'}
    leftSection={Icon && <Icon size={18} stroke={1.75} aria-hidden />}>{label}</Tabs.Tab>;
  // Nothing may appear above what is already there: a line that comes later stands at the end.
  return <><Tabs value={tab} onChange={pick} keepMounted={false}>
    <Tabs.List mb="md">
      {link && !unplayable && entry(SCREEN, 'Screen', IconDeviceTv)}
      {Object.entries(destinations).map(([id, { label, icon }]) => entry(id, label, icon))}
    </Tabs.List>
    <Tabs.Panel value={tab}>
      {!destination ? <SendToScreen url={link} sender={sender} title={proposal.title} sent={proposal.sent} onSent={onSent} onPick={onPick} />
        : savedTo?.tab === tab ? <Stack gap="xs">
          <Group justify="space-between" wrap="nowrap">
            <Text role="status" fw={600}>{savedTo.waiting ?? destination.saved}</Text>
            {destination.app && <Button component="a" variant="default" size="sm" h={44} href={stationOrigin() + (opens?.path(savedTo.id) ?? destination.app.path)} target="_blank" rel="noopener" style={{ flexShrink: 0 }}
              rightSection={<IconExternalLink size={16} stroke={1.75} aria-hidden />}>{(opens ?? destination.app).label}</Button>}
          </Group>
          <Text lineClamp={6} style={{ whiteSpace: 'pre-line' }}>{savedTo.shows}</Text>
        </Stack> : pictured ? <destination.Picture picture={carriedAlong()} title={proposal.title} source={proposal.source} saving={state === 'saving'} problem={problem}
          onSave={(entry, name) => save(entry.picture.id, entry, name)} /> : clips ? <destination.Page url={link} title={proposal.title} readPage={pageHtml} saving={state === 'saving'} problem={problem}
          onSave={(entry, name) => save(link, entry, name)} onSignIn={inDispatch() || inPhoneApp() ? null : () => setAskSignIn(true)} /> : Words ? <Words text={proposal.text} html={carriedAlong()?.html} source={proposal.source} deciding={deciding} saving={state === 'saving'} problem={problem}
          onSave={(entry, name) => save(proposal.text, entry, name)} /> : <Stack>
          <Textarea aria-label={destination.title} placeholder={destination.placeholder} rows={7} data-autofocus autoFocus
            value={text} readOnly={state === 'saving'} onChange={event => setText(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              saveWords();
            }} />
          {proposal.source && <Text size="sm" c="dimmed" className="share-page__source" component="p">
            <IconLink size={16} stroke={1.75} aria-hidden />From {new URL(proposal.source).hostname}</Text>}
          {problem && <Text role="alert">{problem}</Text>}
          <Group justify="space-between" wrap="nowrap">
            <Text size="sm" c="dimmed" role={deciding || (inVain && !linkFree) ? 'status' : undefined}>
              {proposal.now && state === 'saving' ? 'Saving to your notes…' : deciding ? 'Choosing where this goes…' : inVain && !linkFree && !proposal.sent ? 'Nothing at this link plays on a screen. You can keep it here instead.'
                : 'Enter to save, Shift+Enter for a new line'}</Text>
            <Group gap="xs" wrap="nowrap" style={{ flexShrink: 0 }}>
              {destination.app && <ActionIcon component="a" variant="subtle" color="gray" size={36} aria-label={destination.app.label} title={destination.app.label}
                href={stationOrigin() + destination.app.path} target="_blank" rel="noopener"><IconExternalLink size={18} stroke={1.75} /></ActionIcon>}
              <Button loading={state === 'saving'} disabled={!text.trim() || deciding} onClick={saveWords}>Save</Button>
            </Group>
          </Group>
        </Stack>}
    </Tabs.Panel>
  </Tabs>{link && proposal.sent && <MappingNote sent={proposal.sent} url={link} sender={sender} />}</>;
}
