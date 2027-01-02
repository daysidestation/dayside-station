import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Stack } from '@mantine/core';
import { LoadingState } from '../../../lib/ui/states.jsx';
import { useLoadingRegion } from '../../../lib/ui/useLoadingRegion.js';
import { SkeletonText } from '../../../lib/ui/Skeleton.jsx';
import { AuthLead, AuthTitle } from '../AuthFrame.jsx';
import { canConfirmOwner, confirmOwner } from '../../../lib/kioskBridge.js';
import { submitBrowserSession } from '../browserEnrollment.js';

const path = '/api/v1/auth/device-unlock';
const NO_LOCK = 'This phone has no confirmed lock for Admin yet.';

export { canConfirmOwner as canUnlockOnDevice };

/** Admin's own lock on the owner's phone: a finger or the phone's PIN, asked for at once. */
export default function DeviceUnlock({ householdId, onVerified, onOther, onCancel }) {
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(null);
  const [challenge, setChallenge] = useState('loading');
  const timing = useLoadingRegion('DeviceUnlock', 'challenge', challenge);
  const running = useRef(null);

  const unlock = useCallback(async (automatic = false) => {
    running.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    running.current = controller;
    setBusy(true);
    setError(null);
    try {
      const asked = await fetch(path, { method: 'POST', credentials: 'same-origin', cache: 'no-store', signal,
        headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (asked.status === 409) throw new Error(NO_LOCK);
      if (!asked.ok) throw new Error('Admin could not be unlocked. Try again.');
      const request = await asked.json();
      if (signal.aborted) return;
      if (typeof request?.subject !== 'string' || !request.subject) throw new Error('Admin could not be unlocked. Try again.');
      if (automatic) setChallenge('loaded');
      const { proof, reason } = await confirmOwner(request, signal);
      if (signal.aborted) return;
      if (reason === 'cancelled') return;
      if (!proof) throw new Error(['no_lock', 'not_ready'].includes(reason) ? NO_LOCK : 'Admin could not be unlocked. Try again.');
      await submitBrowserSession(path, { proof }, householdId, { signal });
      if (!signal.aborted) onVerified?.();
    } catch (failure) {
      if (automatic && !signal.aborted) setChallenge(state => state === 'loading' ? 'failed' : state);
      if (!signal.aborted) setError(failure.status ? 'Admin could not be unlocked. Try again.' : failure.message);
    } finally {
      if (!signal.aborted && running.current === controller) setBusy(false);
    }
  }, [householdId, onVerified]);

  useEffect(() => {
    unlock(true);
    return () => running.current?.abort();
    // Asked once when the lock appears. After that only the button asks.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Stack gap="md">
      <AuthTitle>Unlock Admin</AuthTitle>
      <AuthLead>Use your fingerprint or this phone&apos;s PIN.</AuthLead>
      <div className="auth-unlock-status">
        {challenge === 'loading' && <LoadingState timing={timing} placeholder={ChallengeShape} label="device challenge" />}
        {error && <Alert color="red" role="alert">{error}</Alert>}
      </div>
      <Button type="button" fullWidth disabled={challenge === 'loading'} loading={busy && challenge !== 'loading'} onClick={() => unlock()}>Unlock</Button>
      {onOther && <div className="auth-unlock-other">
        {error === NO_LOCK && <Button type="button" fullWidth variant="subtle" onClick={onOther}>Use a code instead</Button>}
      </div>}
      <Button type="button" fullWidth variant="default" onClick={onCancel}>Cancel</Button>
    </Stack>
  );
}

function ChallengeShape() {
  return <div aria-hidden="true"><SkeletonText width="85%" /><SkeletonText width="45%" /></div>;
}
