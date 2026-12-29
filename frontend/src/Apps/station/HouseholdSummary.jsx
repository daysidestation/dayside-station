import React from 'react';
import { Button, Group, Text, Title } from '@mantine/core';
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
  return <Link to={to}>{children}</Link>;
}

function countLabel(count, noun, action) {
  return count === 0 ? action : `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function HouseholdReader({ featuresOff }) {
  const enabled = to => !featuresOff.some(feature => feature.admin?.some(path => isUnder(to, path)));
  const members = useSection('/api/v1/admin/household', enabled(destinations.members), 'members');
  const screens = useSection('/api/v1/screens', enabled(destinations.screens), 'screens');
  const integrations = useSection('/api/v1/admin/integrations', enabled(destinations.integrations), 'integrations');
  const setup = useSection('/api/v1/admin/setup', enabled(destinations.setup), 'apps');

  const sections = [members, screens, integrations, setup].filter(Boolean);
  if (!sections.length || sections.some(section => [401, 403].includes(section.error?.status))) return null;

  const unfinished = setup?.items?.some(app => app.state === 'unfinished');
  const restart = setup?.items && setup.data.restartRequired;
  let setupLabel = 'App setup complete';
  if (unfinished && restart) setupLabel = 'Finish app setup and restart the station';
  else if (unfinished) setupLabel = 'Finish app setup';
  else if (restart) setupLabel = 'Restart the station';

  const setupLink = (
    <Section key="setup" resource={setup} label="App setup" to={destinations.setup}>
      {setupLabel}
    </Section>
  );

  return (
    <section className="station-household">
      <Title order={2}>Household</Title>
      {(unfinished || restart) && setupLink}
      <Section resource={members} label="Members" to={destinations.members}>
        {countLabel(members?.items?.length, 'member', 'Add a member')}
      </Section>
      <Section resource={screens} label="Screens" to={destinations.screens}>
        {countLabel(screens?.items?.length, 'screen', 'Set up a screen')}
      </Section>
      <Section resource={integrations} label="Integrations" to={destinations.integrations}>
        {countLabel(integrations?.items?.filter(item => item.hasAuth).length, 'integration', 'Add an integration')}
      </Section>
      {!unfinished && !restart && setupLink}
    </section>
  );
}

export function HouseholdSummary({ adminScope, featuresOff = [] }) {
  return adminScope ? <HouseholdReader key={adminScope} featuresOff={featuresOff} /> : null;
}
