import React from 'react';
import { Anchor, Avatar, Button, Group, Stack, Text, Title } from '@mantine/core';
import { Link } from 'react-router-dom';
import { useApiResource } from '../../lib/hooks/useApiResource.js';
import { isUnder } from '../../modules/Features/FeatureOff.jsx';

const destinations = {
  members: '/admin/household/members',
  screens: '/admin/household/screens',
  integrations: '/admin/system/integrations',
  setup: '/admin/household/setup',
};

function useSection(path, enabled, field) {
  const resource = useApiResource(path, { enabled, dedupe: false, clearDataOnError: true, resetOnDisable: true });
  if (!enabled) return null;
  const items = resource.data?.[field];
  return { ...resource, items: !resource.error && Array.isArray(items) ? items : null };
}

function Section({ resource, label, to, children }) {
  if (!resource) return null;
  if (!resource.items) {
    if (resource.loading) return <Text>Loading {label.toLowerCase()}…</Text>;
    return (
      <Group>
        <Text>{label} unavailable</Text>
        <Button aria-label={`Retry ${label}`} variant="subtle" onClick={resource.reload}>Retry</Button>
      </Group>
    );
  }
  return (
    <Stack gap={0}>
      <Anchor component={Link} to={to}>{label}</Anchor>
      {children}
    </Stack>
  );
}

function HouseholdReader({ featuresOff }) {
  const enabled = to => !featuresOff.some(feature => feature.admin?.some(path => isUnder(to, path)));
  const members = useSection('/api/v1/admin/household', enabled(destinations.members), 'members');
  const screens = useSection('/api/v1/screens', enabled(destinations.screens), 'screens');
  const integrations = useSection('/api/v1/admin/integrations', enabled(destinations.integrations), 'integrations');
  const setup = useSection('/api/v1/admin/setup', enabled(destinations.setup), 'apps');

  const sections = [members, screens, integrations, setup].filter(Boolean);
  if (!sections.length || sections.some(section => [401, 403].includes(section.error?.status))) return null;

  const unfinished = setup?.items?.filter(app => app.state === 'unfinished');
  const steps = [];
  if (members?.items?.length === 0) steps.push(['Add a member', destinations.members]);
  if (screens?.items?.length === 0) steps.push(['Set up a screen', destinations.screens]);
  if (unfinished?.length) steps.push(['Finish app setup', destinations.setup]);
  if (setup?.items && setup.data.restartRequired) steps.push(['Restart the station', destinations.setup]);

  return (
    <section>
      <Title order={2}>Your Household</Title>
      <div className="station-grid">
        <Section resource={members} label="Members" to={destinations.members}>
          <Group>
            {members?.items?.length === 0 && <Text>0 configured</Text>}
            {members?.items?.map((member, index) => {
              const name = member.display_name?.trim() || 'Member';
              const initials = name.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
              return <Group key={index} gap="xs"><Avatar size="sm" aria-hidden="true">{initials}</Avatar><Text>{name}</Text></Group>;
            })}
          </Group>
        </Section>
        <Section resource={screens} label="Screens" to={destinations.screens}>
          <Text>{screens?.items?.length} configured</Text>
        </Section>
        <Section resource={integrations} label="Integrations" to={destinations.integrations}>
          <Text>{integrations?.items?.filter(item => item.hasAuth).length} configured</Text>
        </Section>
        <Section resource={setup} label="App setup" to={destinations.setup}>
          {setup?.items && !unfinished.length && !setup.data.restartRequired && <Text>Complete</Text>}
          {unfinished?.map(app => <Text key={app.id}>{app.title} needs setup</Text>)}
          {setup?.data?.restartRequired && <Text>Restart required</Text>}
        </Section>
      </div>
      {steps.length > 0 && (
        <div className="station-steps">
          <Title order={2}>Getting Started</Title>
          {steps.map(([label, to]) => <Anchor key={label} component={Link} to={to}>{label}</Anchor>)}
        </div>
      )}
    </section>
  );
}

export function HouseholdSummary({ adminScope, featuresOff = [] }) {
  return adminScope ? <HouseholdReader key={adminScope} featuresOff={featuresOff} /> : null;
}
