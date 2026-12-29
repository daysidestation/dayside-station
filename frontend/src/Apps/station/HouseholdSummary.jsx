import React, { useState } from 'react';
import { Button, Group, Text, Title, UnstyledButton } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconChevronDown, IconChevronRight, IconHome } from '@tabler/icons-react';
import { Link } from 'react-router-dom';
import { useApiResource } from '../../lib/hooks/useApiResource.js';
import ProfileAvatar from '../../lib/identity/ProfileAvatar.jsx';
import { isUnder } from '../../modules/Features/FeatureOff.jsx';
import { IntegrationMark } from './IntegrationMark.jsx';

const destinations = {
  members: '/admin/household/members',
  integrations: '/admin/system/integrations',
  setup: '/admin/household/setup',
};

const providerNames = new Map([
  ['homeassistant', 'Home Assistant'], ['openai', 'OpenAI'], ['plex', 'Plex'], ['withings', 'Withings'],
]);

function useSection(path, enabled, field) {
  const resource = useApiResource(path, { enabled, dedupe: false, clearDataOnError: true, resetOnDisable: true });
  if (!enabled) return null;
  const items = resource.data?.[field];
  return { ...resource, items: !resource.error && Array.isArray(items) ? items : null };
}

function Section({ resource, label, children }) {
  if (!resource) return null;
  if (resource.items) return children;
  if (resource.loading) return <Text>Loading {label.toLowerCase()}…</Text>;
  return (
    <Group gap="xs">
      <Text>{label} unavailable</Text>
      <Button aria-label={`Retry ${label}`} variant="subtle" onClick={resource.reload}>Retry</Button>
    </Group>
  );
}

function Inventory({ title, to, count, action, children }) {
  const noun = title.toLowerCase();
  const label = count ? `${count} ${count === 1 ? noun.slice(0, -1) : noun}` : action;
  return <div>
    <Title order={3}>
      <Link to={to} aria-label={label}>
        {title} <span>{count}</span>
        <small>{count ? 'Manage' : action} <IconChevronRight size={16} aria-hidden="true" /></small>
      </Link>
    </Title>
    {children.length > 0 && <ul aria-label={title}>{children}</ul>}
  </div>;
}

function Detail({ to, children }) {
  return <li>{to ? <Link to={to}>{children}</Link> : <span>{children}</span>}</li>;
}

function hasMemberName(member) {
  const name = member?.display_name;
  if (typeof name !== 'string' || !name.trim()) return false;
  // HouseholdAdminService returns just the username twice for a missing profile.
  return name !== member.username || Object.keys(member).length > 2;
}

function Members({ items, enabled }) {
  return <Inventory title="Members" count={items.length} to={destinations.members} action="Add a member">
    {items.filter(hasMemberName).map(({ display_name: name, username }, index) => {
      const id = username && encodeURIComponent(username);
      const to = id && `${destinations.members}/${id}`;
      return <Detail key={id || index} to={to && enabled(to) ? to : null}>
        <span aria-hidden="true"><ProfileAvatar id={id} name={name} size={80} showInitialsWhileLoading /></span>
        {name}
      </Detail>;
    })}
  </Inventory>;
}

function Integrations({ items, enabled }) {
  const services = new Map();
  let unnamed = 0;
  for (const { provider, category, hasAuth } of items) {
    if (hasAuth !== true) continue;
    if (!provider?.trim()) unnamed += 1;
    else if (!services.has(provider)) services.set(provider, category);
  }
  return <Inventory title="Integrations" count={services.size + unnamed} to={destinations.integrations}
    action="Add an integration">
    {Array.from(services, ([provider, category]) => {
      const to = `${destinations.integrations}/${encodeURIComponent(provider)}`;
      const name = providerNames.get(provider.toLowerCase()) || provider[0].toUpperCase() + provider.slice(1);
      return <Detail key={provider} to={enabled(to) ? to : null}>
        <IntegrationMark provider={provider} category={category} />
        {name}
      </Detail>;
    })}
  </Inventory>;
}

function HouseholdReader({ featuresOff, householdName, sidebar }) {
  const [expanded, setExpanded] = useState(false);
  const enabled = to => !featuresOff.some(feature => feature.admin?.some(path => isUnder(to, path)));
  const members = useSection('/api/v1/admin/household', enabled(destinations.members), 'members');
  const integrations = useSection('/api/v1/admin/integrations', enabled(destinations.integrations), 'integrations');
  const setup = useSection('/api/v1/admin/setup', enabled(destinations.setup), 'apps');

  const sections = [members, integrations, setup].filter(Boolean);
  if (sections.some(section => [401, 403].includes(section.error?.status))) return null;

  const unfinished = setup?.items?.some(app => app.state === 'unfinished');
  const restart = setup?.items && setup.data.restartRequired;
  const showSetup = setup && (!setup.items || unfinished || restart);
  const inventories = members || integrations;
  if (!inventories && !showSetup) {
    return householdName ? <span className="station-household-name">{householdName}</span> : null;
  }

  const title = householdName || 'Household';
  return (
    <aside className="station-household" aria-label="Household">
      {(sidebar || !inventories) && <Title order={2}>{title}</Title>}
      {showSetup && <Section resource={setup} label="App setup">
        <Link to={destinations.setup}>
          {unfinished ? (restart ? 'Finish app setup and restart the station' : 'Finish app setup') : 'Restart the station'}
        </Link>
      </Section>}
      {!sidebar && inventories && <UnstyledButton type="button" aria-expanded={expanded}
        onClick={() => setExpanded(open => !open)}>
        <IconHome aria-hidden="true" size={24} />
        {title}
        <IconChevronDown aria-hidden="true" size={22} />
      </UnstyledButton>}
      {inventories && (sidebar || expanded) && <div className="station-household-panel">
        <Section resource={members} label="Members">
          <Members items={members?.items} enabled={enabled} />
        </Section>
        <Section resource={integrations} label="Integrations">
          <Integrations items={integrations?.items} enabled={enabled} />
        </Section>
      </div>}
    </aside>
  );
}

export function HouseholdSummary({ adminScope, featuresOff = [], householdName, children }) {
  const sidebar = useMediaQuery('(min-width: 1100px)', undefined, { getInitialValueInEffect: false });
  const panel = adminScope && <HouseholdReader key={adminScope} featuresOff={featuresOff}
    householdName={householdName} sidebar={sidebar} />;
  // Move the keyed reader with the visual order so tabbing never jumps past the disclosure.
  return <>{!sidebar && panel}{children}{sidebar && panel}</>;
}
