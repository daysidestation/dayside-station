import React, { useContext, useEffect, useRef, useState } from 'react';
import { Button, Group, SegmentedControl, Stack, Text, Title } from '@mantine/core';
import { IconDeviceTv } from '@tabler/icons-react';
import { FleetContext } from '../../fleet/FleetProvider.jsx';
import { problemOn, watchScreen } from './screenProblem.js';

/** One tap on a screen sends the link there. What sending means belongs to the offer (screenSender.js). */
export function SendToScreen({ url, sender: { state, offer }, title, sent, onSent, onPick }) {
  const [action, setAction] = useState('play');
  const [status, setStatus] = useState('');
  const [sending, setSending] = useState(null);
  const [final, setFinal] = useState(false);
  const running = useRef(null);
  const store = useContext(FleetContext)?.store ?? null;
  const watching = useRef(null);
  useEffect(() => () => { running.current?.abort('left'); running.current = null; watching.current?.(); }, []);

  async function send(screen) {
    if (running.current) return;
    const ctrl = running.current = new AbortController();
    const say = message => { if (running.current === ctrl) setStatus(message); };
    setSending(screen);
    watching.current?.();
    watching.current = null;
    const before = problemOn(store, screen.deviceId);
    try {
      const result = await screen.send({ action, onStatus: say, signal: ctrl.signal });
      say(result.message);
      if (result.ok && offer.remember)
        onSent?.({ url, title: offer.title || '', thumbnail: offer.thumbnail || '', screen: screen.name, action, ...(sent && { sent }) });
      if (running.current !== ctrl) return;
      setFinal(Boolean(result.final));
      if (result.ok && screen.deviceId && action === 'play')
        watching.current = watchScreen({ store, deviceId: screen.deviceId, name: screen.name, before, onChange: message => setStatus(message ?? result.message) });
    } catch {
      say(`Couldn’t confirm delivery. Check ${screen.name} before trying again.`);
    } finally {
      if (running.current === ctrl) { running.current = null; setSending(null); }
    }
  }

  const { hostname, pathname } = new URL(url);
  if (state === 'checking') return <Text role="status">Checking link and screens…</Text>;
  if (state !== 'ready') return <Text role="alert">Couldn’t check this link for playback.</Text>;
  if (offer.choices) return <Stack gap="xs">
    <Title order={2} size="h3">Which one?</Title>
    <Text c="dimmed" size="sm">{[offer.title || title, `${offer.choices.length} on this page`].filter(Boolean).join(' · ')}</Text>
    {offer.choices.map(choice => <Button key={choice.url} variant="light" size="md" justify="flex-start" onClick={() => onPick?.(choice)}
      leftSection={choice.cover && <img className="share-page__recent-cover" src={choice.cover} referrerPolicy="no-referrer" alt="" />}>{choice.title}</Button>)}
  </Stack>;
  const hint = offer.hint?.(action);
  return <Stack>
    <Group wrap="nowrap">
      {offer.thumbnail && <img className="share-page__cover" src={offer.thumbnail} referrerPolicy="no-referrer" alt="" />}
      <div style={{ minWidth: 0 }}>
        <Title order={2} size="h3">{offer.title || title || hostname}</Title>
        {(offer.subtitle || !offer.title) && <Text c="dimmed" size="sm">{offer.subtitle || pathname}</Text>}
      </div>
    </Group>
    {offer.screens.length > 0 && <>
      {offer.actions?.length > 1 && <SegmentedControl fullWidth aria-label="What to do" value={action} onChange={setAction} data={offer.actions} />}
      <Group gap="xs" className="share-page__screens">
        {offer.screens.map(screen => <Button key={screen.id} variant="light" size="md" disabled={Boolean(sending) || final}
          leftSection={<IconDeviceTv size={18} />} onClick={() => send(screen)}>{screen.label}</Button>)}
      </Group>
    </>}
    {(status || !offer.screens.length) && <Text role="status">{status || offer.none}</Text>}
    {sending?.cancellable && <Group><Button variant="subtle" onClick={() => running.current?.abort('cancel')}>Cancel</Button></Group>}
    {hint && <Text size="xs" c="dimmed">{hint}</Text>}
  </Stack>;
}
