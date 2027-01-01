import { canEditSetupFile } from '../../../../../shared/contracts/householdConfig.mjs';
import { SetupGuide } from './SetupGuide.jsx';
import React, { useState } from 'react';
import DemoReset from './DemoReset.jsx';
import GuardedLink from '../shared/GuardedLink.jsx';
import { Accordion, Alert, Anchor, Badge, Button, Group, MultiSelect, Select, Stack, Switch, TagsInput, Text, TextInput, Title } from '@mantine/core';
import { DaysideAPI } from '../../../lib/api.mjs';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';

const PATH = 'api/v1/admin/setup';
const STATES = {
  on: { label: 'On', color: 'green' },
  off: { label: 'Off', color: 'gray' },
  'by-hand': { label: 'Edited by hand', color: 'blue' },
  unfinished: { label: 'Not finished', color: 'yellow' },
};
// What a new household is likely to want first. Everything else is under More.
const FIRST = ['school', 'fitness', 'piano', 'chess', 'agenda', 'artmode', 'art', 'notifications'];
const DEVICES = ['scales', 'barcode-relay', 'pressure-mats', 'omr-readers', 'vehicles', 'ambient', 'intake', 'device-trust'];

export function groupApps(apps) {
  const byId = new Map(apps.map(app => [app.id, app]));
  const pick = ids => ids.map(id => byId.get(id)).filter(Boolean);
  return [
    ['Start here', pick(FIRST)],
    ['Connected devices', pick(DEVICES)],
    ['More', apps.filter(app => ![...FIRST, ...DEVICES].includes(app.id)).sort((a, b) => a.title.localeCompare(b.title))],
  ].filter(([, list]) => list.length);
}

/** Only the questions on screen are answers. */
export function visibleAnswers(app, answers) {
  const shown = app.questions.filter(question => !question.when || answers[question.when] === true);
  return Object.fromEntries(shown.map(({ id, kind, people }) => {
    if (kind !== 'people-values') return [id, answers[id]];
    const selected = answers[people] ?? [];
    return [id, Object.fromEntries(Object.entries(answers[id] ?? {}).filter(([name]) => selected.includes(name)))];
  }).filter(([, value]) => value !== undefined && value !== null));
}

function Question({ question, answers, people, error, onChange }) {
  const { id, kind, prompt, values, of, purpose } = question;
  const value = answers[id];
  const names = people.filter(person => purpose !== 'authority' || person.adult)
    .map(person => ({ value: person.username, label: person.name }));
  const common = { label: prompt, error };
  if (kind === 'yes-no') return <Switch {...common} checked={value === true} onChange={event => onChange(id, event.currentTarget.checked)} />;
  if (kind === 'choice') return <Select {...common} data={values} value={value ?? null} allowDeselect={false} onChange={next => onChange(id, next)} />;
  if (kind === 'text') return <TextInput {...common} value={value ?? ''} onChange={event => onChange(id, event.currentTarget.value)} />;
  if (kind === 'content') return <TagsInput {...common} description="Press Enter after each one" value={value ?? []} onChange={next => onChange(id, next)} />;
  if (kind === 'person') return <Select {...common} data={names} value={value ?? null} onChange={next => onChange(id, next)} />;
  if (kind === 'people') return <MultiSelect {...common} data={names} value={value ?? []} onChange={next => onChange(id, next)}
    description={purpose === 'authority' ? 'Adults with a birth year in Members' : undefined} />;
  if (kind === 'people-values' && of?.kind === 'choice') return (
    <Stack gap="xs">
      {(answers[question.people] ?? []).map(username => (
        <Select key={username} label={`${prompt} (${people.find(person => person.username === username)?.name ?? username})`}
          error={error} data={of.values} value={value?.[username] ?? null} allowDeselect={false}
          onChange={next => onChange(id, { ...value, [username]: next })} />
      ))}
    </Stack>
  );
  return <Text c="dimmed">{prompt} Change this one in Config.</Text>;
}

function AppForm({ app, people, onSaved }) {
  const [answers, setAnswers] = useState(app.answers);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  if (app.state === 'by-hand') return (
    <Text size="sm">These settings were written or edited outside this page, so it leaves them alone.{' '}
      {canEditSetupFile(app.path)
        ? <>Change them in <Anchor component={GuardedLink} to="/admin/system/config">Config</Anchor>, under {app.path}.</>
        : 'Ask the station operator to edit the existing settings file directly.'}
    </Text>
  );
  const change = (id, value) => setAnswers(current => ({ ...current, [id]: value }));
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await DaysideAPI(`${PATH}/${app.id}`, { revision: app.revision, answers: visibleAnswers(app, answers) }, 'POST');
      onSaved();
    } catch (failure) {
      setError({ field: failure.body?.field, message: failure.body?.error ?? 'These settings were not saved. Try again.' });
    } finally {
      setSaving(false);
    }
  };
  const shown = app.questions.filter(question => !question.when || answers[question.when] === true);
  const placed = shown.some(question => question.id === error?.field);
  return (
    <Stack gap="md">
      {shown.map(question => <Question key={question.id} question={question} answers={answers} people={people}
        error={error?.field === question.id ? error.message : null} onChange={change} />)}
      {error && !placed && <Alert color="red">{error.message}</Alert>}
      <Group><Button onClick={save} loading={saving} disabled={app.state === 'off' && answers[app.optIn] !== true}>Save {app.title}</Button></Group>
    </Stack>
  );
}

export default function AppSetup() {
  const { data, loading, error, reload } = useApiResource(PATH, { dedupe: false, label: 'app-setup' });
  if (loading && !data) return <Text>Loading apps…</Text>;
  if (error || !data?.apps) return <Text>App setup is unavailable.</Text>;
  return (
    <Stack gap="lg" maw={760}>
      <div>
        <Title order={2}>App setup</Title>
        <Anchor component={GuardedLink} to="/">Explore Dayside Station</Anchor>
        <Text c="dimmed">Turn apps on and answer their questions. Add people first, in <Anchor component={GuardedLink} to="/admin/household/members">Members</Anchor>. Any browser can be a screen: <Anchor href="/screen" target="_blank" rel="noopener">open one</Anchor>, even before you connect anything.</Text>
      </div>
      {data.onboarding && <SetupGuide key={data.onboarding.revision} progress={data.onboarding} reload={reload} apps={data.apps} />}
      <Group>
        <Button component={GuardedLink} to="/admin/system/integrations" variant="default">Connect services</Button>
        <Button component={GuardedLink} to="/admin/household/starter-library" variant="default">Browse starter content</Button>
      </Group>
      {data.restartRequired && <Alert color="yellow" role="status">Restart the station to finish applying your changes.</Alert>}
      {groupApps(data.apps).map(([label, apps]) => (
        <section key={label} aria-label={label}>
          <Title order={4} mb="xs">{label}</Title>
          <Accordion variant="separated">
            {apps.map(app => (
              <Accordion.Item key={app.id} value={app.id}>
                <Accordion.Control>
                  <Group justify="space-between" wrap="nowrap" pr="sm">
                    <Text>{app.title}</Text>
                    <Badge variant="light" color={STATES[app.state].color}>{STATES[app.state].label}</Badge>
                  </Group>
                </Accordion.Control>
                <Accordion.Panel><AppForm key={app.revision} app={app} people={data.people} onSaved={reload} /></Accordion.Panel>
              </Accordion.Item>
            ))}
          </Accordion>
        </section>
      ))}
      <DemoReset challenge={data.resetChallenge} />
    </Stack>
  );
}
