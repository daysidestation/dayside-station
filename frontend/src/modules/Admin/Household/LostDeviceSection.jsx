import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Group, Stack, Text } from '@mantine/core';
import { SectionCard } from '../../../lib/ui/cards.jsx';
import { ConfirmModal } from '../../../lib/ui/ConfirmModal.jsx';
import { DaysideAPI } from '../../../lib/api.mjs';
import { useRefreshableRead } from '../../../lib/hooks/useRefreshableRead.js';

const base = deviceId => `/api/v1/device-trust/devices/${encodeURIComponent(deviceId)}`;

/** Lock somebody's own phone out of the household, until it is found (devices/ownership.md). */
export default function LostDeviceSection({ deviceId }) {
  const [lost, setLost] = useState(null); // { mark } once known
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);

  const read = useCallback(async (isCurrent, signal) => {
    const answer = await DaysideAPI(`${base(deviceId)}/keys`, {}, 'GET', { signal }).catch(() => null);
    if (isCurrent()) setLost(answer && { mark: answer.lost ?? null });
  }, [deviceId]);
  const { reload } = useRefreshableRead(read);
  useEffect(() => { setLost(null); setError(false); reload(); }, [reload]);

  const mark = async value => {
    setSaving(true);
    setError(false);
    try {
      const answer = await DaysideAPI(`${base(deviceId)}/lost`, { lost: value }, 'PUT');
      setLost({ mark: answer.lost });
      setAsking(false);
    } catch {
      setAsking(false);
      setError(true);
    } finally {
      setSaving(false);
    }
  };

  if (!lost) return null;
  return (
    <SectionCard variant="form" title="Lost phone">
      <Stack gap="xs">
        {lost.mark
          ? <Text>Locked out since {new Date(lost.mark.at).toLocaleString()}.</Text>
          : <Text size="sm" c="dimmed">Signs this phone out and stops everything it can do here.</Text>}
        {error && <Alert color="red" role="alert">That was not saved. Try again.</Alert>}
        <Group>
          {lost.mark
            ? <Button variant="light" loading={saving} onClick={() => mark(false)}>I found it</Button>
            : <Button color="red" variant="light" onClick={() => setAsking(true)}>Mark as lost</Button>}
        </Group>
      </Stack>
      <ConfirmModal opened={asking} onClose={() => setAsking(false)} onConfirm={() => mark(true)} loading={saving}
        title="Mark this phone as lost?" confirmLabel="Mark as lost"
        message="It will be signed out and refused everywhere until you say you found it." />
    </SectionCard>
  );
}
