import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { navSections, isNavItemActive } from './AdminNav.jsx';
import { agendaPages } from '../../../../__app_modules/household/agenda/portable/agendaRoutes.mjs';

describe('AdminNav sections', () => {
  it('puts ECONOMY between APPS and AGENTS', () => {
    const labels = navSections.map((s) => s.label);
    expect(labels.indexOf('ECONOMY')).toBe(labels.indexOf('APPS') + 1);
    expect(labels.indexOf('AGENTS')).toBe(labels.indexOf('ECONOMY') + 1);
    const economy = navSections.find((s) => s.label === 'ECONOMY');
    expect(economy.items.map((i) => i.to)).toEqual(['/admin/economy', '/admin/economy/kids', '/admin/economy/waiting', '/admin/economy/ledger', '/admin/economy/gems', '/admin/economy/settings', '/admin/economy/corrections', '/admin/economy/why', '/admin/economy/rollout']);
  });

  it('lights the economy Overview only on its own path', () => {
    const overview = { to: '/admin/economy', exact: true };
    expect(isNavItemActive(overview, '/admin/economy')).toBe(true);
    expect(isNavItemActive(overview, '/admin/economy/kids')).toBe(false);
    expect(isNavItemActive({ to: '/admin/economy/kids' }, '/admin/economy/kids/kid-one')).toBe(true);
  });

  it('takes the Agendas page from the agenda\'s published routes', () => {
    const agendas = navSections.find((s) => s.label === 'CONTENT').items.find((i) => i.label === 'Agendas');
    expect(agendas.to).toBe('/admin/content/agendas');
    expect(agendas.to).toBe(agendaPages.index());
    const source = readFileSync(new URL('./AdminNav.jsx', import.meta.url), 'utf8');
    expect(source).not.toMatch(/['"`]\/admin\/content\/agendas\b/);
  });
});

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { PublicAuthContext } from '../Auth/PublicAuthContext.jsx';
import AdminNav from './AdminNav.jsx';

it.each(['scoped', 'legacy', undefined])('shows Access under HOUSEHOLD in every mode (%s sign-in, no catalog)', sessionMode => {
  const markup = renderToStaticMarkup(<MemoryRouter initialEntries={['/admin/access']}>
    <PublicAuthContext.Provider value={{ data: { householdId: 'home', sessionMode } }}>
      <MantineProvider><AdminNav opened={false} /></MantineProvider>
    </PublicAuthContext.Provider>
  </MemoryRouter>);
  expect(markup).toContain('href="/admin/access"');
  expect(markup).not.toContain('Identity &amp; Access');
  expect(markup).not.toContain('API Explorer');
  const household = navSections.find(section => section.label === 'HOUSEHOLD');
  expect(household.items.filter(item => item.label === 'Access').map(item => item.to)).toEqual(['/admin/access']);
});

it('keeps Members, Devices, NFC tags, Screens and Sessions where they were', () => {
  const household = navSections.find(section => section.label === 'HOUSEHOLD').items.map(item => item.to);
  for (const to of ['/admin/household/members', '/admin/household/devices', '/admin/household/nfc', '/admin/household/screens', '/admin/household/sessions']) {
    expect(household).toContain(to);
  }
});

it('links NFC tags beside Devices', () => {
  const items = navSections.flatMap(section => section.items);
  expect(items[items.findIndex(item => item.label === 'Devices') + 1].to).toBe('/admin/household/nfc');
});

it('names the School link after the app it opens', () => {
  const school = navSections.find(section => section.label === 'SCHOOL').items;
  expect(school[0]).toMatchObject({ label: 'Instruct', to: '/instruct' });
  expect(navSections.flatMap(section => section.items).map(item => item.label)).not.toContain('Teacher Console');
});
