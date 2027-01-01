import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { dataOutcome } from '#frontend/lib/ui/dataOutcome.js';
import { Skeleton, SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';
import './HealthCoachConfigTab.scss';
// Health Coach Admin goals and program configuration.

import React, { useRef, useState, useSyncExternalStore } from 'react';
import { onResourceSessionChange, resourceSession } from '#frontend/lib/resourceSession.js';
import {
  Input, Stack, Paper, Text, Group, Button, NumberInput, TextInput, Select, Alert,
  TagsInput,
} from '@mantine/core';
import { IconDeviceFloppy, IconAlertCircle } from '@tabler/icons-react';
import { accessDenied, useApiResource } from "../../../../../../frontend/src/lib/hooks/useApiResource.js";
import { DaysideAPI } from "../../../../../../frontend/src/lib/api.mjs";
import { fromPounds, toPounds, massLabel, massUnit } from "../../../portable/contracts/health/mass.mjs";

function GoalFieldShape() {
  return <div aria-hidden="true">
    <Input.Label component="div"><SkeletonText width="16ch" /></Input.Label>
    <Skeleton height="var(--input-height-sm, 2.25rem)" />
  </div>;
}

// Mantine sets --button-height-xs on its buttons. Share the scaled height with the shapes.
const actionHeight = 'var(--button-height-xs, calc(1.875rem * var(--mantine-scale)))';
const DEFAULT_GOALS = { weight: {}, nutrition: {} };
const DEFAULT_PROGRAM = { program: null };

function HealthCoachConfigTab({ userId }) {
  const generation = useSyncExternalStore(onResourceSessionChange, resourceSession);
  if (!userId) return <Text c="dimmed" p="md">Select a user to configure</Text>;
  const base = `/api/v1/admin/health-coach/members/${encodeURIComponent(userId)}/config`;
  return (
    <Stack key={JSON.stringify([generation, userId])} gap="md">
      <ConfigDocument path={`${base}/goals`} label="User goals" fallback={DEFAULT_GOALS} Form={GoalsForm} Shape={GoalsShape} />
      <ConfigDocument path={`${base}/program-state`} label="Program state" fallback={DEFAULT_PROGRAM} Form={ProgramForm} Shape={ProgramShape} />
    </Stack>
  );
}

function ConfigDocument({ path, label, fallback, Form, Shape }) {
  const { data, loading, error, reload } = useApiResource(path);
  const missing = error?.status === 404 && error?.body?.code === 'NOT_FOUND';
  const parsed = missing ? fallback : data?.parsed;
  const valid = parsed != null && typeof parsed === 'object' && !Array.isArray(parsed);
  // The keyed draft owns its edits, even if the next read clears a NOT_FOUND
  // error or supplies a malformed document. A refusal must retire it immediately.
  const [confirmed, setConfirmed] = useState(null);
  const accepted = !loading && (!error || missing) && valid;
  const initial = accessDenied(error) ? null : accepted ? parsed : confirmed;
  if (initial !== confirmed) setConfirmed(initial);
  const outcome = dataOutcome({ data: initial, loading, error: error || !loading });
  const problem = error ? error.message : 'The file does not contain a configuration object.';
  return <DataSlot componentId="ConfigDocument" regionId="content"
    name={label}
    refused={outcome === 'failed' ? <>
      <span>{label} failed to load</span>
      {problem && <details><summary>Details</summary>{problem}</details>}
      <Button size="xs" onClick={reload}>Retry</Button>
    </> : null}
    className="coach-config__document" outcome={outcome} placeholder={Shape} onRetry={reload}
    refreshing={Boolean(initial && loading)} refreshFailed={Boolean(initial && !loading && !accepted)}
    role={outcome === 'loading' ? 'status' : undefined}
    aria-label={outcome === 'loading' ? 'Loading configuration' : undefined}>
    <DocumentDraft path={path} initial={initial} Form={Form} />
  </DataSlot>;
}

function DocumentDraft({ path, initial, Form }) {
  const [generation] = useState(resourceSession);
  const [draft, setDraft] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const pending = useRef(false);

  async function save(next = draft) {
    // The session can change before React removes the previous save button.
    if (pending.current || resourceSession() !== generation) return;
    pending.current = true;
    setSaving(true);
    setError(null);
    try {
      await DaysideAPI(path, { parsed: next }, 'PUT');
      setSaved(next);
      // A clear proposes a different document. Only replace the live draft
      // if the operator has made no further edits since sending it.
      setDraft(current => current === draft ? next : current);
    } catch (err) {
      setError(err);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return <div>
    {error && <Alert color="red" icon={<IconAlertCircle size={16} />} withCloseButton onClose={() => setError(null)}>
      {error.message || 'Failed to save'}
    </Alert>}
    <Form draft={draft} setDraft={setDraft} dirty={draft !== saved} saving={saving} save={save} />
  </div>;
}

function GoalsForm({ draft: goals, setDraft, dirty, saving, save }) {
  const context = useApiResource('api/v1/health/context', { swr: true });
  // A null response can itself be cached. Its retry is still a cold wait for the field.
  const loading = context.loading || context.revalidating;
  const outcome = dataOutcome({ data: context.data, loading, error: context.error || !loading });
  const unit = massUnit(context.data?.units?.mass);
  function updateGoals(path, value) {
    const [group, key] = path.split('.');
    setDraft(previous => ({ ...previous, [group]: { ...previous[group], [key]: value } }));
  }
  return (
    <Paper p="md">
      <Group justify="space-between" mb="md">
        <Text size="sm" fw={600} tt="uppercase" c="dimmed" ff="var(--ds-font-mono)">
          User Goals
        </Text>
        <Button
          size="xs" h={actionHeight}
          leftSection={<IconDeviceFloppy size={14} />}
          disabled={!dirty || saving}
          loading={saving}
          onClick={() => save()}
        >
          Save Goals
        </Button>
      </Group>

      <Stack gap="sm">
        <DataSlot componentId="GoalsForm" regionId="weight" name="weight unit" className="coach-config__weight"
          outcome={outcome} placeholder={GoalFieldShape} onRetry={context.reload}
          refreshing={Boolean(context.data && context.revalidating)} refreshFailed={Boolean(context.data && context.error)}>
          <NumberInput
            label={`Weight target (${massLabel(unit, { plural: true })})`}
            value={goals?.weight?.target_lbs ? Math.round(fromPounds(Number(goals.weight.target_lbs), unit) * 10) / 10 : ''}
            onChange={(v) => updateGoals('weight.target_lbs', v === '' || v == null ? v : (unit === 'lb' ? v : Math.round(toPounds(Number(v), unit) * 100) / 100))}
            decimalScale={1}
            min={Math.round(fromPounds(50, unit))}
            max={Math.round(fromPounds(500, unit))}
          />
        </DataSlot>
        <NumberInput
          label="Daily calorie target"
          value={goals?.nutrition?.daily_calories || ''}
          onChange={(v) => updateGoals('nutrition.daily_calories', v)}
          min={500}
          max={10000}
          step={50}
        />
        <NumberInput
          label="Daily protein target (g)"
          value={goals?.nutrition?.daily_protein ?? ''}
          onChange={(v) => updateGoals('nutrition.daily_protein', v)}
          min={0}
          max={500}
        />
        <NumberInput
          label="Daily carbs target (g)"
          value={goals?.nutrition?.daily_carbs ?? ''}
          onChange={(v) => updateGoals('nutrition.daily_carbs', v)}
          min={0}
          max={1000}
        />
        <NumberInput
          label="Daily fat target (g)"
          value={goals?.nutrition?.daily_fat ?? ''}
          onChange={(v) => updateGoals('nutrition.daily_fat', v)}
          min={0}
          max={500}
        />
      </Stack>
    </Paper>
  );
}

function ProgramForm({ draft: programState, setDraft, dirty, saving, save }) {
  function updateProgram(key, value) {
    setDraft(previous => ({ ...previous, program: { ...previous.program, [key]: value } }));
  }
  return (
    <Paper p="md">
      <Group justify="space-between" mb="md">
        <Text size="sm" fw={600} tt="uppercase" c="dimmed" ff="var(--ds-font-mono)">
          Program State
        </Text>
        <Group gap="xs">
          <Button size="xs" h={actionHeight} variant="light" color="red" disabled={saving} onClick={() => save({ ...programState, program: null })}>
            Clear Program
          </Button>
          <Button
            size="xs" h={actionHeight}
            leftSection={<IconDeviceFloppy size={14} />}
            disabled={!dirty || saving}
            loading={saving}
            onClick={() => save()}
          >
            Save
          </Button>
        </Group>
      </Group>

      {!programState?.program ? (
        <Text c="dimmed" size="sm">No active program (ad-hoc mode)</Text>
      ) : (
        <Stack gap="sm">
          <TextInput
            label="Program ID"
            value={programState.program.id || ''}
            onChange={(e) => updateProgram('id', e.target.value)}
            placeholder="e.g., p90x"
          />
          <TextInput
            label="Content source"
            value={programState.program.content_source || ''}
            onChange={(e) => updateProgram('content_source', e.target.value)}
            placeholder="e.g., plex:12345"
          />
          <Group grow>
            <NumberInput
              label="Current day"
              value={programState.program.current_day || ''}
              onChange={(v) => updateProgram('current_day', v)}
              min={1}
            />
            <NumberInput
              label="Total days"
              value={programState.program.total_days || ''}
              onChange={(v) => updateProgram('total_days', v)}
              min={1}
            />
          </Group>
          <Select
            label="Status"
            value={programState.program.status || 'active'}
            onChange={(v) => updateProgram('status', v)}
            data={[
              { value: 'active', label: 'Active' },
              { value: 'paused', label: 'Paused' },
              { value: 'completed', label: 'Completed' },
              { value: 'abandoned', label: 'Abandoned' },
            ]}
          />
          <TextInput
            label="Started"
            value={programState.program.started || ''}
            onChange={(e) => updateProgram('started', e.target.value)}
            placeholder="YYYY-MM-DD"
          />
          <TagsInput
            label="Rest days"
            value={programState.program.rest_days || []}
            onChange={(v) => updateProgram('rest_days', v)}
            placeholder="e.g., sunday"
          />
        </Stack>
      )}
    </Paper>
  );
}

export default HealthCoachConfigTab;

function GoalsShape() {
  return <Paper p="md" aria-hidden="true">
    <Group justify="space-between" mb="md">
      <div><SkeletonText width="10ch" /></div>
      <Skeleton width="8em" height={actionHeight} />
    </Group>
    <Stack gap="sm">
      <div className="coach-config__weight"><GoalFieldShape /></div>
      {[0, 1, 2, 3].map(i => <GoalFieldShape key={i} />)}
    </Stack>
  </Paper>;
}

function ProgramShape() {
  return <Paper p="md" aria-hidden="true">
    <Group justify="space-between" mb="md">
      <div><SkeletonText width="12ch" /></div>
      <Skeleton width="13em" height={actionHeight} />
    </Group>
    <Text size="sm"><SkeletonText width="70%" /></Text>
  </Paper>;
}
