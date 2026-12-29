import React, { Suspense, useContext, useEffect, useRef, useState } from 'react';
import { Button, Group, SegmentedControl, Stack, Text, Title } from '@mantine/core';
import { IconDeviceTv, IconMovie } from '@tabler/icons-react';
import { Skeleton } from '@/lib/ui';
import lazyWithReload from '@/lib/chunkReload.js';
import { FleetContext } from '../../fleet/FleetProvider.jsx';
import { problemOn, watchScreen } from './screenProblem.js';
import { itemOn, useScreenReports } from './screenReports.js';

// The controls are most of the Media app's player code, wanted only once something plays.
const ScreenRemote = lazyWithReload(() => import('./ScreenRemote.jsx'));

/** A cover of any shape, whole: square for an album, wide for a video, tall for a book. The room it has is the same for all. */
function Cover({ src }) {
  const [shown, setShown] = useState(null);
  const there = Boolean(src) && shown === src;
  return <span className="share-page__cover" data-there={there || undefined}>
    {!there && <IconMovie size={28} stroke={1.5} aria-hidden />}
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
    <Skeleton height={54} width="68%" radius="sm" />
    <Group gap="xs" wrap="nowrap"><Skeleton height={44} width={170} radius="sm" /><Skeleton height={44} width={130} radius="sm" /></Group>
  </>;
}

/** One tap on a screen sends the link there. What sending means belongs to the offer (screenSender.js). */
export function SendToScreen({ url, sender: { state, offer }, title, sent, onSent, onPick }) {
  const [action, setAction] = useState('play');
  const [status, setStatus] = useState('');
  const [sending, setSending] = useState(null);
  const [final, setFinal] = useState(false);
  const running = useRef(null);
  const store = useContext(FleetContext)?.store ?? null;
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

  const { hostname, pathname } = new URL(url);
  if (state === 'checking') return <Stack><Item title={title || hostname} line={hostname} /><Looking /></Stack>;
  if (state === 'none') return <Text>Nothing at this link plays on a screen.</Text>;
  if (state !== 'ready') return <Text role="alert">Couldn’t check this link for playback.</Text>;
  if (offer.choices) return <Stack gap="xs">
    <Title order={2} size="h3">Which one?</Title>
    <Text c="dimmed" size="sm">{[offer.title || title, `${offer.choices.length} on this page`].filter(Boolean).join(' · ')}</Text>
    {offer.choices.map(choice => <Button key={choice.url} variant="light" size="md" justify="flex-start" onClick={() => onPick?.(choice)}
      leftSection={choice.cover && <img className="share-page__recent-cover" src={choice.cover} referrerPolicy="no-referrer" alt="" />}>{choice.title}</Button>)}
  </Stack>;
  const hint = offer.hint?.(action);
  // Once the screen has it, the remote says so.
  const only = remotes.length === 1 ? remotes[0] : null;
  // While it plays, the controls come first and sending it again is one line.
  const offering = !remotes.length || again;
  const others = offer.screens.filter(screen => !remotes.includes(screen));
  const line = delivery?.arrived && status === delivery.message ? '' : status;
  return <Stack>
    <Item cover={offer.thumbnail} title={offer.title || title || hostname} screen={only?.name}
      line={offer.subtitle || (offer.title ? '' : pathname)} />
    {remotes.length > 0 && <Suspense fallback={<div className="share-page__remote" />}>
      {remotes.map(({ deviceId, name }) => <ScreenRemote key={deviceId} deviceId={deviceId} name={name} named={!only} stale={reports.get(deviceId).isStale} />)}
    </Suspense>}
    {offering && offer.screens.length > 0 && <>
      {offer.actions?.length > 1 && <SegmentedControl size="sm" className="share-page__modes" aria-label="What to do" value={action} onChange={setAction} data={offer.actions} />}
      <Group gap="xs" className="share-page__screens">
        {others.map(screen => <Button key={screen.id} variant="light" size="md" disabled={Boolean(sending) || final}
          leftSection={<IconDeviceTv size={18} />} onClick={() => send(screen)}>{screen.label}</Button>)}
      </Group>
    </>}
    {(line || !offer.screens.length) && <Text role="status">{line || offer.none}</Text>}
    {sending?.cancellable && <Group><Button variant="subtle" onClick={() => running.current?.abort('cancel')}>Cancel</Button></Group>}
    {remotes.length > 0 && others.length > 0 && <Group ref={foot}><Button variant="subtle" size="compact-sm" className="share-page__again" aria-expanded={again} onClick={() => setAgain(!again)}>{again ? 'Close' : 'Send to another screen'}</Button></Group>}
    {offering && hint && <Text size="xs" c="dimmed">{hint}</Text>}
  </Stack>;
}
