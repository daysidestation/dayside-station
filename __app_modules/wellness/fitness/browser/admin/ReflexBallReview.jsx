import React, { useCallback, useEffect, useState } from 'react';
import { Button, Stack, Table, Text } from '@mantine/core';
import { DaysideAPI } from '@/lib/api.mjs';

// Reflex Ball runs the anti-cheat marked unverified (only when its mode is
// `mark`): hidden from every board and history view until a parent verifies
// one here, after which it counts. A read-only list in the admin table style.
const BASE = 'api/v1/fitness/reflex-ball/review';

export default function ReflexBallReview() {
  const [runs, setRuns] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    try {
      const body = await DaysideAPI(BASE);
      setRuns(body?.runs || []);
      setError(null);
    } catch (loadError) {
      setError(loadError.message);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const verify = async (runId) => {
    setBusy(runId);
    try {
      await DaysideAPI(`${BASE}/${encodeURIComponent(runId)}/verify`, {}, 'POST');
      await load();
    } catch (verifyError) {
      setError(verifyError.message);
    } finally {
      setBusy(null);
    }
  };

  if (error) return <Text c="red" size="sm">{`Review unavailable: ${error}`}</Text>;
  if (!runs) return <Text size="sm" c="dimmed">Loading…</Text>;
  if (!runs.length) return <Text size="sm" c="dimmed">No runs waiting for a check.</Text>;
  return (
    <Stack gap="xs">
      <Text size="sm">Runs the anti-cheat held back. Verify one and it counts on the board and in history.</Text>
      <Table striped withTableBorder>
        <Table.Thead>
          <Table.Tr><Table.Th>Player</Table.Th><Table.Th>When</Table.Th><Table.Th>Streak</Table.Th><Table.Th>Why</Table.Th><Table.Th /></Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {runs.map((run) => (
            <Table.Tr key={run.run_id}>
              <Table.Td>{run.user_id}</Table.Td>
              <Table.Td>{new Date(run.started_at).toLocaleString()}</Table.Td>
              <Table.Td>{run.streak}</Table.Td>
              <Table.Td>{(run.reasons || []).map((reason) => <Text key={reason} size="xs">{reason}</Text>)}</Table.Td>
              <Table.Td><Button size="xs" loading={busy === run.run_id} onClick={() => verify(run.run_id)}>Verify</Button></Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Stack>
  );
}
