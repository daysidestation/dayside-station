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
    expect(economy.items.map((i) => i.to)).toEqual(['/admin/economy', '/admin/economy/kids', '/admin/economy/waiting', '/admin/economy/ledger', '/admin/economy/settings', '/admin/economy/corrections', '/admin/economy/why', '/admin/economy/rollout']);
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

it.each(['primary', 'secondary'])('shows Identity & Access in scoped %s admin navigation only', householdId => {
  function render(sessionMode) {
    return renderToStaticMarkup(<MemoryRouter initialEntries={['/admin/household/access']}>
      <PublicAuthContext.Provider value={{ data: { householdId, sessionMode } }}>
        <MantineProvider><AdminNav opened={false} /></MantineProvider>
      </PublicAuthContext.Provider>
    </MemoryRouter>);
  }
  expect(render('scoped')).toContain('href="/admin/household/access"');
  expect(render('scoped')).toContain('Identity &amp; Access');
  expect(render('legacy')).not.toContain('href="/admin/household/access"');
});

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { AccessSessionContext } from '../Auth/useAccessSession.js';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it('shows the Developer link only for the current separately authorized session', async () => {
  let resolveOld;
  const fetcher = vi.fn().mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }))
    .mockResolvedValueOnce(new Response('{}', { status: 403 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ openApi: { paths: {} }, permissions: [] })));
  vi.stubGlobal('fetch', fetcher);
  const view = sessionId => <MemoryRouter><PublicAuthContext.Provider value={{ data: { householdId: 'home', sessionMode: 'scoped' } }}>
    <AccessSessionContext.Provider value={{ householdId: 'home', accountId: 'account', personId: 'person', sessionId, state: 'signed-in' }}>
      <MantineProvider><AdminNav opened={false} /></MantineProvider>
    </AccessSessionContext.Provider>
  </PublicAuthContext.Provider></MemoryRouter>;
  const { rerender } = render(view('old'));
  expect(screen.queryByRole('link', { name: 'API Explorer' })).toBeNull();
  rerender(view('denied'));
  await act(async () => resolveOld(new Response(JSON.stringify({ openApi: { paths: {} }, permissions: [] }))));
  expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
  expect(screen.queryByRole('link', { name: 'API Explorer' })).toBeNull();
  rerender(view('authorized'));
  expect(await screen.findByRole('link', { name: 'API Explorer' })).toHaveAttribute('href', '/admin/developer/api-explorer');
});

it('links NFC tags beside Devices', () => {
  const items = navSections.flatMap(section => section.items);
  expect(items[items.findIndex(item => item.label === 'Devices') + 1].to).toBe('/admin/household/nfc');
});
