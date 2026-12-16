import React from 'react';
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PublicAuthContext } from './PublicAuthContext.jsx';
import AuthGate from './AuthGate.jsx';

afterEach(() => vi.unstubAllGlobals());

function gate(response) {
  const fetcher = vi.fn(async () => response);
  vi.stubGlobal('fetch', fetcher);
  const data = { householdId: 'home', sessionMode: 'scoped', factorMethods: ['passkey','totp'] };
  render(<MantineProvider><PublicAuthContext.Provider value={{ data }}>
    <AuthGate app="admin">Private data</AuthGate>
  </PublicAuthContext.Provider></MantineProvider>);
  return fetcher;
}

it('offers enrollment from a claim prior to sign-in', async () => {
  gate(new Response(null, { status: 401 }));
  fireEvent.click(await screen.findByText('Set up an authenticator'));
  expect(await screen.findByLabelText('Enrollment claim')).toBeTruthy();
  expect(screen.queryByText('Private data')).toBeNull();
});

it('requires step-up before mounting the private app and permits cancellation of enrollment', async () => {
  const fetcher = gate(Response.json({ accountId:'adult', personId:'sam', householdId:'home',
    sessionId:'old', apps:[], stepUpApps:['admin'] }));
  expect(await screen.findByText('Verify your sign-in')).toBeTruthy();
  fireEvent.click(screen.getByText('Set up an authenticator'));
  expect(await screen.findByLabelText('Enrollment claim')).toBeTruthy();
  fireEvent.click(screen.getByText('Cancel'));
  expect(await screen.findByText('Verify your sign-in')).toBeTruthy();
  expect(screen.queryByText('Private data')).toBeNull();
  expect(fetcher).toHaveBeenCalledOnce();
});

it('mounts the private app only after a scoped grant', async () => {
  gate(Response.json({ accountId:'adult', personId:'sam', householdId:'home', sessionId:'new', apps:['admin'] }));
  expect(await screen.findByText('Private data')).toBeTruthy();
});

it.each(['admin', 'finance'])('checks the live %s decision even on a local browser', app => {
  const gateWith = apps => <MantineProvider><PublicAuthContext.Provider value={{
    data: { needsSetup: false, browserAccess: { signedIn: true, apps } },
  }}><AuthGate app={app} LegacyBoundary={React.Fragment}>Protected app</AuthGate></PublicAuthContext.Provider></MantineProvider>;
  const view = render(gateWith([]));
  expect(screen.queryByText('Protected app')).toBeNull();
  view.rerender(gateWith([app]));
  expect(screen.getByText('Protected app')).toBeTruthy();
});
