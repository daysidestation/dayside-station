import React, { Suspense, useContext, useEffect, useRef, useState } from 'react';
import { Button, Group, Stack, Text, Title } from '@mantine/core';
import { IconBook, IconDevices, IconPhoto, IconPlayerPlay, IconPlayerTrackNext, IconPlaylistAdd, IconVideo } from '@tabler/icons-react';
import { DataSlot, Skeleton, SkeletonText } from '@/lib/ui';
import lazyWithReload from '@/lib/chunkReload.js';
import { describeBusy, pickerRowState } from '../../cast/castCopy.js';
import { lastScreen, offeredScreen, rememberScreen } from '../../cast/lastScreen.js';
import { metaLine } from '../../cast/PickerRow.jsx';
import { ScreenMenu, SplitPlay } from '../../cast/SplitPlay.jsx';
import { deviceLocation, placeBeside } from '../../fleet/deviceDisplay.js';
import { deviceRowIcon } from '../../fleet/deviceIcon.js';
import { FleetContext } from '../../fleet/FleetProvider.jsx';
import { statusIn } from '../../fleet/fleetStatus.js';
import { PlainButton } from '../../shared/PlainButton.jsx';
import { hasPages, stationPicture } from '../../shell/useScreenPages.js';
import { problemOn, watchScreen, watchShare } from './screenProblem.js';
import { pagePlaysOn } from './sharedPage.js';
import { itemOn, useScreenReports } from './screenReports.js';
import { Refused, useReadAfterSignIn } from '../../shared/ReadSlot.jsx';
import { refusalOf } from '../../shared/refusal.js';

// The controls are most of the Media app's player code, wanted only once something plays.
const ScreenRemote = lazyWithReload(() => import('./ScreenRemote.jsx'));

// The Library's own icons for these (household/ItemMenu.jsx).
const ACTION_ICONS = { play: IconPlayerPlay, playNext: IconPlayerTrackNext, add: IconPlaylistAdd };
const ICON_FOR = { Read: IconBook, Show: IconPhoto };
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

/** What is being sent, and under it the screen it is on (`where`). It takes the same room while it is looked up as with its cover. `bare`: there is none to wait for. */
function Item({ cover, title, line, where, bare }) {
  return <Group wrap="nowrap" className="share-page__item" data-bare={bare || undefined}>
    <Cover src={cover} />
    <div className="share-page__about">
      <Title order={2} size="h3" lineClamp={where ? 2 : 3}>{title}</Title>
      <Text c="dimmed" size="sm" lineClamp={where ? 1 : 2}>{line}</Text>
      {where}
    </div>
  </Group>;
}

/** The controls as they will stand, until it is known which ones there are. */
function Looking() {
  return <>
    <Text className="media-sr-only" role="status">Checking link and screens…</Text>
    <DataSlot componentId="SendToScreen.Looking" regionId="Send" name="the devices" outcome="loading" placeholder={SendShape} />
  </>;
}

/** Play with its choice of device, and the line under it. */
export function SendShape() {
  return <Stack aria-hidden="true">
    <Skeleton height="2.75rem" radius="xl" style={{ maxWidth: '26rem' }} />
    <div className="share-page__said"><Text component="div" size="sm"><SkeletonText width="6em" /></Text></div>
  </Stack>;
}

/**
 * The remote before its code is here. It has its own few classes (SharePage.scss): the player's come with that code.
 * Pages take the place of the heading too, as their remote names them itself.
 */
export function RemoteShape({ paged = false, photo = false }) {
  if (paged) return <div className="share-page__remote-pages" data-photo={photo || undefined} aria-hidden="true"><Skeleton height="100%" /></div>;
  return <div className="share-page__remote" aria-hidden="true">
    <div className="share-page__remote-seek">
      <Text component="span" size="xs"><SkeletonText width="4ch" /></Text>
      <Skeleton height=".375rem" radius="sm" />
      <Text component="span" size="xs"><SkeletonText width="4ch" /></Text>
    </div>
    <div className="share-page__remote-bar">
      <Skeleton height=".375rem" width="6em" radius="sm" />
      <Skeleton circle height="3.5rem" />
      <Skeleton circle height="1.25rem" />
    </div>
  </div>;
}

const PagesRemoteShape = () => <RemoteShape paged />;
const PhotoRemoteShape = () => <RemoteShape paged photo />;

/** Asked in the button's own place before something else on a screen ends. The answers are not where the press was, so a double press answers nothing. */
function Replace({ what, name, verb, onConfirm, onCancel }) {
  return <div className="share-page__replace" role="group" aria-label={`Replace what is on ${name}?`} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onCancel(); } }}>
    <Text role="status" lineClamp={2}>On {name} now: {what}</Text>
    <Group gap="xs" wrap="nowrap">
      <Button variant="default" onClick={onCancel} autoFocus>Keep it</Button>
      <Button onClick={onConfirm}>{verb} this instead</Button>
    </Group>
  </div>;
}

/** The photos on a page, to press one. */
const Wall = ({ choices, onPick }) => <div className="share-page__wall">{choices.map(choice =>
  <PlainButton key={choice.url} aria-label={choice.title} title={choice.title} onClick={() => onPick?.(choice)}>
    <img src={stationPicture(choice.cover)} loading="lazy" referrerPolicy="no-referrer" alt="" />
  </PlainButton>)}</div>;

/** One press sends the link to the screen named on the button, the last one chosen. What sending means belongs to the offer (screenSender.js). */
export function SendToScreen({ url, sender: { state, offer, retry, error }, title, sent, onSent, onPick }) {
  const refusal = refusalOf(error);
  useReadAfterSignIn(refusal, retry);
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
  // The station started it and could not go on. The screen still names it, with nothing to work.
  const [failedOn, setFailedOn] = useState(null);
  const holds = ({ deviceId }) => {
    const item = deviceId && deviceId !== failedOn && itemOn(reports, deviceId);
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
    setFailedOn(null);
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
        const screenProblem = watchScreen({ store, deviceId: screen.deviceId, name: screen.name, before, onChange: message => setStatus(message ?? result.message) });
        const shareProblem = watchShare(result.jobId, () => { setFailedOn(screen.deviceId); setDelivery(null); setStatus(`${screen.name} can’t play this. Nothing at the link would start.`); });
        watching.current = () => { screenProblem(); shareProblem(); };
      }
    } catch {
      say(`Couldn’t confirm delivery. Check ${screen.name} before trying again.`);
    } finally {
      if (running.current === ctrl) { running.current = null; setSending(null); }
    }
  }

  const press = screen => {
    if (offer.replaces && action === 'play' && describeBusy(reports.get(screen.deviceId)) && asking !== screen.id) return setAsking(screen.id);
    return send(screen);
  };

  const { hostname: host, pathname } = new URL(url);
  const hostname = host.replace(/^www\./, '');
  if (state === 'checking') return <Stack><Item title={title || hostname} line={hostname} /><Looking /></Stack>;
  if (state === 'none') return <Text>Nothing at this link plays on a screen.</Text>;
  if (state !== 'ready') return <Stack align="flex-start">
    <Item bare title={title || hostname} line={hostname} />
    {refusal ? <Group role="alert" gap="xs"><Refused refusal={refusal} name="what this link plays" /></Group> : <>
      <Text role="alert">Your station could not look this link up.</Text>
      <Button onClick={retry}>Try again</Button>
    </>}
  </Stack>;
  if (offer.wall) return <Stack gap="xs"><Title order={2} size="h3">{offer.title}</Title><Wall choices={offer.choices} onPick={onPick} /></Stack>;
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
  const line = delivery?.arrived && status === delivery.message ? '' : status;
  const deviceOf = screen => fleet?.devices?.find(({ id }) => id === screen.deviceId) ?? null;
  const actions = offer.actions?.map(one => ({ ...one, Icon: ICON_FOR[one.label] ?? ACTION_ICONS[one.value] })) ?? JOIN;
  const choices = offer.screens.map(screen => {
    const device = deviceOf(screen), entry = reports.get(device?.sourceId ?? screen.deviceId) ?? null;
    const status = pickerRowState({ entry, status: statusIn(fleet, device ?? { id: screen.deviceId }, entry) });
    const doing = device ? status.text : '';
    return { ...screen, Icon: deviceRowIcon(device), status: status.tone === 'idle' ? '' : doing, disabled: status.disabled, holds: remotes.includes(screen),
      meta: metaLine(offer.actions ? placeBeside(screen.name, deviceLocation(device)) : screen.label, doing) };
  });
  const free = choices.filter(({ holds: has }) => !has);
  const to = free.find(({ id }) => id === picked) ?? offeredScreen(free, chosen);
  const change = next => { setStatus(''); setAsking(null); next(); };
  const name = offer.title || title || hostname;
  const steering = remotes.length > 0 && !again;
  // One list of screens, wherever it stands: a screen that has this shows its controls, any other is where it would go next.
  const pickScreen = id => change(() => {
    const next = choices.find(one => one.id === id);
    setAgain(!next.holds && remotes.length > 0);
    if (!next.holds) { setPicked(id); choose(next); }
  });
  const where = steering && <ScreenMenu alone name={only?.name ?? `${remotes.length} screens`} Icon={only ? choices.find(({ id }) => id === only.id).Icon : IconDevices}
    screens={choices} screen={only?.id} onScreen={pickScreen} />;
  const heading = <Item cover={offer.thumbnail} bare={!offer.thumbnail} title={name} where={where} line={offer.subtitle || (offer.title ? '' : pathname)} />;
  return <Stack>
    {!(steering && only) && heading}
    {steering && <Suspense fallback={remotes.map(one => {
      const item = itemOn(reports, one.deviceId), paged = hasPages(item);
      return <React.Fragment key={one.deviceId}>
        {only ? !paged && heading : <Text fw={600}>On {one.name}</Text>}
        <DataSlot componentId="SendToScreen" regionId="content" name={`the remote for ${one.name}`} outcome="loading" placeholder={paged ? item.format === 'readable_paged' ? PagesRemoteShape : PhotoRemoteShape : RemoteShape} />
      </React.Fragment>;
    })}>
      {remotes.map(one => <ScreenRemote key={one.deviceId} deviceId={one.deviceId} name={one.name} item={itemOn(reports, one.deviceId)} title={name} named={!only} stale={reports.get(one.deviceId).isStale}
        heading={only && heading} where={only && where} cover={stationPicture(offer.thumbnail)} />)}
    </Suspense>}
    {asking && asking === to?.id ? <Replace what={reports.get(to.deviceId).snapshot.currentItem.title} name={to.name} verb={actions[0].label.split(' ')[0]} onConfirm={() => send(to)} onCancel={() => setAsking(null)} />
    : offering && to && <SplitPlay actions={actions} action={action} onAction={value => change(() => setAction(value))}
      label={offer.actions ? undefined : to.label} says={to.says} screens={choices} screen={to.id}
      onScreen={pickScreen}
      busy={Boolean(sending)} disabled={final || to.disabled} onPress={() => press(to)} />}
    {!(asking && asking === to?.id) && (offering || line) && <div className="share-page__said">
        <Text size="sm" role="status">{line || (offer.screens.length ? '' : offer.none)}</Text>
        {offering && to && !line && <Text size="sm" c="dimmed">{metaLine(to.status, hint)}</Text>}
      </div>}
    {sending?.cancellable && <Group><Button variant="subtle" onClick={() => running.current?.abort('cancel')}>Cancel</Button></Group>}
  </Stack>;
}
