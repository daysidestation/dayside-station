// @vitest-environment dayside-dom
import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PublicAuthContext } from '../../../modules/Auth/PublicAuthContext.jsx';
import { AccessSessionContext } from '../../../modules/Auth/useAccessSession.js';
import { readAccessSession } from '../../../modules/Auth/browserEnrollment.js';
import { useAppLauncher } from './useAppLauncher.js';

vi.mock('../../../modules/Auth/browserEnrollment.js', () => ({ readAccessSession: vi.fn() }));

const scoped = { sessionMode: 'scoped', householdId: 'house' };
const ids = result => result.current.apps.map(app => app.id);
function launcher(app, context, session = null) {
  return renderHook(() => useAppLauncher(app), {
    wrapper: ({ children }) => <PublicAuthContext.Provider value={context}>
      <AccessSessionContext.Provider value={session}>{children}</AccessSessionContext.Provider>
    </PublicAuthContext.Provider>,
  });
}

it('offers one canonical link per other app, using browser page flags and legacy Auto access', () => {
  const { result } = launcher('Showtime', {
    data: { browserAccess: { signedIn: true, apps: ['admin'] } },
    featuresOff: [{ pages: ['/study', '/health/history', '/note'] }],
  });
  expect(result.current.home).toBe('/showtime');
  expect(ids(result)).toEqual(['home', 'admin', 'auto', 'feed', 'health', 'life', 'media', 'notes']);
  for (const app of result.current.apps) expect(app.icon).toBeTruthy();
  expect(readAccessSession).not.toHaveBeenCalled();
});

it.each([
  { data: { browserAccess: { signedIn: false, apps: ['admin', 'finance'] } } },
  { pending: true, data: { browserAccess: { signedIn: true, apps: ['admin', 'finance'] } } },
  { error: new Error('offline') },
  { data: { station: true } },
])('withholds gated apps without a current browser grant', context => {
  const { result } = launcher('Notes', context);
  expect(ids(result).filter(id => ['admin', 'auto', 'finance'].includes(id))).toEqual([]);
  expect(ids(result)).toContain('study');
});

it('reuses scoped grants and excludes apps that still require verification', () => {
  const { result } = launcher('Finance', { data: scoped }, {
    householdId: 'house', apps: ['finance', 'auto'], stepUpApps: ['admin'],
  });
  expect(result.current.home).toBe('/finances');
  expect(ids(result)).toContain('auto');
  expect(ids(result)).not.toContain('admin');
  expect(ids(result)).not.toContain('finance');
  expect(readAccessSession).not.toHaveBeenCalled();
});

it('checks scoped grants on phone pages without using another household’s session', async () => {
  readAccessSession.mockResolvedValueOnce({ ok: true, json: async () => ({
    householdId: 'house', accountId: 'account', personId: 'person', sessionId: 'session', apps: ['finance'],
  }) });
  const { result } = launcher('Health', { data: scoped }, { householdId: 'other', apps: ['admin'] });
  expect(ids(result)).not.toContain('admin');
  expect(ids(result)).not.toContain('finance');
  await waitFor(() => expect(ids(result)).toContain('finance'));
  expect(readAccessSession).toHaveBeenCalledTimes(1);
});
