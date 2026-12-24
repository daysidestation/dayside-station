import React, { useContext, useEffect, useState } from 'react';
import { Button, Group, Stack, Text } from '@mantine/core';
import { classifyZoom } from '../../../../../../__capabilities/device-dispatch/shared/zoomInvite.mjs';
import { FleetContext } from '../../fleet/FleetProvider.jsx';
import { deviceName } from '../../fleet/deviceDisplay.js';
import { useZoomJoin } from '../../meetings/ZoomJoinDialog.jsx';
import { zoomAvailability } from '../../meetings/zoomApi.js';
import { linkDestinations } from './linkCandidate.js';
import { fetchShareTargets } from './shareLinkApi.js';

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
  const [why, setWhy] = useState([]);
  const { submit, pending, message } = useZoomJoin();

  useEffect(() => {
    const ctrl = new AbortController();
    const { signal } = ctrl;
    async function discover() {
      const answer = await fetchShareTargets({ signal });
      if (signal.aborted) return;
      setTargets(answer);
      const ids = [...new Set((answer?.targets ?? []).map(t => t?.device).filter(Boolean))];
      const answers = await Promise.all(ids.map(async id => [id, await zoomAvailability(id, { signal })]));
      if (signal.aborted) return;
      setWhy(answers.filter(([, a]) => !a.available).map(([id, a]) => `${id}: ${a.reason ?? 'unavailable'}`));
      setEligible(new Set(answers.filter(([, a]) => a.available).map(([id]) => id)));
    }
    discover().catch(() => { if (!signal.aborted) { setWhy(['screens: could not be listed']); setEligible(new Set()); } });
    return () => ctrl.abort();
  }, []);

  const rooms = linkDestinations(targets, fleet?.devices, deviceName)
    .filter(room => eligible?.has(room.deviceId));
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
        : !rooms.length && <Text role="status">{eligible
          ? `No screens available for Zoom.${why.length ? ` (${why.join('; ')})` : targets && !(targets.targets ?? []).length ? ' (no screens listed)' : ''}`
          : 'Checking screens…'}</Text>}
    </>
  );
}
