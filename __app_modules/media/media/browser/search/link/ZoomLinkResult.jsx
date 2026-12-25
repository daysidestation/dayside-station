import React, { useContext, useEffect, useState } from 'react';
import { Button, Group, Stack, Text } from '@mantine/core';
import { classifyZoom } from '../../../../../../__capabilities/device-dispatch/shared/zoomInvite.mjs';
import { FleetContext } from '../../fleet/FleetProvider.jsx';
import { deviceName } from '../../fleet/deviceDisplay.js';
import { useZoomJoin } from '../../meetings/ZoomJoinDialog.jsx';
import { zoomAvailability } from '../../meetings/zoomApi.js';
import { linkDestinations } from './linkCandidate.js';
import { fetchShareTargets } from './shareLinkApi.js';
import { ZoomAskResult } from './ZoomAskResult.jsx';

// Consume the raw paste before a single-line input removes line boundaries.
// Capture changes too (autofill, drop, edits) before the picker sees them.
export function useZoomSearch(resetSearch) {
  const [invite, setInvite] = useState(null);
  function intercept(event, text) {
    if (event.target.tagName !== 'INPUT') return;
    const candidate = classifyZoom(text);
    if (candidate.kind === 'other') return;
    event.preventDefault();
    event.stopPropagation();
    resetSearch();
    setInvite(candidate);
  }
  const handlers = {
    onPasteCapture: event => intercept(event, event.clipboardData?.getData('text/plain')),
    onChangeCapture: event => intercept(event, event.target.value),
  };
  const result = invite && (
    <div style={{ minHeight: 0, maxHeight: '75dvh', overflowY: 'auto' }}>
      <Stack gap="xs" p="sm">
        {invite.url ? <ZoomLinkResult url={invite.url} /> : <Text role="alert">Paste one direct Zoom meeting or webinar link.</Text>}
        <Button variant="subtle" onClick={() => setInvite(null)}>Clear invitation</Button>
      </Stack>
    </div>
  );
  return { handlers, result };
}

export function ZoomLinkResult({ url }) {
  const fleet = useContext(FleetContext);
  const [targets, setTargets] = useState(null);
  const [eligible, setEligible] = useState(null);
  const { submit, pending, message } = useZoomJoin();

  useEffect(() => {
    const ctrl = new AbortController();
    const { signal } = ctrl;
    async function discover() {
      const answer = await fetchShareTargets({ signal });
      if (signal.aborted) return;
      setTargets(answer);
      const ids = [...new Set((answer?.targets ?? []).map(t => t?.device).filter(Boolean))];
      const available = await Promise.all(ids.map(async id =>
        (await zoomAvailability(id, { signal })).available ? id : null));
      if (!signal.aborted) setEligible(new Set(available));
    }
    discover().catch(() => { if (!signal.aborted) setEligible(new Set()); });
    return () => ctrl.abort();
  }, []);

  const rooms = linkDestinations(targets, fleet?.devices, deviceName)
    .filter(room => eligible?.has(room.deviceId));
  // Nobody signed in, or nothing this person may open directly: a parent can still approve it.
  if (eligible && !rooms.length) return <ZoomAskResult url={url} />;
  return (
    <>
      <Text fw={600}>Zoom invitation</Text>
      <Group>
        {rooms.map(({ target, deviceId, name }) => (
          <Button key={target} disabled={pending || !!message}
            onClick={() => submit({ deviceId, deviceName: name, url })}>Join on {name}</Button>
        ))}
      </Group>
      {message ? <Text role="status">{message}</Text> : pending ? <Text role="status">Opening Zoom…</Text>
        : !rooms.length && <Text role="status">{eligible ? 'No screens available for Zoom.' : 'Checking screens…'}</Text>}
    </>
  );
}
