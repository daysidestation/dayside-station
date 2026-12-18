import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import AuthGate from '@/modules/Auth/AuthGate.jsx';
import { sessionChangeKey } from '@/modules/Auth/browserEnrollment.js';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { useHomeEntities } from './entities/useHomeEntities.js';

function Dashboard() {
  const { entities } = useHomeEntities();
  return <output>{entities.map(entity => entity.id).join(',')}</output>;
}

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

it('keeps sign-in mounted on cookie mismatch and fetches Home only for a verified session', async () => {
  let sessionId = null;
  let verify;
  const calls = [];
  vi.stubGlobal('fetch', vi.fn(async (input, options) => {
    const path = new URL(input, 'http://localhost').pathname;
    calls.push(path);
    if (path.endsWith('/auth/session')) {
      expect(options.credentials).toBe('same-origin');
      return new Response(null, { headers: { 'X-Dayside-Session-Id': 'issued' } });
    }
    if (path.endsWith('/auth/me')) {
      if (!sessionId) return new Response(null, { status: 401 });
      if (sessionId === 'pending') return new Promise(resolve => { verify = resolve; });
      return Response.json({ householdId: 'home', accountId: 'alice', personId: 'alice', sessionId, apps: [] });
    }
    if (path.endsWith('/home-dashboard/entities')) return Response.json({ entities: [{ id: 'light.verified' }] });
    throw Error(path);
  }));
  localStorage.setItem('ds_token', 'old-bearer');
  const announced = vi.fn(() => localStorage.getItem('ds_token'));
  window.addEventListener(sessionChangeKey, announced);
  try {
    render(<MantineProvider><MemoryRouter><PublicAuthContext.Provider value={{ data: { householdId: 'home', sessionMode: 'scoped' } }}>
      <AuthGate><Dashboard /></AuthGate>
    </PublicAuthContext.Provider></MemoryRouter></MantineProvider>);
    fireEvent.change(await screen.findByLabelText('Username'), { target: { value: 'alice' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'test-password' } });
    sessionId = 'pending';
    fireEvent.submit(screen.getByRole('button', { name: 'Sign In' }).closest('form'));
    await waitFor(() => expect(verify).toBeTypeOf('function'), { timeout: 1500 });
    expect(announced).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Username')).toHaveValue('alice');
    verify(Response.json({ sessionId: 'previous-session', householdId: 'home' }));
    await screen.findByText(/Allow this site to save cookies/);
    expect(calls.filter(path => path.endsWith('/home-dashboard/entities'))).toHaveLength(0);
    expect(localStorage.getItem('ds_token')).toBe('old-bearer');
    sessionId = 'issued';
    fireEvent.submit(screen.getByRole('button', { name: 'Sign In' }).closest('form'));
    await screen.findByText('light.verified');
    expect(announced).toHaveBeenCalledOnce();
    expect(announced.mock.results[0].value).toBeNull();
  } finally { window.removeEventListener(sessionChangeKey, announced); }
});
