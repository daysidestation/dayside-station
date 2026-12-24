import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', async original => ({ ...await original(), DaysideAPI: api }));
import AdminLayout from '../AdminLayout.jsx';
import Director from './Director.jsx';

/** The household's settings for its demo, or null when it has none. */
let settings;
beforeEach(() => {
  settings = { url: 'https://demo.example.com' };
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
  api.mockReset().mockImplementation(async (path) => {
    if (path === 'api/v1/admin/apps') return { apps: [{ appId: 'demo-station', exists: Boolean(settings) }] };
    if (path === 'api/v1/admin/apps/demo-station/config' && settings) return { configPath: 'household/demo-station/config.yml', parsed: settings };
    throw Object.assign(new Error('no'), { status: 404 });
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const show = (auth = { data: {}, demo: false }) => render(<MantineProvider><MemoryRouter initialEntries={['/admin/director']}>
  <PublicAuthContext.Provider value={auth}><Routes><Route path="/admin" element={<AdminLayout />}>
    <Route path="director" element={<Director />} /><Route path="*" element={<p>Another page</p>} />
  </Route></Routes></PublicAuthContext.Provider></MemoryRouter></MantineProvider>);
const inMenu = name => screen.queryByRole('link', { name });

it('links a household to the Director of its demo, and shows nothing else of the demo', async () => {
  show();
  const link = await screen.findByRole('link', { name: /open the demo's director/i });
  expect(link.getAttribute('href')).toBe('https://demo.example.com/admin/director');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  await waitFor(() => expect(inMenu('Director')).not.toBeNull());
  expect(inMenu('Virtual devices')).toBeNull();
  // The address is read here, and nothing is asked of the demo.
  expect(api.mock.calls.map(([path]) => path).filter(path => path.includes('director') || path.includes('virtual'))).toEqual([]);
});

it('has no page and no menu entry in a household without a demo', async () => {
  settings = null;
  show();
  await screen.findByText('Another page');
  expect(inMenu('Director')).toBeNull();
});

it.each(['http://demo.example.com', 'javascript:alert(1)', 'demo', undefined])('makes no link of the address %s', async (url) => {
  settings = { url };
  show();
  await screen.findByText(/cannot be used/);
  expect(screen.queryByRole('link', { name: /open the demo/i })).toBeNull();
});
