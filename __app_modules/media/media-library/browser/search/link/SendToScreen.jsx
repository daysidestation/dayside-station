import React, { Suspense, useContext, useEffect, useRef, useState } from 'react';
import { Button, Group, Stack, Text, Title } from '@mantine/core';
import { IconPhoto, IconPlayerPlay, IconPlayerTrackNext, IconPlaylistAdd, IconVideo } from '@tabler/icons-react';
import { Skeleton } from '@/lib/ui';
import lazyWithReload from '@/lib/chunkReload.js';
import { describeBusy, pickerRowState } from '../../cast/castCopy.js';
import { lastScreen, offeredScreen, rememberScreen } from '../../cast/lastScreen.js';
import { ReplacePrompt, metaLine } from '../../cast/PickerRow.jsx';
import { SplitPlay } from '../../cast/SplitPlay.jsx';
import { deviceLocation } from '../../fleet/deviceDisplay.js';
import { deviceRowIcon } from '../../fleet/deviceIcon.js';
import { FleetContext } from '../../fleet/FleetProvider.jsx';
import { PlainButton } from '../../shared/PlainButton.jsx';
import { stationPicture } from '../../shell/useScreenPages.js';
import { problemOn, watchScreen } from './screenProblem.js';
import { pagePlaysOn } from './sharedPage.js';
import { itemOn, useScreenReports } from './screenReports.js';

// The controls are most of the Media app's player code, wanted only once something plays.
const ScreenRemote = lazyWithReload(() => import('./ScreenRemote.jsx'));

// The Library's own icons for these (household/ItemMenu.jsx).
const ACTION_ICONS = { play: IconPlayerPlay, playNext: IconPlayerTrackNext, add: IconPlaylistAdd };
// An offer of one thing to do says itself what that is (screens[].label).
const JOIN = [{ value: 'play', label: 'Join', Icon: IconVideo }];

/**
 * A cover of any shape, whole: square for an album, wide for a video, tall for a book. Its box stands from the first
 * drawing to the last, and what the picture leaves free of it is filled with the picture itself, out of focus.
 */
function Cover({ src: path }) {
  const src = stationPicture(path);
  const [shown, setShown] = useState(null);
  const there = Boolean(src) && shown === src;
  return <span className="share-page__cover" data-there={there || undefined}>
    {!there && <IconPhoto size={28} stroke={1.5} aria-hidden />}
    {there && <span className="share-page__cover-fill" style={{ backgroundImage: `url(${JSON.stringify(src)})` }} />}
    {src && <img src={src} referrerPolicy="no-referrer" alt="" onLoad={() => setShown(src)} />}
  </span>;
}

/** What is being sent. It takes the same room while it is looked up, with a cover and without one. */
function Item({ cover, title, screen, line }) {
  return <Group wrap="nowrap" align="flex-start" className="share-page__item">
    <Cover src={cover} />
    <div style={{ minWidth: 0 }}>
      <Title order={2} size="h3" lineClamp={2}>{title}</Title>
      {screen && <Text size="sm">On {screen}</Text>}
      <Text c="dimmed" size="sm" lineClamp={1}>{line}</Text>
    </div>
  </Group>;
}

/** The controls as they will stand, until it is known which ones there are. */
function Looking() {
  return <>
    <Text className="media-sr-only" role="status">Checking link and screens…</Text>
    <Skeleton height={44} width={316} radius="xl" />
    <div className="share-page__said"><Skeleton height={10} width={72} radius="sm" /></div>
  </>;
}

/** One press sends the link to the screen named on the button, the last one chosen. What sending means belongs to the offer (screenSender.js). */
export function SendToScreen({ url, sender: { state, offer, retry }, title, sent, onSent, onPick }) {
  const [action, setAction] = useState('play');
  const [status, setStatus] = useState('');
  const [sending, setSending] = useState(null);
  // The screen that asks before it replaces what is on.
  const [asking, setAsking] = useState(null);
  const [chosen, setChosen] = useState(lastScreen);
  // One screen can stand in the list twice, once for each parent who can be asked.
  const [picked, setPicked] = useState(null);
  const [final, setFinal] = useState(false);
  const running = useRef(null);
  const fleet = useContext(FleetContext);
  const store = fleet?.store ?? null;
  const watching = useRef(null);
  // The remote follows what a screen reports, so it is there again when this opens later on the same item.
  const reports = useScreenReports();
  const [delivery, setDelivery] = useState(null);
  const [again, setAgain] = useState(false);
  const holds = ({ deviceId }) => {
    const item = deviceId && itemOn(reports, deviceId);
    return Boolean(item && (offer.is?.(item) || (delivery?.deviceId === deviceId && item.contentId !== delivery.before)));
  };
  const remotes = (state === 'ready' && offer.screens || []).filter(holds);
  const arrived = Boolean(delivery) && remotes.some(({ deviceId }) => deviceId === delivery.deviceId);
  useEffect(() => { if (arrived) { setDelivery(was => was && { ...was, arrived }); setAgain(false); } }, [arrived]);
  useEffect(() => () => { running.current?.abort('left'); running.current = null; watching.current?.(); }, []);

  const choose = ({ deviceId }) => { if (deviceId) { setChosen(deviceId); rememberScreen(deviceId); } };

  async function send(screen) {
    if (running.current) return;
    const ctrl = running.current = new AbortController();
    const say = message => { if (running.current === ctrl) setStatus(message); };
    setSending(screen);
    choose(screen);
    setAsking(null);
    watching.current?.();
    watching.current = null;
    const before = problemOn(store, screen.deviceId);
    const itemBefore = itemOn(reports, screen.deviceId)?.contentId ?? null;
    setDelivery(null);
    try {
      const result = await screen.send({ action, onStatus: say, signal: ctrl.signal });
      say(result.message);
      if (result.ok && offer.remember)
        onSent?.({ url, title: offer.title || '', thumbnail: offer.thumbnail || '', screen: screen.name, action, ...(sent && { sent }) });
      // Inside Dispatch's popout: what plays on the screen need not play in the page as well (sharedPage.js).
      if (result.ok && offer.replaces && action === 'play') pagePlaysOn(url);
      if (running.current !== ctrl) return;
      setFinal(Boolean(result.final));
      if (result.ok && offer.replaces && action === 'play') {
        setDelivery({ deviceId: screen.deviceId, before: itemBefore, message: result.message });
        watching.current = watchScreen({ store, deviceId: screen.deviceId, name: screen.name, before, onChange: message => setStatus(message ?? result.message) });
      }
    } catch {
      say(`Couldn’t confirm delivery. Check ${screen.name} before trying again.`);
    } finally {
      if (running.current === ctrl) { running.current = null; setSending(null); }
    }
  }

  const press = screen => {
    if (offer.replaces && action === 'play' && describeBusy(reports.get(screen.deviceId)) && asking !== screen.id) return setAsking(screen.id);
    if (asking === screen.id) return setAsking(null);
    return send(screen);
  };

  const { hostname: host, pathname } = new URL(url);
  const hostname = host.replace(/^www\./, '');
  if (state === 'checking') return <Stack><Item title={title || hostname} line={hostname} /><Looking /></Stack>;
  if (state === 'none') return <Text>Nothing at this link plays on a screen.</Text>;
  if (state !== 'ready') return <Stack align="flex-start">
    <Item title={title || hostname} line={hostname} />
    <Text role="alert">Your station could not look this link up.</Text>
    <Button onClick={retry}>Try again</Button>
  </Stack>;
  if (offer.choices) return <Stack gap="xs">
    <Title order={2} size="h3">Which one?</Title>
    <Text c="dimmed" size="sm">{[offer.title || title, `${offer.choices.length} on this page`].filter(Boolean).join(' · ')}</Text>
    <div>{offer.choices.map(choice => <PlainButton key={choice.url} className="share-page__recent-open share-page__choice" onClick={() => onPick?.(choice)}>
      {choice.cover ? <img className="share-page__recent-cover" src={stationPicture(choice.cover)} referrerPolicy="no-referrer" alt="" />
        : <span className="share-page__recent-cover"><IconPhoto size={18} stroke={1.75} aria-hidden /></span>}
      <span>{choice.title}</span>
    </PlainButton>)}</div>
  </Stack>;
  const hint = offer.hint?.(action);
  // Once the screen has it, the remote says so.
  const only = remotes.length === 1 ? remotes[0] : null;
  // While it plays, the controls come first and sending it again is one line. Choosing another screen takes their place.
  const offering = !remotes.length || again;
  const others = offer.screens.filter(screen => !remotes.includes(screen));
  const line = delivery?.arrived && status === delivery.message ? '' : status;
  const deviceOf = screen => fleet?.devices?.find(({ id }) => id === screen.deviceId) ?? null;
  const actions = offer.actions?.map(one => ({ ...one, Icon: ACTION_ICONS[one.value] })) ?? JOIN;
  const choices = others.map(screen => {
    const device = deviceOf(screen), status = pickerRowState({ entry: reports.get(screen.deviceId) ?? null, device });
    const room = deviceLocation(device);
    const doing = device ? status.text : '';
    return { ...screen, Icon: deviceRowIcon(device), status: doing, disabled: status.disabled,
      // A room that the name already says is not said again.
      meta: metaLine(offer.actions ? screen.name.includes(room) ? '' : room : screen.label, doing) };
  });
  const to = choices.find(({ id }) => id === picked) ?? offeredScreen(choices, chosen);
  const change = next => { setStatus(''); setAsking(null); next(); };
  const name = offer.title || title || hostname;
  const heading = <Item cover={offer.thumbnail} title={name} screen={only?.name} line={offer.subtitle || (offer.title ? '' : pathname)} />;
  const steering = remotes.length > 0 && !again;
  const elsewhere = remotes.length > 0 && others.length > 0 && <Group><Button variant="subtle" size="compact-sm" className="share-page__again" aria-expanded={again} onClick={() => setAgain(!again)}>{again ? 'Back to the controls' : 'Send to another screen'}</Button></Group>;
  return <Stack>
    {!(steering && only) && heading}
    {steering && <Suspense fallback={<>{only && heading}<div className="share-page__remote" /></>}>
      {remotes.map(one => <ScreenRemote key={one.deviceId} deviceId={one.deviceId} name={one.name} item={itemOn(reports, one.deviceId)} title={name} named={!only} stale={reports.get(one.deviceId).isStale}
        heading={only && heading} more={only && elsewhere} />)}
    </Suspense>}
    {offering && to && <SplitPlay actions={actions} action={action} onAction={value => change(() => setAction(value))}
      label={offer.actions ? undefined : to.label} says={to.says} screens={choices} screen={to.id}
      onScreen={id => change(() => { setPicked(id); choose(choices.find(one => one.id === id)); })}
      busy={Boolean(sending)} disabled={final || to.disabled} onPress={() => press(to)} />}
    {asking && asking === to?.id ? <ReplacePrompt id={to.id} what={reports.get(to.deviceId).snapshot.currentItem.title} confirmLabel="Play here instead" onConfirm={() => send(to)} />
      : (offering || line) && <div className="share-page__said">
        <Text size="sm" role="status">{line || (offer.screens.length ? '' : offer.none)}</Text>
        {offering && to && !line && <Text size="sm" c="dimmed">{metaLine(to.status, hint)}</Text>}
      </div>}
    {sending?.cancellable && <Group><Button variant="subtle" onClick={() => running.current?.abort('cancel')}>Cancel</Button></Group>}
    {!(steering && only) && elsewhere}
  </Stack>;
}
