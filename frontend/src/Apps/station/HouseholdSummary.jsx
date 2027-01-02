import { useState } from 'react';
import { DataSlot } from '../../lib/ui/DataSlot.jsx';
import { useLoadingRegion } from '../../lib/ui/useLoadingRegion.js';
import { SkeletonText } from '../../lib/ui/Skeleton.jsx';
import { denied, stationRead } from './stationRead.js';
import { Button, Title, UnstyledButton } from '@mantine/core';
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
  const resource = useApiResource(path, { enabled, dedupe: false, clearDataOnError: denied, resetOnDisable: true });
  if (!enabled) return null;
  const items = resource.data?.[field];
  const list = Array.isArray(items) ? items : null;
  const visible = field === 'integrations' ? list?.filter(item => item.hasAuth === true) : list;
  return { ...resource, ...stationRead(resource, visible), items: visible };
}

function sectionProps(resource, label) {
  return {
    name: label, outcome: resource.outcome, refreshing: resource.refreshing, refreshFailed: resource.refreshFailed,
    refused: <><span>{resource.refreshFailed && label === 'App setup' ? 'Setup refresh failed' : `${label} unavailable`}</span>
      <Button aria-label={`Retry ${label}`} variant="subtle" onClick={resource.reload}>Retry</Button></>,
  };
}

function InventoryShape() {
  return <div aria-hidden="true">
    <Title order={3}><SkeletonText width="60%" /></Title>
    <ul>{[0, 1, 2, 3].map(i => <Detail key={i}><SkeletonText width="75%" /></Detail>)}</ul>
  </div>;
}

function SetupShape() {
  return <div aria-hidden="true"><SkeletonText width="16ch" /></div>;
}

function setupAction(setup) {
  if (!setup?.items) return null;
  const restart = setup.data.restartRequired;
  if (setup.items.some(app => app.state === 'unfinished')) {
    return restart ? 'Finish app setup and restart the station' : 'Finish app setup';
  }
  if (restart) return 'Restart the station';
  if (['services', 'library', 'review'].includes(setup.data.onboarding?.step)) return 'Continue setup';
  return null;
}

function setupOutcome(resource, action) {
  return resource?.items ? (action ? 'loaded' : 'empty') : resource?.outcome;
}

function SetupLink({ resource, action, timing, componentId }) {
  return <DataSlot className="station-setup" componentId={componentId} regionId="setup"
    {...sectionProps(resource, 'App setup')} placeholder={SetupShape}
    timing={timing} outcome={setupOutcome(resource, action)} empty="reserve">
    <Link to={destinations.setup}>{action}</Link>
  </DataSlot>;
}

// The Station Apps tab has no household panel. Web Apps shares the panel's setup request.
export function StationSetup() {
  const setup = useSection('/api/v1/admin/setup', true, 'apps');
  const action = setupAction(setup);
  const timing = useLoadingRegion('StationSetup', 'setup', setupOutcome(setup, action));
  if (denied(setup.error)) return null;
  return <SetupLink componentId="StationSetup" resource={setup} action={action} timing={timing} />;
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
        <span aria-hidden="true"><ProfileAvatar id={id} name={name} size={80} /></span>
        {name}
      </Detail>;
    })}
  </Inventory>;
}

function Integrations({ items, enabled }) {
  const services = new Map();
  let unnamed = 0;
  for (const { provider, category } of items) {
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

  // The disclosure may open partway through a read. Keep the clocks with their owner.
  const memberTiming = useLoadingRegion('HouseholdSummary', 'members', members?.outcome);
  const integrationTiming = useLoadingRegion('HouseholdSummary', 'integrations', integrations?.outcome);
  const action = setupAction(setup);
  const setupTiming = useLoadingRegion('HouseholdSummary', 'setup', setupOutcome(setup, action));
  if ([members, integrations, setup].some(section => denied(section?.error))) return null;

  const inventories = members || integrations;
  if (!inventories && !setup) {
    return householdName ? <span className="station-household-name">{householdName}</span> : null;
  }

  // Keep the heading and setup row in flow even when no setup task remains.
  const empty = !inventories && setupOutcome(setup, action) === 'empty';
  const title = householdName || 'Household';
  return (
    <aside className="station-household" role={empty ? 'presentation' : undefined}
      aria-label={empty ? undefined : 'Household'}>
      {(sidebar || !inventories) && <Title order={2}>{title}</Title>}
      {setup && <SetupLink componentId="HouseholdSummary" resource={setup} action={action} timing={setupTiming} />}
      {!sidebar && inventories && <UnstyledButton type="button" aria-expanded={expanded}
        onClick={() => setExpanded(open => !open)}>
        <IconHome aria-hidden="true" size={24} />
        {title}
        <IconChevronDown aria-hidden="true" size={22} />
      </UnstyledButton>}
      {inventories && (sidebar || expanded) && <div className="station-household-panel">
        {members && <DataSlot className="station-members" componentId="HouseholdSummary" regionId="members"
          {...sectionProps(members, 'Members')} timing={memberTiming} placeholder={InventoryShape}
          empty={<Members items={[]} enabled={enabled} />}>
          <Members items={members.items} enabled={enabled} />
        </DataSlot>}
        {integrations && <DataSlot className="station-integrations" componentId="HouseholdSummary" regionId="integrations"
          {...sectionProps(integrations, 'Integrations')} timing={integrationTiming} placeholder={InventoryShape}
          empty={<Integrations items={[]} enabled={enabled} />}>
          <Integrations items={integrations.items} enabled={enabled} />
        </DataSlot>}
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
