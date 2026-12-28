import { builtInScreen } from '../../../../__capabilities/screen-host/server/application/builtInScreens.mjs';

const user = { sub: 'sample', hid: 'fixture', aid: 'local', sid: 'sample', exp: 2000000000 };

export async function installStationFixtures(context, overrides = {}) {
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
      case '/api/v1/screens': return send({ screens: [] });
      case '/api/v1/admin/integrations': return send({ integrations: [] });
      case '/api/v1/admin/setup': return send({ apps: [], restartRequired: false });
      default: return send({});
    }
  });
}
