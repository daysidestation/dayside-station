import React, { useLayoutEffect, useRef, useState } from 'react';
import { Button, Stack, Text, Textarea } from '@mantine/core';
import { FormDialog } from '@/lib/ui/FormDialog.jsx';
import { classifyZoom } from '../../../../../__capabilities/device-dispatch/shared/zoomInvite.mjs';
import { launchFeedback } from './launchFeedback.js';
import { joinZoom } from './zoomApi.js';

// One action across all destinations. Unmount on room or invitation change.
function useZoomJoin() {
  const request = useRef(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  useLayoutEffect(() => () => request.current?.abort(), []);

  async function submit({ deviceId, deviceName, url }) {
    if (request.current || !url) return;
    request.current = new AbortController();
    const { signal } = request.current;
    setPending(true);
    let result;
    try {
      result = await joinZoom(deviceId, { url, dispatchId: crypto.randomUUID(), signal });
    } catch {
      result = { status: 'unconfirmed' };
    }
    if (signal.aborted) return;
    setMessage(launchFeedback(result, deviceName));
    setPending(false);
  }
  return { submit, pending, message };
}

function ZoomForm({ deviceId, deviceName, onClose }) {
  const [invite, setInvite] = useState('');
  const { submit, pending, message } = useZoomJoin();
  const { url } = classifyZoom(invite);
  return (
    <FormDialog opened onClose={onClose} title={`Join Zoom on ${deviceName}`} centered>
      <Stack>
        {message ? <Text role="status">{message}</Text> : (
          <>
            <Textarea label="Zoom link or invitation" data-autofocus rows={4} value={invite}
              autoComplete="off" spellCheck={false} disabled={pending}
              onChange={event => setInvite(event.currentTarget.value)}
              error={invite.trim() && !url ? 'Paste one direct Zoom meeting or webinar link.' : undefined} />
            <Button disabled={!url || pending} loading={pending} onClick={() => {
              submit({ deviceId, deviceName, url });
              setInvite('');
            }}>
              Join on {deviceName}
            </Button>
          </>
        )}
      </Stack>
    </FormDialog>
  );
}

export function ZoomJoinDialog({ opened, deviceId, deviceName, onClose }) {
  return opened ? <ZoomForm key={deviceId} deviceId={deviceId} deviceName={deviceName} onClose={onClose} /> : null;
}
