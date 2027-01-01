import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { TableShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import React, { useCallback, useEffect, useState } from 'react';
import { Button, Group, Stack, Table, Text, Title } from '@mantine/core';
import { DaysideAPI } from '@/lib/api.mjs';

// Reflex Ball review for a grown-up, in the admin table style:
// - runs the anti-cheat held back (hidden from every board and history view):
//   Verify one and it counts; Void one and it never does;
// - each player's standing best: Void one a grown-up knows is wrong (it leaves
//   the board and the next best takes its place).
const BASE = 'api/v1/fitness/reflex-ball/review';

export default function ReflexBallReview() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    try {
      const body = await DaysideAPI(BASE);
      setData({ runs: body?.runs || [], bests: body?.bests || [] });
      setError(null);
    } catch (loadError) {
      setError(loadError.message);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const act = async (runId, action) => {
    setBusy(`${runId}:${action}`);
    try {
      await DaysideAPI(`${BASE}/${encodeURIComponent(runId)}/${action}`, {}, 'POST');
      await load();
    } catch (actionError) {
      setError(actionError.message);
    } finally {
      setBusy(null);
    }
  };
  const button = (runId, action, label, color) => (
    <Button size="xs" color={color} variant={color ? 'light' : 'filled'} loading={busy === `${runId}:${action}`} onClick={() => act(runId, action)}>{label}</Button>
  );

  if (error) return <Text c="red" size="sm">{`Review unavailable: ${error}`}</Text>;
  if (!data) return <DataSlot componentId="ReflexBallReview" regionId="content" name="runs" outcome="loading"
    placeholder={ReflexBallReviewShape} role="status" aria-label="Loading runs" />;
  const { runs, bests } = data;
  return (
    <Stack gap="md">
      <Stack gap="xs">
        <Title order={5}>Held back</Title>
        {!runs.length && <Text size="sm" c="dimmed">No runs waiting for a check.</Text>}
        {!!runs.length && (
          <>
            <Text size="sm">Runs the anti-cheat held back. Verify one and it counts on the board and in history; void one and it never does.</Text>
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
                    <Table.Td><Group gap="xs" wrap="nowrap">{button(run.run_id, 'verify', 'Verify')}{button(run.run_id, 'void', 'Void', 'red')}</Group></Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </>
        )}
      </Stack>
      <Stack gap="xs">
        <Title order={5}>Bests</Title>
        {!bests.length && <Text size="sm" c="dimmed">No bests yet.</Text>}
        {!!bests.length && (
          <Table striped withTableBorder>
            <Table.Thead>
              <Table.Tr><Table.Th>Player</Table.Th><Table.Th>When</Table.Th><Table.Th>Streak</Table.Th><Table.Th /></Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {bests.map((run) => (
                <Table.Tr key={run.run_id}>
                  <Table.Td>{run.user_id}</Table.Td>
                  <Table.Td>{new Date(run.started_at).toLocaleString()}</Table.Td>
                  <Table.Td>{run.streak}</Table.Td>
                  <Table.Td>{button(run.run_id, 'void', 'Void', 'red')}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
    </Stack>
  );
}

function ReflexBallReviewShape() {
  return <TableShape count={5} columns={['25%', '30%', '25%', '20%']} />;
}
