import React, { useEffect, useRef, useState } from 'react';
import { Button, Group, Text } from '@mantine/core';
import { askParent, askStatus, cancelAsk, fetchAskableScreens } from '../../meetings/zoomAskApi.js';

const POLL_MS = 2000;
const reasons = {
  busy: name => `${name} is busy`,
  not_installed: name => `Zoom isn’t installed on ${name}`,
  unavailable: name => `Zoom is unavailable on ${name}`,
};

function sentence(ask) {
  const { screen, parent, state, observedInFront, reason } = ask;
  switch (state) {
    case 'asking': return `Asking ${parent}…`;
    case 'pending':
    case 'unknown': return `Waiting for ${parent} to approve on their phone…`;
    case 'opening': return `Opening Zoom on ${screen}…`;
    case 'launched': return observedInFront ? `Zoom opened on ${screen}` : `Launch sent to ${screen}`;
    case 'failed': return (reasons[reason] ?? (() => 'Couldn’t confirm Zoom opened'))(screen);
    case 'denied': return `${parent} said no`;
    case 'expired':
    case 'closed': return `${parent} didn’t answer in time`;
    case 'recent': return `${screen} was asked a moment ago. Try again in a few seconds.`;
    case 'open': return `${screen} already has a request waiting.`;
    case 'cancelled': return 'Request cancelled';
    default: return `Couldn’t ask ${parent}`;
  }
}
const finished = new Set(['launched', 'failed', 'denied', 'expired', 'closed', 'recent', 'open', 'cancelled', 'error']);

/**
 * For a browser nobody signed in: one tap asks a parent, on their own phone,
 * to open this invitation on a screen. The page then follows the ask.
 */
export function ZoomAskResult({ url }) {
  const [screens, setScreens] = useState(null);
  const [ask, setAsk] = useState(null);
  const live = useRef({ aborted: false, timer: null, id: null });

  useEffect(() => {
    const ctrl = new AbortController();
    live.current.aborted = false;
    fetchAskableScreens({ signal: ctrl.signal }).then(list => { if (!ctrl.signal.aborted) setScreens(list); });
    return () => { ctrl.abort(); live.current.aborted = true; clearTimeout(live.current.timer); };
  }, []);

  function follow(deviceId, askId, base) {
    const tick = async () => {
      const result = await askStatus(deviceId, askId);
      if (live.current.aborted) return;
      setAsk({ ...base, ...result });
      if (!finished.has(result.state)) live.current.timer = setTimeout(tick, POLL_MS);
    };
    live.current.timer = setTimeout(tick, POLL_MS);
  }

  async function submit(screen, parent) {
    if (ask && !finished.has(ask.state)) return;
    const base = { screen: screen.label, parent: parent.name, deviceId: screen.id };
    setAsk({ ...base, state: 'asking' });
    const result = await askParent(screen.id, { approverId: parent.id, url });
    if (live.current.aborted) return;
    if (!result.ok) {
      setAsk({ ...base, state: result.code === 'JUST_ASKED' ? 'recent' : result.code === 'ALREADY_OPEN' ? 'open' : 'error' });
      return;
    }
    live.current.id = result.askId;
    setAsk({ ...base, state: 'pending', askId: result.askId });
    follow(screen.id, result.askId, { ...base, askId: result.askId });
  }

  async function cancel() {
    clearTimeout(live.current.timer);
    const { deviceId, askId } = ask;
    setAsk({ ...ask, state: 'cancelled' });
    await cancelAsk(deviceId, askId);
  }

  const busy = ask && !finished.has(ask.state);
  return (
    <>
      <Text fw={600}>Zoom invitation</Text>
      {!ask && (
        <Group>
          {(screens ?? []).flatMap(screen => screen.parents.map(parent => (
            <Button key={`${screen.id}:${parent.id}`} onClick={() => submit(screen, parent)}>
              Ask {parent.name} to open Zoom on {screen.label}
            </Button>
          )))}
        </Group>
      )}
      {ask ? (
        <>
          <Text role="status">{sentence(ask)}</Text>
          {busy && ask.askId && <Button variant="subtle" onClick={cancel}>Cancel</Button>}
          {!busy && ask.state !== 'launched' && <Button variant="subtle" onClick={() => setAsk(null)}>Try again</Button>}
        </>
      ) : (
        screens && !screens.length && <Text role="status">No screens available for Zoom.</Text>
      )}
      {!ask && !screens && <Text role="status">Checking screens…</Text>}
    </>
  );
}
