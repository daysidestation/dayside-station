import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';
import { FeaturePages } from '../../Features/FeatureOff.jsx';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', async original => ({ ...await original(), DaysideAPI: api }));
import FeaturesIndex from './FeaturesIndex.jsx';
import AdminNav from '../AdminNav.jsx';

const feature = (id, title, extra) => ({ id, title, group: 'Media', description: `${title} things`, on: true, api: [id], pages: [`/${id}`],
  screenApps: [], admin: [], jobs: [], permissions: [`${id}.read`], usedBy: [], ...extra });
let features;
beforeEach(() => {
  features = [feature('feed', 'Feed', { usedBy: ['News reports'], note: 'Payouts keep running.' }), feature('art', 'Art', { on: false, since: '2026-01-02T12:00:00Z' })];
  api.mockReset().mockImplementation(async (path, data, method) => {
    if (method !== 'PUT') return { features };
    const id = path.split('/').pop();
    features = features.map(entry => entry.id === id ? { ...entry, on: data.on } : entry);
    return { id, on: data.on };
  });
});
const show = (ui, value = {}, at = '/') => render(<MantineProvider><MemoryRouter initialEntries={[at]}>
  <PublicAuthContext.Provider value={value}>{ui}</PublicAuthContext.Provider></MemoryRouter></MantineProvider>);

it('asks before turning an app off, then saves and rereads', async () => {
  const reload = vi.fn();
  show(<FeaturesIndex />, { reload });
  fireEvent.click(await screen.findByRole('switch', { name: 'Feed' }));
  const dialog = await screen.findByRole('dialog', { name: 'Turn off Feed?' });
  expect(dialog.textContent).toContain('Also affects: News reports.');
  expect(dialog.textContent).toContain('Payouts keep running.');
  expect(dialog.textContent).not.toContain('scheduled jobs stop');
  expect(api).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), 'PUT');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }));
  await waitFor(() => expect(screen.getByRole('switch', { name: 'Feed' }).checked).toBe(false));
  expect(api).toHaveBeenCalledWith('api/v1/admin/features/feed', { on: false }, 'PUT');
  expect(reload).toHaveBeenCalled();
});

it('turns an app on without asking, and says why when it cannot', async () => {
  show(<FeaturesIndex />);
  const art = await screen.findByRole('switch', { name: 'Art' });
  api.mockRejectedValueOnce(Object.assign(new Error('HTTP 503'), { body: { error: 'The saved switches could not be read.' } }));
  fireEvent.click(art);
  expect((await screen.findByRole('alert')).textContent).toContain('could not be read');
  fireEvent.click(screen.getByRole('switch', { name: 'Art' }));
  await waitFor(() => expect(screen.getByRole('switch', { name: 'Art' }).checked).toBe(true));
});

it('replaces the pages of a switched-off app and hides its Admin menu', () => {
  const featuresOff = [{ id: 'economy', title: 'Economy', pages: ['/bank'], screenApps: [], admin: ['/admin/economy'] }];
  const page = show(<FeaturePages><p>The bank</p></FeaturePages>, { featuresOff }, '/bank/kid');
  expect(page.queryByText('The bank')).toBeNull();
  expect(page.getByText('Economy is turned off')).toBeTruthy();
  page.unmount();
  const other = show(<FeaturePages><p>The bank</p></FeaturePages>, { featuresOff }, '/banking');
  expect(other.getByText('The bank')).toBeTruthy();
  other.unmount();
  const nav = show(<AdminNav />, { featuresOff }, '/admin/household/features');
  expect(nav.queryByText('ECONOMY')).toBeNull();
  expect(nav.getByText('Features')).toBeTruthy();
});
