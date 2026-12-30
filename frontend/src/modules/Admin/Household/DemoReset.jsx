import { useState } from 'react';
import { Alert, Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { DaysideAPI } from '../../../lib/api.mjs';

export default function DemoReset({ challenge }) {
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  if (!challenge) return null;

  async function reset() {
    if (busy || confirmation !== 'RESET DEMO') return;
    setBusy(true);
    setProblem('');
    try {
      await DaysideAPI('api/v1/admin/director/reset', { challenge, confirmation }, 'POST');
    } catch {
      setProblem('Reset could not be confirmed. Reload to check the station before trying again.');
      setBusy(false);
      return;
    }
    for (let attempt = 0; attempt < 90; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      try {
        const response = await fetch('/api/v1/auth/setup-status', { cache: 'no-store', signal: AbortSignal.timeout(3000) });
        if (response.ok && (await response.json()).newHousehold === true) {
          sessionStorage.clear();
          localStorage.clear();
          window.location.replace('/setup');
          return;
        }
      } catch { /* The server is restarting. */ }
    }
    setProblem('Setup has not returned yet. Check the demo server log before continuing.');
  }

  if (!open) return <Group><Button variant="outline" color="red" onClick={() => setOpen(true)}>Reset demo station</Button></Group>;
  return <Alert color="red" title="Erase this demo station?">
    <Stack>
      <Text>This permanently deletes every person, sign-in, setting, activity, installed pack and media file on this demo. Docker stays in place. You will need a new setup code from the server.</Text>
      <TextInput label="Type RESET DEMO to confirm" autoComplete="off" disabled={busy} value={confirmation}
        onChange={event => setConfirmation(event.currentTarget.value)} />
      {problem && <Text role="alert">{problem}</Text>}
      {busy && !problem && <Text role="status">Waiting for fresh setup…</Text>}
      <Group>
        <Button color="red" disabled={busy || confirmation !== 'RESET DEMO'} onClick={reset}>Erase everything and start over</Button>
        <Button variant="default" disabled={busy} onClick={() => { setOpen(false); setConfirmation(''); setProblem(''); }}>Cancel</Button>
      </Group>
    </Stack>
  </Alert>;
}
