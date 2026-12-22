import React, { useEffect, useRef, useState } from 'react';
import { Alert, Badge, Button, Group, Paper, Select, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { daysideApiResponse } from '../../../lib/api.mjs';

const subjectKey = ({ kind, id }) => JSON.stringify([kind, id]);
const resourceKey = ({ type, id }) => JSON.stringify([type, id]);
const resourceLabel = ({ type, id, label }) => (label && label !== id ? label + ' · ' : '') + type + ' · ' + id;
const conditionLabels = {
  session: 'Current sign-in session', device: 'Current device proof', service: 'Current service credential proof',
  approval: 'Approval', strong_sign_in: 'Strong sign-in', verified_resource: 'Verified resource',
};
const reasonLabels = {
  granted: 'Granted', forbidden: 'No effective permission', explicit_denial: 'Explicit restriction',
  unauthenticated: 'Current invocation proof required', invalid_caller: 'Caller is ineligible for this operation',
  approval_required: 'Approval required', strong_sign_in_required: 'Strong sign-in required',
  foreign_resource: 'Resource unavailable', store_unreadable: 'Policy unavailable',
};
const reasonLabel = decision => reasonLabels[decision.reason] ?? decision.reason;
const unmetLabels = decision => (decision.unmetConditions ?? []).map(condition => conditionLabels[condition] ?? condition);

export function DecisionSummary({ decision }) {
  const effective = decision.effective;
  if (!effective?.sources) return <>{decision.access ?? decision.effect}</>;
  // The grant is in place. The service picks the record, so only a live request can check it.
  if (decision.effect === 'allow' && decision.access === 'conditional' && effective.reason === 'foreign_resource') {
    return <Stack gap={2}>
      <Text size="sm" fw={600}>Allowed when signed in</Text>
      <Text size="xs">The service checks each request</Text>
    </Stack>;
  }
  return <Stack gap={2}>
    <Text size="sm" fw={600}>{decision.access === 'unavailable' ? 'Unavailable · ' : effective.conditional ? 'Conditional · ' : ''}{effective.effect}</Text>
    <Text size="xs">{reasonLabel(effective)}</Text>
    {unmetLabels(effective).map(condition => <Text key={condition} size="xs" c="dimmed">{condition}</Text>)}
  </Stack>;
}

function Details({ title, entries }) {
  return <Stack gap={4}>
    <Text fw={600} size="sm">{title}</Text>
    {entries.length ? entries.map((entry, index) => <Text key={index} size="sm" style={{ overflowWrap: 'anywhere' }}>{entry}</Text>)
      : <Text size="sm" c="dimmed">None</Text>}
  </Stack>;
}

function Decision({ result }) {
  const ancestry = new Map((result.roleSources ?? []).map(row => [row.id, row]));
  const sources = (result.sources ?? []).map(id => {
    const role = ancestry.get(id);
    if (!role) return id;
    const origin = role.source.kind === 'membership' ? 'Membership' : role.source.groupId ? 'Group ' + role.source.groupId : 'Direct assignment';
    return id + ' · ' + origin + ' · ' + role.paths.map(path => path.join(' → ')).join(', ');
  });
  return <Paper withBorder p="md" radius="md">
    <Stack gap="md">
      <Group justify="space-between" align="flex-start">
        <Stack gap={4}>
          <Group gap="xs">
            <Badge color={result.conditional ? 'yellow' : result.effect === 'allow' ? 'green' : 'red'} size="lg">
              {result.conditional ? 'Conditional' : result.effect}
            </Badge>
            {result.conditional && <Text size="sm">Decision: {result.effect}</Text>}
          </Group>
          <Text>{reasonLabel(result)}</Text>
        </Stack>
        <Text size="sm" c="dimmed">Policy revision {result.policyRevision}</Text>
      </Group>
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <Details title="Matching grant IDs and role ancestry" entries={sources} />
        <Details title="Exceptions" entries={(result.exceptions ?? []).map(row => row.id + ' · ' + row.effect)} />
        <Details title="Mandatory limits" entries={(result.mandatoryLimits ?? []).map(row => row.id + ' · ' + row.effect)} />
        <Details title="Unmet proof and conditions" entries={unmetLabels(result)} />
      </SimpleGrid>
    </Stack>
  </Paper>;
}

export default function EffectiveAccess({ data, onRefresh }) {
  return <ScopedEffectiveAccess key={JSON.stringify([data.householdId, data.revision])} data={data} onRefresh={onRefresh} />;
}

function ScopedEffectiveAccess({ data, onRefresh }) {
  const subjects = data.effectiveSubjects ?? [];
  const [principal, setPrincipal] = useState(null);
  const [actionId, setActionId] = useState(null);
  const [targetId, setTargetId] = useState(null);
  const [requestState, setState] = useState(null);
  const generation = useRef(0);
  const subject = subjects.find(row => subjectKey(row) === principal) ?? subjects[0];
  const action = subject?.actions.find(row => row.id === actionId) ?? subject?.actions[0];
  const target = action?.resources.find(row => resourceKey(row) === targetId) ?? action?.resources[0];

  const selection = JSON.stringify([subject && subjectKey(subject), action?.id, target && resourceKey(target)]);
  const currentSelection = useRef(selection);
  if (currentSelection.current !== selection) {
    currentSelection.current = selection;
    generation.current += 1;
  }
  useEffect(() => () => { generation.current += 1; }, []);
  const state = requestState?.selection === selection && requestState.generation === generation.current ? requestState : null;

  function invalidate() {
    generation.current += 1;
    setState(null);
  }

  async function explain() {
    if (!subject || !action || !target) return;
    const id = ++generation.current;
    setState({ loading: true, selection, generation: id });
    let requestId;
    try {
      const response = await daysideApiResponse('api/v1/admin/access/effective', { method: 'POST', data: {
        subject: { kind: subject.kind, id: subject.id }, action: action.id,
        resource: { type: target.type, id: target.id, householdId: data.householdId }, revision: data.revision,
      } });
      requestId = response.headers.get('X-Request-Id');
      const result = response.ok ? await response.json() : null;
      if (generation.current !== id || currentSelection.current !== selection) return;
      setState(response.ok && result?.policyRevision === data.revision
        ? { result, requestId, selection, generation: id } : { error: response.ok ? 409 : response.status, requestId, selection, generation: id });
    } catch {
      if (generation.current === id && currentSelection.current === selection) setState({ error: 503, requestId, selection, generation: id });
    }
  }

  return <Paper p="md" withBorder radius="md">
    <Stack gap="md">
      <Title order={3}>Effective access</Title>
      <Text size="sm" c="dimmed">Choose a principal, permission and verified resource to review applicable access without running the operation.</Text>
      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        <Select label="Principal" searchable allowDeselect={false} value={subject ? subjectKey(subject) : null}
          data={subjects.map(row => ({ value: subjectKey(row), label: row.label + ' · ' + row.kind }))}
          onChange={value => { invalidate(); setPrincipal(value); setActionId(null); setTargetId(null); }} />
        <Select label="Permission" searchable allowDeselect={false} value={action?.id ?? null}
          data={(subject?.actions ?? []).map(row => ({ value: row.id, label: row.id }))}
          onChange={value => { invalidate(); setActionId(value); setTargetId(null); }} />
        <Select label="Resource" searchable allowDeselect={false} value={target ? resourceKey(target) : null}
          data={(action?.resources ?? []).map(row => ({ value: resourceKey(row), label: resourceLabel(row) }))}
          onChange={value => { invalidate(); setTargetId(value); }} />
      </SimpleGrid>
      {!target && <Text role="status" c="dimmed">No verified resources for this selection.</Text>}
      <Group><Button disabled={!target || state?.loading} onClick={explain}>Explain access</Button></Group>
      {state?.loading && <Text role="status">Reviewing access…</Text>}
      {state?.error && <Alert color="red" role="alert">
        <Stack gap="xs">
          <Text>{state.error === 409 ? 'The policy or resources changed. Refresh and review access again.'
            : state.error === 403 ? 'Access denied or the selection is no longer available.' : 'Access review unavailable.'}</Text>
          {state.error === 409 && onRefresh && <Group><Button variant="light" onClick={() => { invalidate(); onRefresh(); }}>Refresh policy</Button></Group>}
        </Stack>
      </Alert>}
      {state?.result && <Decision result={state.result} />}
      {state?.requestId && <Text size="sm" c="dimmed">Support reference {state.requestId}</Text>}
    </Stack>
  </Paper>;
}
