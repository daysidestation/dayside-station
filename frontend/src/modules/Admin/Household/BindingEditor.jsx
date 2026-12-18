import React, { useState } from 'react';
import { Button, Checkbox, Group, NativeSelect, Stack, Text, Title } from '@mantine/core';

const types = { profileId: 'Profile', floorProfileId: 'Profile floor', requiredEntitlement: 'Entitlement', group: 'Grouped profiles' };
const periodText = period => period ? ' · ' + period.kind + ' ' + period.id : '';
const resourceText = resource => resource ? ' · ' + resource.type + ' ' + (resource.id ?? 'all') : '';
function describe(rule) {
  if (!rule) return 'None';
  if (rule.profiles) return rule.profiles.join(' + ') + ' → ' + rule.use;
  const type = Object.keys(types).find(key => rule[key]);
  return [rule.target.kind, rule.target.id, rule.action, types[type], rule[type]].filter(Boolean).join(' · ')
    + resourceText(rule.resource) + periodText(rule.period);
}

function result(decision) {
  return [decision.effect, decision.reason, decision.profileId && 'Profile ' + decision.profileId,
    ...(decision.requirements ?? []).map(row => row.requiredEntitlement + periodText(row.period)),
    'Rules: ' + (decision.matchedBindingIds?.join(', ') || 'none')].filter(Boolean).join(' · ');
}

function Choice({ label, value, options, onChange, disabled }) {
  return <NativeSelect label={label} value={value ?? ''} disabled={disabled}
    data={[{ value: '', label: 'Choose…' }, ...options]}
    onChange={event => onChange(event.currentTarget.value)} />;
}

const initial = { type: 'profileId', profiles: [] };

export function BindingEditor({ bindings, groupProfiles, catalog, revision, request, publish, reload }) {
  const [draft, setDraft] = useState(initial);
  const [pending, setPending] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  function edit(next) {
    setMessage('');
    setPending(null);
    setDraft(next);
  }
  const update = partial => edit({ ...draft, ...partial });

  async function submit(operation) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    setPending(null);
    try {
      if (operation) {
        const preview = await request({ operation, expectedRevision: revision });
        if (preview.revision !== revision || !preview.digest) throw new Error('Invalid preview');
        setPending(preview);
      } else {
        await publish({ expectedRevision: pending.revision, digest: pending.digest });
        setDraft(initial);
        setMessage('Assignment published.');
        await reload();
      }
    } catch (error) {
      if (error.status === 409) {
        setMessage('The policy or period changed. Review the current assignments before trying again.');
        await reload();
      } else setMessage('Could not apply this assignment. Check your access and the selected rules.');
    } finally {
      setBusy(false);
    }
  }

  if (!catalog) return <Text>Policy assignments unavailable.</Text>;
  const targets = [...catalog.people.map(id => 'person:' + id), ...catalog.roles.map(id => 'role:' + id)];
  const group = draft.type === 'group';
  const gated = draft.type === 'requiredEntitlement';
  const definition = catalog.entitlements.find(row => row.capabilityId === draft.value);
  const period = definition?.periods[draft.period];
  const ready = group ? draft.profiles.length >= 2 && draft.use : draft.target && draft.action && draft.value && (!gated || period);

  function stage() {
    if (group) return submit({ kind: 'add', group: { profiles: draft.profiles, use: draft.use } });
    const [kind, targetId] = draft.target.split(':');
    const id = draft.original?.id ?? 'rule.' + crypto.getRandomValues(new Uint32Array(4)).join('.');
    const binding = { id, action: draft.action, target: { kind, id: targetId }, [draft.type]: draft.value,
      ...(draft.original?.resource && { resource: draft.original.resource }), ...(gated && { period }) };
    return submit({ kind: draft.original ? 'replace' : 'add', bindingId: id, binding });
  }

  return <Stack component="section" aria-label="Policy assignments" gap="sm">
    <Title order={3}>Policy assignments · revision {revision}</Title>
    {!bindings.length && !groupProfiles.length && <Text>No assignments configured.</Text>}
    {bindings.map(rule => <Group key={rule.id}>
      <Text>{rule.id} · {describe(rule)}</Text>
      {rule.profileId && targets.includes(rule.target.kind + ':' + rule.target.id) &&
        <Button disabled={busy} variant="subtle" onClick={() => edit({ ...initial, original: rule,
          action: rule.action, target: rule.target.kind + ':' + rule.target.id, value: rule.profileId })}>Edit {rule.id}</Button>}
      <Button disabled={busy} size="xs" variant="light"
        onClick={() => submit({ kind: 'remove', bindingId: rule.id })}>Preview removal of {rule.id}</Button>
    </Group>)}
    {groupProfiles.map(rule => <Text key={rule.id}>{describe(rule)}</Text>)}
    <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0 }}>
      <Stack gap="sm">
        <Group align="end">
          <Choice label="Assignment type" value={draft.type} disabled={!!draft.original}
            options={Object.entries(types).map(([value, label]) => ({ value, label }))}
            onChange={type => edit({ ...initial, type: type || initial.type })} />
          {draft.original && <Button variant="subtle" onClick={() => edit(initial)}>Cancel edit</Button>}
        </Group>
        {group ? <>
          <Text>Combine at least two profiles</Text>
          <Group>{catalog.profiles.map(id => <Checkbox key={id} label={id} checked={draft.profiles.includes(id)}
            onChange={event => update({ profiles: event.currentTarget.checked
              ? [...draft.profiles, id] : draft.profiles.filter(value => value !== id) })} />)}</Group>
          <Choice label="Combined profile" value={draft.use} options={catalog.profiles} onChange={use => update({ use })} />
        </> : <Group align="end">
          <Choice label="Action" value={draft.action} options={catalog.actions} disabled={!!draft.original} onChange={action => update({ action })} />
          <Choice label="Target" value={draft.target} options={targets} disabled={!!draft.original} onChange={target => update({ target })} />
          {gated ? <>
            <Choice label="Entitlement" value={draft.value}
              options={catalog.entitlements.map(row => ({ value: row.capabilityId, label: row.capabilityId + ' · ' + row.failurePosture }))}
              onChange={value => update({ value, period: '' })} />
            <Choice label="Period" value={draft.period} options={(definition?.periods ?? []).map((row, index) =>
              ({ value: String(index), label: row.kind + ' ' + row.id }))} onChange={period => update({ period })} />
            {definition && !definition.periods.length && <Text>No active periods for this entitlement.</Text>}
          </> : <Choice label={types[draft.type]} value={draft.value} options={catalog.profiles} onChange={value => update({ value })} />}
        </Group>}
        <Group><Button disabled={!ready || busy} onClick={stage}>Preview assignment</Button></Group>
      </Stack>
    </fieldset>
    {pending && <Stack gap="xs">
      <Text fw={600}>Review changes to revision {pending.revision}</Text>
      <Text>Before: {describe(pending.diff.before)}</Text>
      <Text>After: {describe(pending.diff.after)}</Text>
      {pending.decisions.map((row, index) => <Stack key={index} gap={0}>
        <Text fw={500}>{row.personId ?? 'Everyone together'} · {row.action}{resourceText(row.resource)}</Text>
        <Text>Before: {result(row.before)}</Text>
        <Text>After: {result(row.after)}</Text>
      </Stack>)}
      <Group>
        <Button disabled={busy} onClick={() => submit()}>Publish assignment</Button>
        <Button variant="subtle" onClick={() => setPending(null)}>Cancel</Button>
      </Group>
    </Stack>}
    {message && <Text role="status">{message}</Text>}
  </Stack>;
}
