import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { SetupCheck } from './PublicAuthContext.jsx';
import AuthGate from './AuthGate.jsx';
import LoginScreen from './LoginScreen.jsx';
import { isPublicDisplay } from '../Station/isPublicDisplay.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function Path() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}
async function visit(path, context) {
  vi.stubGlobal('dayside', { deviceId: 'piano' });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(context)));
  await act(async () => {
    render(<MemoryRouter initialEntries={[path]}><Path /><SetupCheck><p>App</p></SetupCheck></MemoryRouter>);
  });
}
it.each(['/admin', '/ADMIN/accounts', '/setup', '/invite/code', '/', '/settings/sessions'])('never mounts %s on public tablets', async path => {
  await visit(path, { needsSetup:false, browserAccess:{signedIn:true, apps:['admin']} });
  expect(screen.queryByText('App')).toBeNull();
  expect(document.querySelector('.ds-boot__mark')).toBeTruthy();
});
it('waits through setup without leaving the piano and recovers without a personal sign-in', async () => {
  vi.useFakeTimers();
  const path = '/piano?device=tablet';
  await visit(path, { needsSetup:true });
  expect(screen.getByText(path)).toBeTruthy();
  expect(screen.queryByText('App')).toBeNull();
  fetch.mockResolvedValueOnce(Response.json({ needsSetup:true, setupAdmin:'admin' }));
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(screen.queryByText('App')).toBeNull();
  fetch.mockResolvedValueOnce(Response.json({ needsSetup:false, browserAccess:{signedIn:false,apps:[]} }));
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(screen.getByText(path)).toBeTruthy();
  expect(screen.getByText('App')).toBeTruthy();
});
it.each(['DaysideKiosk/1','DaysideTerminal/1','paired'])('blocks standalone account forms and protected apps on %s', kind => {
  if (kind === 'paired') localStorage.setItem('dayside.station','1');
  else vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(kind);
  render(<><LoginScreen /><AuthGate app="admin">Account</AuthGate></>);
  expect(document.querySelectorAll('.ds-boot__mark')).toHaveLength(2);
  expect(document.querySelector('input,button,form')).toBeNull();
});
it('keeps the personal phone sign-in available', () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('DaysideKiosk/1');
  vi.stubGlobal('dayside', { deviceId:'phone' });
  expect(isPublicDisplay()).toBe(false);
});
