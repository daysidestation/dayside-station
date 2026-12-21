import React, { useLayoutEffect, useRef, useState } from 'react';
import { Button, Modal, Stack, Text, Textarea } from '@mantine/core';
import { useDismissLayer } from '@/lib/ui/dismiss/useDismissLayer.js';
import { classifyZoom } from '../../../../../__capabilities/device-dispatch/shared/zoomInvite.mjs';
import { joinZoom } from './zoomApi.js';

function feedback(result, name) {
  switch (result?.status) {
    case 'launched': return result.observedInFront === true ? `Zoom opened on ${name}` : `Launch sent to ${name}`;
    case 'conflict': return 'This request was already used for a different invitation.';
    case 'busy': return `${name} is busy`;
    case 'invalid': return 'This Zoom link is invalid';
    case 'not_installed': return `Zoom isn’t installed on ${name}`;
    case 'unavailable':
    case 'unsupported': return `Zoom is unavailable on ${name}`;
    case 'forbidden':
    case 'not_allowed': return `You can’t open Zoom on ${name}`;
    case 'refused': return `${name} refused the Zoom launch`;
    default: return 'Couldn’t confirm Zoom opened';
  }
}

// One action across all destinations. Unmount on room or invitation change.
export function useZoomJoin() {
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
    setMessage(feedback(result, deviceName));
    setPending(false);
  }
  return { submit, pending, message };
}

function ZoomForm({ deviceId, deviceName, onClose }) {
  const [invite, setInvite] = useState('');
  const { submit, pending, message } = useZoomJoin();
  const { url } = classifyZoom(invite);
  const dismissedByStack = useDismissLayer(true, onClose);
  return (
    <Modal opened onClose={onClose} title={`Join Zoom on ${deviceName}`} centered
      closeButtonProps={{ 'aria-label': 'Close dialog' }} closeOnEscape={!dismissedByStack}>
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
    </Modal>
  );
}

export function ZoomJoinDialog({ opened, deviceId, deviceName, onClose }) {
  return opened ? <ZoomForm key={deviceId} deviceId={deviceId} deviceName={deviceName} onClose={onClose} /> : null;
}
