import { ListShape } from '../../../lib/ui/LoadingLayouts.jsx';
import React, { useContext, useState } from 'react';
import { Alert, Collapse, Group, Paper, Stack, Switch, Text, UnstyledButton } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { DaysideAPI } from '../../../lib/api.mjs';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';
import { ErrorState, LoadingState } from '../../../lib/ui/states.jsx';
import { ConfirmModal } from '../../../lib/ui/ConfirmModal.jsx';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';

const PATH = 'api/v1/admin/features';

const day = iso => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export function groupFeatures(features) {
  const groups = new Map();
  for (const feature of features) groups.set(feature.group, [...groups.get(feature.group) ?? [], feature]);
  return [...groups];
}

export const whatHappens = ({ jobs, note }) => [
  'It stops for everyone right away, on every screen and phone.',
  jobs.length > 0 && 'Its reminders and scheduled jobs stop too.',
  'Nothing is deleted, but devices cannot save to it while it is off.',
  note,
].filter(Boolean).join(' ');

function Covered({ label, values }) {
  if (!values.length) return null;
  return (
    <Group align="flex-start" wrap="nowrap" gap="md">
      <Text size="xs" c="dimmed" w={110} style={{ flexShrink: 0 }}>{label}</Text>
      <Text size="xs" ff="var(--ds-font-mono)" style={{ overflowWrap: 'anywhere' }}>{values.join(', ')}</Text>
    </Group>
  );
}

function FeatureRow({ feature, busy, onSwitch }) {
  const [open, setOpen] = useState(false);
  const { title, description, on, since, usedBy } = feature;
  return (
    <div style={{ borderTop: '1px solid var(--ds-border)' }}>
      <Group wrap="nowrap" gap="md" px="md" mih={56}>
        <UnstyledButton onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`What ${title} covers`} py="xs" style={{ flex: 1, minWidth: 0 }}>
          <Group wrap="nowrap" gap="sm">
            <IconChevronRight size={16} style={{ flexShrink: 0, transform: open ? 'rotate(90deg)' : 'none' }} />
            <div style={{ minWidth: 0 }}>
              <Text size="sm" fw={500} c={on ? undefined : 'dimmed'}>{title}</Text>
              <Text size="xs" c="dimmed">{description}</Text>
            </div>
          </Group>
        </UnstyledButton>
        {!on && since && <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>Off since {day(since)}</Text>}
        <Switch size="md" checked={on} disabled={busy} aria-label={title} onChange={event => onSwitch(feature, event.currentTarget.checked)} />
      </Group>
      <Collapse in={open}>
        <Stack gap={6} pl={44} pr="md" pb="md">
          <Covered label="Also affects" values={usedBy} />
          <Covered label="Pages" values={[...feature.pages, ...feature.screenApps.map(id => `/app/${id}`), ...feature.admin]} />
          <Covered label="API" values={feature.api.map(path => `/api/v1/${path}`)} />
          <Covered label="Scheduled jobs" values={feature.jobs} />
          <Covered label="Permissions" values={feature.permissions} />
        </Stack>
      </Collapse>
    </div>
  );
}

export default function FeaturesIndex() {
  const { data, loading, error, reload } = useApiResource(PATH, { dedupe: false, label: 'features' });
  const auth = useContext(PublicAuthContext);
  const [turningOff, setTurningOff] = useState(null);
  const [saving, setSaving] = useState(null);
  const [failure, setFailure] = useState(null);

  if (loading && !data) return <LoadingState componentId="FeaturesIndex" regionId="list"
    placeholder={FeaturesIndexListShape} label="features" />;
  if (!data?.features) return <ErrorState label="Features" error={error} onRetry={reload} />;

  const save = async (feature, on) => {
    setSaving(feature.id);
    setFailure(null);
    try {
      await DaysideAPI(`${PATH}/${feature.id}`, { on }, 'PUT');
      await Promise.all([reload(), auth?.reload?.()]);
    } catch (refusal) {
      setFailure(refusal.body?.error ?? `${feature.title} was not changed. Try again.`);
    } finally {
      setSaving(null);
      setTurningOff(null);
    }
  };
  const onSwitch = (feature, on) => (on ? save(feature, true) : setTurningOff(feature));

  return (
    <Stack gap="lg" maw={760}>
      <div>
        <Group className="ds-page-header"><span className="ds-page-title">Features</span></Group>
        <Text size="sm" c="dimmed">Turn an app off for the whole household. Who may use it stays as it is, for when it comes back on.</Text>
      </div>
      {failure && <Alert color="red" role="alert" withCloseButton onClose={() => setFailure(null)}>{failure}</Alert>}
      {groupFeatures(data.features).map(([group, features]) => (
        <section key={group} aria-label={group}>
          <Text size="xs" fw={600} c="dimmed" tt="uppercase" mb={6}>{group}</Text>
          <Paper withBorder style={{ overflow: 'hidden', borderTop: 'none' }}>
            {features.map(feature => <FeatureRow key={feature.id} feature={feature} busy={saving !== null} onSwitch={onSwitch} />)}
          </Paper>
        </section>
      ))}
      <ConfirmModal
        opened={turningOff !== null}
        onClose={() => setTurningOff(null)}
        onConfirm={() => save(turningOff, false)}
        loading={saving !== null}
        title={turningOff ? `Turn off ${turningOff.title}?` : ''}
        message={turningOff ? whatHappens(turningOff) : null}
        impact={turningOff?.usedBy.length ? `Also affects: ${turningOff.usedBy.join(', ')}.` : undefined}
        confirmLabel="Turn off"
      />
    </Stack>
  );
}

function FeaturesIndexListShape() {
  return <ListShape count={6} trailing detail />;
}
