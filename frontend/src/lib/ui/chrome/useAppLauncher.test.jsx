// @vitest-environment dayside-dom
import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PublicAuthContext } from '../../../modules/Auth/PublicAuthContext.jsx';
import { AccessSessionContext } from '../../../modules/Auth/useAccessSession.js';
import { readAccessSession } from '../../../modules/Auth/browserEnrollment.js';
import { launcherLabelForPath, useAppLauncher } from './useAppLauncher.js';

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

it('offers one canonical link per enabled app, using browser page flags and legacy Auto access', () => {
  const { result } = launcher('Showtime', {
    data: { browserAccess: { signedIn: true, apps: ['admin'] } },
    featuresOff: [{ pages: ['/study', '/health/history', '/note'] }],
  });
  expect(result.current.home).toBe('/showtime');
  expect(ids(result)).toEqual(['home', 'admin', 'auto', 'connect', 'feed', 'health', 'life', 'media', 'notes', 'showrunner', 'chess-friends']);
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
    state: 'signed-in', accountId: 'a', personId: 'p', sessionId: 's',
    householdId: 'house', apps: ['finance', 'auto', 'admin'], stepUpApps: ['admin'],
  });
  expect(result.current.home).toBe('/finances');
  expect(result.current.adminScope).toBeNull();
  expect(ids(result)).toContain('auto');
  expect(ids(result)).not.toContain('admin');
  expect(ids(result)).toContain('finance');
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

it('includes all enabled web destinations on Station', () => {
  const { result } = launcher('Station', { data: { browserAccess: { signedIn: true, apps: ['finance'] } } })
  expect(result.current.home).toBe('/')
  expect(result.current.apps.map(a => a.id)).toEqual(['home','connect','feed','finance','health','life','media','notes','showrunner','study','chess-friends'])
  expect(result.current.apps.every(a => a.description && a.icon)).toBe(true)
  expect(result.current.adminScope).toBeNull()
})

it('limits private reads to current identified grants', () => {
  const session = { state: 'signed-in', householdId: 'house', accountId: 'a', personId: 'p', sessionId: 's', apps: ['admin'] };
  expect(launcher('Station', { data: scoped }, session).result.current.adminScope).toBe('["house","a","p","s"]');
  const { result } = launcher('Station', { data: scoped, pending: true }, session);
  expect(result.current.adminScope).toBeNull();
  const data = { browserAccess: { signedIn: true, apps: ['admin'] } };
  const owner = '["house","user","house"]';
  expect(launcher('Station', { data, owner }).result.current.adminScope).toBe(owner);
  expect(launcher('Station', { data, owner: '["house",null,null]' }).result.current.adminScope).toBeNull();
});

it('offers sign-in only after a confirmed signed-out result', () => {
  const data = { browserAccess: { signedIn: false } };
  expect(launcher('Station', { data }).result.current.sessionState).toBe('signed-out');
  expect(launcher('Station', { data, pending: true }).result.current.sessionState).toBe('loading');
  for (const state of ['loading', 'signed-out', 'unavailable', 'denied']) {
    const session = { householdId: 'house', state };
    expect(launcher('Station', { data: scoped }, session).result.current.sessionState).toBe(state);
  }
});

it('omits revoked current destinations from the switcher', () => {
  const { result } = launcher('Admin', { data: { browserAccess: { signedIn: false } } });
  expect(result.current.switcher.map(entry => entry.id)).toEqual(['station', ...ids(result)]);
  expect(ids(result)).not.toContain('admin');
});

it('uses server identity without inventing legacy grants on localhost', () => {
  for (const [owner, expected] of [
    ['["house",null,null]', 'signed-out'],
    ['["house","person","house"]', 'signed-in'],
    ['["house","person","other"]', 'unavailable'],
  ]) {
    const { result } = launcher('Station', { data: {}, owner });
    expect(ids(result).filter(id => ['admin', 'auto', 'finance'].includes(id))).toEqual([]);
    expect(result.current.sessionState).toBe(expected);
    expect(result.current.adminScope).toBeNull();
  }
});

it.each(['loading', 'denied', 'unavailable', 'signed-out'])('drops old scoped grants when %s', state => {
  const { result } = launcher('Station', { data: scoped }, {
    state, householdId: 'house', apps: ['admin', 'auto', 'finance'],
  });
  expect(ids(result).filter(id => ['admin', 'auto', 'finance'].includes(id))).toEqual([]);
  expect(result.current.sessionState).toBe(state);
  expect(result.current.adminScope).toBeNull();
});

it('labels aliases immediately and leaves separate utilities to their own headers', () => {
  expect(launcherLabelForPath('/budget')).toBe('Finance');
  expect(launcherLabelForPath('/finance')).toBe('Finance');
  expect(launcherLabelForPath('/showrunner')).toBe('Showtime');
  expect(launcherLabelForPath('/showtime')).toBe('Showtime');
  expect(launcherLabelForPath('/media/channels/foo')).toBeUndefined();
  expect(launcherLabelForPath('/')).toBe('Station');
});

it('requires the scoped Instruct decision even when admin access is delegated', () => {
  const session = { state: 'signed-in', householdId: 'house', accountId: 'adult', personId: 'person', sessionId: 's' };
  const available = (apps, stepUpApps = []) => ids(launcher('Station', { data: scoped }, { ...session, apps, stepUpApps }).result);
  expect(available(['admin'])).not.toContain('instruct');
  expect(available(['admin', 'instruct'])).toContain('instruct');
  expect(available(['admin'], ['instruct'])).not.toContain('instruct');
});

it('describes the job of each destination', () => {
  const { result } = launcher('Station', { data: { browserAccess: { signedIn: true, apps: ['admin','finance'] } } });
  expect(Object.fromEntries(result.current.apps.map(a => [a.id, a.description]))).toMatchObject({
    home: 'Control your smart home.',
    admin: 'Configure the system and its services.',
    auto: 'Review vehicle activity.',
    connect: 'Stay in touch with your household.',
    feed: 'Read news and articles.',
    finance: 'Build budgets and plan your finances.',
    health: 'Track your health and workouts.',
    life: 'Set goals, plan routines and grow.',
    media: 'Watch, listen and read.',
    notes: 'Write and organize notes.',
    showrunner: 'Host and run a live show.',
    study: 'Plan what to learn and track your progress.'
  });
});

it('keeps a designated instructor in the assigned workspace', () => {
  const { result } = launcher('Instruct', { data: scoped }, {
    state: 'signed-in', accountId: 't', personId: 'p', sessionId: 's', householdId: 'house', apps: ['instruct'],
  });
  expect(ids(result)).toEqual(['instruct']);
  expect(result.current.switcher.map(app => app.id)).toEqual(['instruct']);
  expect(result.current.adminScope).toBeNull();
});
