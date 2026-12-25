import React, { useCallback, useLayoutEffect, useRef } from 'react';
import { NavLink as RouterNavLink, useLocation } from 'react-router-dom';
import { NavLink, Stack, Text, Box } from '@mantine/core';
import { useUnsavedGuardRegistry } from './shared/useUnsavedGuardRegistry.js';
import { shouldGuardNavigation } from './shared/GuardedLink.jsx';
import { useDismissLayer } from '../../lib/ui/dismiss/useDismissLayer.js';
import { useExplorerCatalog } from './Explorer/useExplorerCatalog.js';
import { PublicAuthContext } from '../Auth/PublicAuthContext.jsx';
import { isUnder } from '../Features/FeatureOff.jsx';
import { agendaPages } from '../../../../__app_modules/household/agenda/portable/agendaRoutes.mjs';
import {
  IconMenu2, IconPlayerRecord, IconCalendarEvent,
  IconRun, IconCoin, IconHeart, IconShoppingCart,
  IconUsers, IconDevices, IconDeviceTv,
  IconPlugConnected, IconClock, IconFileCode,
  IconRobot, IconDeviceGamepad2, IconBroadcast, IconPhoto, IconBell, IconPrinter,
  IconChecklist, IconHistory, IconBooks, IconShieldHalf, IconMusic,
  IconBuildingBank, IconMoodKid, IconHourglass, IconListDetails, IconAdjustmentsHorizontal,
  IconArrowBackUp, IconHelpCircle, IconRocket, IconTimeline, IconToggleRight, IconMovie, IconDeviceRemote
} from '@tabler/icons-react';

/** A section's overview (`exact`) is active only on its own path, not under its children. */
export function isNavItemActive(item, pathname) {
  if (item.exact) return pathname === item.to || pathname === `${item.to}/`;
  return pathname.startsWith(item.to);
}

export const navSections = [
  {
    label: 'DEMO',
    items: [
      { label: 'Director', icon: IconMovie, to: '/admin/director', demo: true, linked: true },
      { label: 'Virtual devices', icon: IconDeviceRemote, to: '/admin/virtual-devices', demo: true },
    ],
  },
  {
    label: 'CONTENT',
    items: [
      { label: 'Agendas', icon: IconCalendarEvent, to: agendaPages.index() },
      { label: 'Menus', icon: IconMenu2, to: '/admin/content/lists/menus' },
      { label: 'Watchlists', icon: IconPlayerRecord, to: '/admin/content/lists/watchlists' },
      { label: 'Programs', icon: IconCalendarEvent, to: '/admin/content/lists/programs' },
      { label: 'Games', icon: IconDeviceGamepad2, to: '/admin/content/games' },
      { label: 'Art', icon: IconPhoto, to: '/admin/content/art' },
      { label: 'Sheet music', icon: IconMusic, to: '/admin/content/sheet-music' },
      { label: 'Content filter', icon: IconShieldHalf, to: '/admin/content/filter' },
      { label: 'Lessons', icon: IconBooks, to: '/admin/content/lessons' },
      { label: 'Content Segments', icon: IconTimeline, to: '/admin/content/segments' },
      { label: 'Text editions', icon: IconBooks, to: '/admin/apps/text-editions' },
    ]
  },
  {
    label: 'APPS',
    items: [
      { label: 'Fitness', icon: IconRun, to: '/admin/apps/fitness' },
      { label: 'Finance', icon: IconCoin, to: '/admin/apps/finance' },
      { label: 'Gratitude', icon: IconHeart, to: '/admin/apps/gratitude' },
      { label: 'Shopping', icon: IconShoppingCart, to: '/admin/apps/shopping' },
    ]
  },
  {
    label: 'ECONOMY',
    items: [
      { label: 'Overview', icon: IconBuildingBank, to: '/admin/economy', exact: true },
      { label: 'Kids', icon: IconMoodKid, to: '/admin/economy/kids' },
      { label: 'Waiting', icon: IconHourglass, to: '/admin/economy/waiting' },
      { label: 'Ledger', icon: IconListDetails, to: '/admin/economy/ledger' },
      { label: 'Settings', icon: IconAdjustmentsHorizontal, to: '/admin/economy/settings' },
      { label: 'Corrections', icon: IconArrowBackUp, to: '/admin/economy/corrections' },
      { label: 'Why', icon: IconHelpCircle, to: '/admin/economy/why' },
      { label: 'Rollout', icon: IconRocket, to: '/admin/economy/rollout' },
    ]
  },
  {
    label: 'AGENTS',
    items: [
      { label: 'All Agents', icon: IconRobot, to: '/admin/agents' },
    ]
  },
  {
    label: 'PLAYBACK HUB',
    items: [
      { label: 'All Devices', icon: IconBroadcast, to: '/admin/playback-hub' },
    ]
  },
  {
    label: 'SCHOOL',
    items: [
      { label: 'Teacher Console', icon: IconChecklist, to: '/school/teacher' },
      { label: 'Review Queue', icon: IconChecklist, to: '/admin/school/review' },
      { label: 'Work Sessions', icon: IconHistory, to: '/admin/school/sessions' },
      { label: 'Planning', icon: IconBooks, to: '/admin/school/planning' },
      { label: 'Virtual Console', icon: IconPrinter, to: '/admin/school/virtual-console' },
    ]
  },
  {
    label: 'HOUSEHOLD',
    items: [
      { label: 'Features', icon: IconToggleRight, to: '/admin/household/features' },
      { label: 'App setup', icon: IconAdjustmentsHorizontal, to: '/admin/household/setup' },
      { label: 'Starter Library', icon: IconBooks, to: '/admin/household/starter-library' },
      { label: 'Members', icon: IconUsers, to: '/admin/household/members' },
      { label: 'Devices', icon: IconDevices, to: '/admin/household/devices' },
      { label: 'NFC tags', icon: IconBroadcast, to: '/admin/household/nfc' },
      { label: 'Hardware check', icon: IconChecklist, to: '/admin/household/hardware-check' },
      { label: 'Screens', icon: IconDeviceTv, to: '/admin/household/screens' },
      { label: 'Identity & Access', icon: IconShieldHalf, to: '/admin/household/access' },
      { label: 'Sessions', icon: IconDevices, to: '/admin/household/sessions' },
    ]
  },
  {
    label: 'DEVELOPER',
    items: [{ label: 'API Explorer', icon: IconFileCode, to: '/admin/developer/api-explorer', explorer: true }],
  },
  {
    label: 'SYSTEM',
    items: [
      { label: 'Integrations', icon: IconPlugConnected, to: '/admin/system/integrations' },
      { label: 'Scheduler', icon: IconClock, to: '/admin/system/scheduler' },
      { label: 'Config', icon: IconFileCode, to: '/admin/system/config' },
      { label: 'Notifications', icon: IconBell, to: '/admin/system/notifications' },
    ]
  }
];

/** `demoStation`: this household has the address of a demo to link to. */
function AdminNav({ opened, onDismiss, demoStation = false }) {
  const auth = React.useContext(PublicAuthContext);
  const scoped = auth?.data?.sessionMode === 'scoped';
  const hidden = item => (item.explorer && !explorerCatalog) || (item.demo && !auth?.demo && !(item.linked && demoStation)) || (item.to === '/admin/household/access' && !scoped)
    || (auth?.featuresOff ?? []).some(feature => feature.admin.some(path => isUnder(item.to, path)));
  const { catalog: explorerCatalog } = useExplorerCatalog();
  const list = useRef(null);
  const location = useLocation();
  const guardRegistry = useUnsavedGuardRegistry();

  useDismissLayer(opened, onDismiss);
  useLayoutEffect(() => {
    if (!opened) return;
    const current = list.current.querySelector('[aria-current="page"]') || list.current.querySelector('a[href]');
    current?.focus();
  }, [opened]);

  const handleNavClick = useCallback((event, to) => {
    if (guardRegistry && shouldGuardNavigation(event, event.currentTarget.target)
      && !guardRegistry.prepareNavigation(to)) event.preventDefault();
  }, [guardRegistry]);

  function handleBlur(event) {
    // The browser drops focus when the compact breakpoint hides the focused rail.
    if (!event.relatedTarget && !event.currentTarget.getClientRects().length) onDismiss?.();
  }

  return (
    <Stack onBlur={handleBlur} ref={list} gap={0} className="ds-nav">
      {/* Brand */}
      <Box className="ds-nav-brand" py="md" px="md" mb="sm">
        <Text
          ff="var(--ds-font-heading)"
          fw={600}
          size="lg"
          c="var(--ds-text-high)"
        >
          <span style={{ color: 'var(--mantine-color-yellow-5)' }}>&#9679;</span>{' '}Dayside Station
        </Text>
      </Box>

      {navSections.filter(section => section.items.some(item => !hidden(item))).map((section) => (
        <Box key={section.label} mb="md">
          <Text
            className="ds-nav-section-label"
            size="10px"
            fw={500}
            c="var(--ds-text-low)"
            tt="uppercase"
            px="md"
            mb={4}
            style={{ letterSpacing: '0.15em' }}
          >
            {section.label}
          </Text>
          {section.items.map(item => {
            if (hidden(item)) return null;
            const isActive = isNavItemActive(item, location.pathname);
            return (
              <NavLink
                key={item.to}
                component={RouterNavLink}
                end={!!item.exact}
                to={item.to}
                label={
                  <Text size="13px" fw={isActive ? 500 : 400} ff="var(--admin-font-body)">
                    {item.label}
                  </Text>
                }
                leftSection={
                  <item.icon
                    size={18}
                    stroke={1.5}
                    color={isActive ? 'var(--ds-accent)' : 'var(--ds-text-mid)'}
                  />
                }
                active={isActive}
                variant="subtle"
                className={`ds-nav-item ${isActive ? 'ds-nav-item-active' : ''}`}
                onClick={event => handleNavClick(event, item.to)}
              />
            );
          })}
        </Box>
      ))}
    </Stack>
  );
}

export default AdminNav;
