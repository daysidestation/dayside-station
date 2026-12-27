// @vitest-environment dayside-dom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const { config, seen } = vi.hoisted(() => {
  // Read once, when the page's module loads.
  window.localStorage.setItem('piano.kioskDeviceId', 'demo-piano');
  return { config: { current: {} }, seen: [] };
});
vi.mock('../../../../frontend/src/lib/api.mjs', () => ({
  DaysideMediaPath: path => path,
  DaysideAPI: vi.fn(async () => ({ takes: [], items: [], parsed: config.current })),
}));
// The real component, with a build id as a built page has, and a note of what the page told it.
vi.mock('../../../../__capabilities/screen-host/browser/refresh.mjs', async original => {
  const { ScreenRefresh } = await original();
  return { ScreenRefresh: props => { seen.push(props); return <ScreenRefresh {...props} running="old" />; } };
});

const { default: PianoApp } = await import('./PianoApp.jsx');
beforeEach(() => { seen.length = 0; });
afterEach(cleanup);
const open = path => render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/piano/*" element={<PianoApp />} /></Routes></MemoryRouter>);

it.each([undefined, false, true])('draws the piano page with refreshWhenIdle: %s', async (refreshWhenIdle) => {
  config.current = { refreshWhenIdle };
  open('/piano');
  expect(await screen.findByText('Courses')).toBeTruthy();
  await waitFor(() => expect(seen.at(-1)).toMatchObject({ enabled: refreshWhenIdle === true, deviceId: 'demo-piano', home: 'piano', busy: null }));
  expect(seen.at(-1).lastTouch()).toEqual(expect.any(Number));
}, 30_000);

it('a piano mode that is open is in use', async () => {
  config.current = { refreshWhenIdle: true };
  open('/piano/studio');
  await waitFor(() => expect(seen.at(-1)).toMatchObject({ enabled: true, busy: 'piano:studio' }), { timeout: 10_000 });
}, 30_000);
