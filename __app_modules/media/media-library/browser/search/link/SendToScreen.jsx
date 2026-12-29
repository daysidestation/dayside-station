import React, { Suspense, useContext, useEffect, useRef, useState } from 'react';
import { Button, Group, SegmentedControl, Stack, Text, Title } from '@mantine/core';
import { IconMovie, IconPlayerPlay, IconPlayerTrackNext, IconPlaylistAdd } from '@tabler/icons-react';
import { Skeleton } from '@/lib/ui';
import lazyWithReload from '@/lib/chunkReload.js';
import { describeBusy, pickerRowState } from '../../cast/castCopy.js';
import { PickerRow, deviceRowIcon, metaLine } from '../../cast/PickerRow.jsx';
import { deviceLocation } from '../../fleet/deviceDisplay.js';
import { FleetContext } from '../../fleet/FleetProvider.jsx';
import { PlainButton } from '../../shared/PlainButton.jsx';
import { problemOn, watchScreen } from './screenProblem.js';
import { pagePlaysOn } from './sharedPage.js';
import { itemOn, useScreenReports } from './screenReports.js';

// The controls are most of the Media app's player code, wanted only once something plays.
const ScreenRemote = lazyWithReload(() => import('./ScreenRemote.jsx'));

// The Library's own icons for these (household/ItemMenu.jsx).
const ACTION_ICONS = { play: IconPlayerPlay, playNext: IconPlayerTrackNext, add: IconPlaylistAdd };

/**
 * A cover of any shape, whole: square for an album, wide for a video, tall for a book. Its box stands from the first
 * drawing to the last, and what the picture leaves free of it is filled with the picture itself, out of focus.
 */
function Cover({ src }) {
  const [shown, setShown] = useState(null);
  const there = Boolean(src) && shown === src;
  return <span className="share-page__cover" data-there={there || undefined}>
    {!there && <IconMovie size={28} stroke={1.5} aria-hidden />}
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
    <Skeleton height={54} width="80%" radius="sm" />
    <Stack gap={2}>{[116, 72].map(width => <Group key={width} h={52} gap={12} wrap="nowrap">
      <Skeleton height={20} width={20} radius="sm" /><Stack gap={8}><Skeleton height={12} width={width} radius="sm" /><Skeleton height={10} width={48} radius="sm" /></Stack>
    </Group>)}</Stack>
  </>;
}

/** One screen, as the Library lists it. `said` is about what was just sent there, and takes the place of its status. */
function ScreenRow({ screen, device, entry, action, said, busy, disabled, asking, onPress, onConfirm }) {
  const status = pickerRowState({ entry, device });
  const room = deviceLocation(device);
  return <PickerRow testId={`share-screen-${screen.id}`} Icon={deviceRowIcon(device)} name={screen.label}
    ActionIcon={ACTION_ICONS[action]}
    // A room that the name already says is not said again.
    meta={said || metaLine(screen.label.includes(room) ? '' : room, status.text)} metaTone={said ? 'active' : status.tone}
    busy={busy} disabled={disabled || status.disabled} pending={asking}
    replaceWhat={asking ? entry.snapshot.currentItem.title : null} confirmLabel="Play here instead" onPress={onPress} onConfirm={onConfirm} />;
}

/** One tap on a screen sends the link there. What sending means belongs to the offer (screenSender.js). */
export function SendToScreen({ url, sender: { state, offer, retry }, title, sent, onSent, onPick }) {
  const [action, setAction] = useState('play');
  const [status, setStatus] = useState('');
  const [sending, setSending] = useState(null);
  // The screen the status is about, and the one that asks before it replaces what is on.
  const [told, setTold] = useState(null);
  const [asking, setAsking] = useState(null);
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
  // The popout keeps its size, so what opens at the end of it is brought into view.
  const foot = useRef(null);
  useEffect(() => { if (again) foot.current?.scrollIntoView?.({ block: 'end' }); }, [again]);
  useEffect(() => { if (arrived) { setDelivery(was => was && { ...was, arrived }); setAgain(false); } }, [arrived]);
  useEffect(() => () => { running.current?.abort('left'); running.current = null; watching.current?.(); }, []);

  async function send(screen) {
    if (running.current) return;
    const ctrl = running.current = new AbortController();
    const say = message => { if (running.current === ctrl) setStatus(message); };
    setSending(screen);
    setTold(screen.id);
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
      if (result.ok && screen.deviceId && action === 'play') {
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
      {choice.cover ? <img className="share-page__recent-cover" src={choice.cover} referrerPolicy="no-referrer" alt="" />
        : <span className="share-page__recent-cover"><IconMovie size={18} stroke={1.75} aria-hidden /></span>}
      <span>{choice.title}</span>
    </PlainButton>)}</div>
  </Stack>;
  const hint = offer.hint?.(action);
  // Once the screen has it, the remote says so.
  const only = remotes.length === 1 ? remotes[0] : null;
  // While it plays, the controls come first and sending it again is one line.
  const offering = !remotes.length || again;
  const others = offer.screens.filter(screen => !remotes.includes(screen));
  const line = delivery?.arrived && status === delivery.message ? '' : status;
  // Said on the screen's own row; to a screen reader, from a place that is not inside a button.
  const inRow = offering && others.some(({ id }) => id === told);
  return <Stack>
    <Item cover={offer.thumbnail} title={offer.title || title || hostname} screen={only?.name}
      line={offer.subtitle || (offer.title ? '' : pathname)} />
    {remotes.length > 0 && <Suspense fallback={<div className="share-page__remote" />}>
      {remotes.map(({ deviceId, name }) => <ScreenRemote key={deviceId} deviceId={deviceId} name={name} named={!only} stale={reports.get(deviceId).isStale} />)}
    </Suspense>}
    {offering && offer.screens.length > 0 && <>
      {offer.actions?.length > 1 && <SegmentedControl size="sm" className="share-page__modes" aria-label="What to do" withItemsBorders={false}
        value={action} onChange={next => { setAction(next); setAsking(null); }}
        data={offer.actions.map(({ value, label }) => {
          const Icon = ACTION_ICONS[value];
          return { value, label: <span className="share-page__mode"><Icon size={18} stroke={1.75} aria-hidden />{label}</span> };
        })} />}
      <div className="share-page__screens" role="group" aria-label="Screens">
        {others.map(screen => <ScreenRow key={screen.id} screen={screen} device={fleet?.devices?.find(({ id }) => id === screen.deviceId) ?? null}
          entry={reports.get(screen.deviceId) ?? null} action={offer.actions && action} said={screen.id === told ? line : ''} busy={sending?.id === screen.id}
          disabled={Boolean(sending) || final} asking={asking === screen.id} onPress={() => press(screen)} onConfirm={() => send(screen)} />)}
      </div>
    </>}
    {(line || !offer.screens.length) && <Text role="status" className={inRow ? 'media-sr-only' : undefined}>{line || offer.none}</Text>}
    {sending?.cancellable && <Group><Button variant="subtle" onClick={() => running.current?.abort('cancel')}>Cancel</Button></Group>}
    {remotes.length > 0 && others.length > 0 && <Group ref={foot}><Button variant="subtle" size="compact-sm" className="share-page__again" aria-expanded={again} onClick={() => setAgain(!again)}>{again ? 'Close' : 'Send to another screen'}</Button></Group>}
    {offering && hint && <Text size="xs" c="dimmed">{hint}</Text>}
  </Stack>;
}
