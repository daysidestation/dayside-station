import { builtInScreen } from '../../../../__capabilities/screen-host/server/application/builtInScreens.mjs';

const user = { sub: 'sample', hid: 'fixture', aid: 'local', sid: 'sample', exp: 2000000000 };

const server = {
  machineUp: '18 d 4 h', appUp: '3 h 21 min', runtime: 'Container', memory: '6.1 GB used of 16.0 GB',
  system: 'Linux 6.8 (x64)', cpu: 'Example CPU · 8 processors', load: '0.40 · 0.28 · 0.15 (1, 5, 15 min) on 8 processors',
  disk: '35.5 GB used of 120.0 GB', ipv4: '192.0.2.10', traffic: '1.2 GB RX · 0.4 GB TX',
  gpu: 'Example GPU', gpuBusy: '12%', current: '410 MiB', limit: '2 GiB', quota: '2 CPUs',
  rss: '315 MiB', node: 'v22.14.0', build: '123456789a', mode: 'production',
};

export async function installStationFixtures(context, { devices, ...overrides } = {}) {
  const auth = {
    needsSetup: false, householdName: 'Maple House', householdId: user.hid, user,
    browserAccess: { signedIn: true, apps: ['admin', 'finance'] },
    ...overrides,
  };
  if (!auth.browserAccess?.signedIn && !('user' in overrides)) auth.user = null;
  await context.routeWebSocket('**/*', () => {});
  await context.route('**/*', route => {
    const { pathname, hostname } = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(hostname)) return route.abort();
    if (!pathname.startsWith('/api/')) return route.continue();
    const send = json => route.fulfill({ json });
    switch (pathname) {
      case '/api/v1/supervision/bootstrap': return send({ enabled: false });
      case '/api/v1/auth/context': return send(auth);
      case '/api/v1/auth/me': return auth.user ? send({
        householdId: auth.householdId, accountId: user.aid, personId: user.sub,
        sessionId: user.sid, apps: auth.browserAccess.apps, stepUpApps: [],
      }) : route.fulfill({ status: 401, json: {} });
      case '/api/v1/admin/household': return send({ members: [{ display_name: 'Sam' }] });
      case '/api/v1/screens/adhoc': return send(builtInScreen('adhoc'));
      case '/api/v1/fleet/devices': return send({ devices: devices ?? [
        { id: 'panel', name: 'Kitchen panel', type: 'display', connection: { state: 'connected' } },
      ] });
      case '/api/v1/fleet/server': return send({
        member: { lastSeenAt: new Date().toISOString() },
        info: Object.entries(server).map(([key, value]) => ({ key, value })), logs: [],
      });
      case '/api/v1/screens': return send({ screens: [] });
      case '/api/v1/admin/integrations': return send({ integrations: [] });
      case '/api/v1/admin/setup': return send({ apps: [], restartRequired: false });
      default: return send({});
    }
  });
}
