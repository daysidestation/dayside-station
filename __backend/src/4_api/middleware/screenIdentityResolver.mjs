import { admitScopedApplication, resolveRouteApp } from './permissionGate.mjs';
import { accessErrorStatus } from '../utils/accessErrorStatus.mjs';

// __backend/src/4_api/middleware/screenIdentityResolver.mjs

// Compatibility middleware. Only roomAccess can establish station identity.
export function screenIdentityResolver() {
  return (_req, _res, next) => next();
}

export default screenIdentityResolver;

// A host-only cookie is available on every HTTPS port of its hostname.
export function validateStationOrigin(value, { mappedHosts = [], ordinaryOrigins = [] } = {}) {
  if (!value) return;
  const station = new URL(value);
  if (station.protocol !== 'https:' || station.origin !== value) throw new Error('station_origin must be a canonical HTTPS origin');
  const name = url => url.hostname.replace(/\.$/, '');
  const ordinary = ordinaryOrigins.filter(Boolean).map(origin => new URL(origin));
  for (const host of mappedHosts) {
    const mapped = new URL('https://' + host);
    if (mapped.origin !== station.origin) ordinary.push(mapped);
  }
  if (ordinary.some(url => name(url) === name(station))) {
    throw new Error('station_origin requires a hostname dedicated to stations across all ports');
  }
}

// Android's native challenge exchange sends no browser Origin.
export function stationIngress(stationOrigin) {
  return (req, res, next) => {
    if (!stationOrigin || !req.secure || 'https://' + req.get('Host')?.toLowerCase() !== stationOrigin
        || (req.get('Origin') !== undefined && req.get('Origin') !== stationOrigin)) return res.sendStatus(403);
    return next();
  };
}

export function networkViewAllowed({ network, householdId, policy, screenId }) {
  return Boolean(householdId && network?.householdId === householdId && ['lan', 'vpn'].includes(network.zone)
    && Number.isSafeInteger(network.revision) && policy?.revision === network.revision
    && Array.isArray(policy.views) && policy.views.includes(screenId));
}

const sharedReads = new WeakMap();

export function admittedSharedRead(req) {
  const admission = sharedReads.get(req);
  return Boolean(admission && admission.url === req.baseUrl + req.url && admission.method === req.method
    && admission.householdId === req.householdId && !req.screen && !req.authIdentity && !req.user);
}

export function sharedScreenRead({ networkPolicy, installationHousehold, stationOrigin, appRoutes }) {
  const stationHost = stationOrigin && new URL(stationOrigin).host;
  return (req, res, next) => {
    if (!/^\/screens(?:\/|$)/i.test(req.path)) return next();
    res.set('Cache-Control', 'private, no-store');
    if (req.authIdentity || req.user || req.screen || req.get('Authorization')
      || stationHost === req.get('Host')?.toLowerCase() || /(?:^|;\s*)__Host-dayside_station=/.test(req.get('Cookie') ?? '')) return next();
    const named = /^\/screens\/([a-zA-Z0-9_-]+)$/.exec(req.path);
    if (!['GET', 'HEAD'].includes(req.method) || (!named && !['/screens', '/screens/'].includes(req.path))) return next();
    if (req.get('Origin') && req.get('Origin') !== req.protocol + '://' + req.get('Host')) return res.sendStatus(403);
    if (named && named[1] !== 'adhoc' && (req.householdId !== installationHousehold ||
      !networkViewAllowed({ network: req.network, householdId: req.householdId, screenId: named[1], policy: networkPolicy(req.householdId) }))) return res.sendStatus(403);
    sharedReads.set(req, { url: req.baseUrl + req.url, method: req.method, householdId: req.householdId });
    admitScopedApplication(req, resolveRouteApp(req.path, appRoutes ?? {}));
    return next();
  };
}

const stationRequests = new WeakMap();

function grantsPianoCollection(device, key) {
  return device.grants.some(grant => grant.action === 'piano.course.list' && grant.scope === 'resource'
    && grant.effect !== 'deny' && grant.resource?.type === 'plex-collection' && grant.resource.id === key);
}

export function admittedStationRequest(req) {
  const admission = stationRequests.get(req);
  return !!admission && admission.screen === req.screen && admission.method === req.method
    && admission.url === req.originalUrl && admission.householdId === req.householdId
    && admission.target === req.baseUrl + req.url;
}

// A station cookie may be revoked between ingress and a mounted handler.
// Check the exact action and effective path, including rewrites where Express
// retains originalUrl, then read the current grant before dispatch.
export async function currentStationRequest(req, action) {
  const admission = stationRequests.get(req);
  if (!action || !admittedStationRequest(req) || req.authIdentity || req.user ||
      admission.action !== action || !admission.current) return false;
  try {
    return await admission.current() && admittedStationRequest(req) && !req.authIdentity && !req.user;
  } catch { return false; }
}

// The station host is dedicated. Even a valid person cookie cannot widen its API.
export function roomAccess({ activitySeats, registry, stationOrigin, scopedAuth, installationHousehold, appRoutes = {}, pianoCollections = null }) {
  const origin = stationOrigin && new URL(stationOrigin);
  validateStationOrigin(stationOrigin);
  return async (req, res, next) => {
    const { householdId } = req;
    const cookies = (req.get('Cookie') ?? '').split(';').map(s => s.trim())
      .filter(s => s.startsWith('__Host-dayside_station='));
    const dedicated = origin && req.get('Host')?.toLowerCase() === origin.host;
    let station;
    const admit = (action = null) => {
      if (dedicated && req.screen) {
        const screen = Object.freeze(req.screen);
        const { id, credentialId, version } = station;
        const current = async () => {
          const latest = await registry.verifyStation(cookies[0].slice('__Host-dayside_station='.length), householdId);
          if (!latest || latest.kind !== 'device' || latest.id !== id || latest.householdId !== householdId
              || latest.credentialId !== credentialId || latest.version !== version || !scopedAuth.routes.enabledFor(req)) return false;
          if (screen.collectionKey && !grantsPianoCollection(latest, screen.collectionKey)) return false;
          if (screen.pianoCourse && !latest.grants.some(g => g.action === 'activity.record' && g.scope === 'resource'
              && g.effect !== 'deny' && g.resource.type === 'app' && g.resource.id === 'piano')) return false;
          if (screen.registryAction && !latest.grants.some(g => g.action === screen.registryAction && g.scope === 'resource'
              && g.effect !== 'deny' && g.resource.type === 'screen' && g.resource.id === id)) return false;
          if (action === 'supervision.read' || action === 'supervision.write') return Boolean(credentialId);
          const type = screen.sharedLayout ? 'screen' : 'app';
          const target = screen.sharedLayout ? id : screen.appId;
          return latest.grants.some(g => g.action === 'room.view' && g.scope === 'resource'
            && g.effect !== 'deny' && g.resource.type === type && g.resource.id === target);
        };
        stationRequests.set(req, { screen, action, method: req.method, url: req.originalUrl,
          householdId, current, target: req.baseUrl + req.url });
      }
      admitScopedApplication(req, resolveRouteApp(req.path, appRoutes));
      return next();
    };
    if (dedicated || cookies.length) {
      res.set('Cache-Control', 'private, no-store');
      if (!dedicated || !req.secure || !scopedAuth.routes.enabledFor(req)
        || (req.get('Origin') && req.get('Origin') !== stationOrigin)) return res.sendStatus(403);
      station = cookies.length === 1 && await registry.verifyStation(cookies[0].slice('__Host-dayside_station='.length), householdId);
      if (!station || station.kind !== 'device' || station.householdId !== householdId) {
        // Only a dedicated screen layout request gets an enrollment hint. Grant denials stay distinct.
        if (req.method === 'GET' && /^\/screens\/[A-Za-z0-9_-]+$/.test(req.path) && !req.user && !req.authIdentity) {
          return res.status(401).json({ pairingRequired: true });
        }
        return res.sendStatus(401);
      }
      if (req.user || req.authIdentity) return res.sendStatus(403);
      const granted = id => station.grants.some(g => g.action === 'room.view' && g.scope === 'resource'
        && g.resource.type === 'app' && g.resource.id === id);
      const registryAction = req.method === 'GET' && req.path === '/media/screens/self' ? 'media.registry.self'
        : req.method === 'POST' && req.path === '/media/screens/announce' ? 'media.registry.announce' : null;
      if (registryAction) {
        if (!granted('media') || (req.method === 'POST' && req.get('Origin') !== stationOrigin)
            || !station.grants.some(g => g.action === registryAction && g.scope === 'resource' && g.effect !== 'deny'
              && g.resource.type === 'screen' && g.resource.id === station.id)) return res.sendStatus(403);
        req.screen = { id: station.id, householdId, appId: 'media', registryAction };
        req.currentMediaStation = () => currentStationRequest(req, registryAction);
        return admit(registryAction);
      }
      const activity = /^\/(piano|fitness|school)\/activity(?:\/seat)?$/.exec(req.path)?.[1];
      if (activity && req.method === 'POST') {
        const canRecord = device => device?.kind === 'device' && device.id === station.id
          && device.householdId === householdId && ['room.view', 'activity.record'].every(action =>
            device.grants.some(g => g.action === action && g.scope === 'resource'
              && g.resource.type === 'app' && g.resource.id === activity));
        if (!activitySeats || req.get('Origin') !== stationOrigin || !canRecord(station)) return res.sendStatus(403);
        req.screen = { id: station.id, householdId, appId: activity, activity: true };
        if (req.path.endsWith('/seat')) {
          try {
            if (activity === 'piano' && Number.isSafeInteger(req.body?.dismissRevision) && req.body.dismissRevision > 0
                && typeof req.body.dismissGeneration === 'string' && req.body.dismissGeneration.length === 36
                && Object.keys(req.body).length === 2) {
              activitySeats.dismissPianoSeat(station, req.body.dismissRevision, req.body.dismissGeneration);
              return res.sendStatus(204);
            }
            const seatId = activitySeats.issueRoomSeat?.({
              hostId: householdId, stationId: station.id, activityId: activity, credential: station,
            }, req.body);
            return seatId ? res.json({ seatId }) : res.sendStatus(403);
          } catch {
            return res.sendStatus(503);
          }
        }
        req.recordRoomActivity = async appId => {
          if (!admittedStationRequest(req) || appId !== activity || !req.body
              || Object.keys(req.body).some(key => !['seatId', 'eventId'].includes(key))) return res.sendStatus(403);
          try {
            const result = await activitySeats.recordActivity({ hostId: householdId, activityId: activity,
              seatId: req.body.seatId, eventId: req.body.eventId }, req.screen, async () =>
                canRecord(await registry.verifyStation(cookies[0].split('=').slice(1).join('='), householdId)));
            if (!result) return res.sendStatus(403);
            return res.json({ groupReceipt: result.groupReceipt, heartRate: result.heartRate });
          } catch {
            return res.sendStatus(503);
          }
        };
        return admit();
      }
      if (householdId === installationHousehold) {
        const collectionKey = req.method === 'GET' && /^\/list\/plex\/([1-9]\d*)$/.exec(req.url)?.[1];
        if (collectionKey) {
          if (!granted('piano') || !grantsPianoCollection(station, collectionKey)
              || !pianoCollections?.(householdId, station.id, collectionKey)) return res.sendStatus(403);
          req.screen = { id: station.id, householdId, appId: 'piano', collectionKey };
          req.currentPianoCollection = async () => await currentStationRequest(req, 'list.read')
            && pianoCollections(householdId, station.id, collectionKey);
          return admit('list.read');
        }
        const courseRead = req.method === 'GET' && /^\/piano\/courses\/[^/]+\/playable$/.test(req.path);
        const roster = req.method === 'GET' && req.path === '/piano/users';
        const courseWrite = req.method === 'POST' && req.path === '/play/log';
        if (granted('piano') && (courseRead || courseWrite || roster)) {
          if (courseWrite && req.get('Origin') !== stationOrigin) return res.sendStatus(403);
          const action = roster ? 'piano.shared.read' : courseRead ? 'piano.read' : 'play.write';
          req.screen = { id: station.id, householdId, appId: 'piano', activity: true, pianoCourse: true };
          req.pianoCourse = (contentId, consume = true) => activitySeats?.pianoCourse?.(station, req.screen,
            courseWrite ? 'piano.course.progress' : roster ? 'piano.shared.read' : 'piano.course.read',
            () => currentStationRequest(req, action), contentId, consume);
          return admit(action);
        }
        const effect = /^\/emulator\/effects\/([A-Za-z0-9._-]+)$/.exec(req.path)?.[1];
        if (effect && req.method === 'POST') {
          const authorized = principal => principal?.kind === 'device' && principal.id === station.id
            && principal.householdId === householdId
            && principal.grants.some(g => g.action === 'room.view' && g.scope === 'resource'
              && g.resource.type === 'app' && g.resource.id === 'emulator')
            && principal.grants.some(g => g.action === 'emulator.effect.write' && g.scope === 'resource'
              && g.resource.type === 'effect' && g.resource.id === effect);
          if (req.get('Origin') !== stationOrigin || !authorized(station)) return res.sendStatus(403);
          req.screen = { id: station.id, householdId, appId: 'emulator' };
          req.currentEmulatorStation = async () => req.params.effectId === effect
            && authorized(await registry.verifyStation(cookies[0].split('=').slice(1).join('='), householdId));
          return admit();
        }
        if (granted('media') && ['GET', 'HEAD'].includes(req.method) && req.path.startsWith('/proxy/')) {
          req.screen = { id: station.id, householdId, appId: 'media' };
          req.currentMediaStation = async () => {
            const latest = await registry.verifyStation(cookies[0].split('=').slice(1).join('='), householdId);
            return latest?.id === station.id && latest.kind === 'device' && latest.householdId === householdId
              && latest.grants.some(g => g.action === 'room.view' && g.scope === 'resource'
                && g.resource.type === 'app' && g.resource.id === 'media');
          };
          return admit('proxy.read');
        }
        const device = '/device/' + station.id;
        const operation = req.method + ' ' + req.path;
        const read = ['GET ' + device, 'GET ' + device + '/screen/override'].includes(operation);
        const power = ['GET ' + device + '/screen/on', 'GET ' + device + '/screen/off'].includes(operation);
        const release = operation === 'DELETE ' + device + '/screen/override';
        // The WebView omits Origin on same-origin GETs. Fetch Metadata distinguishes
        // the legacy screen power fetch from cross-site images and navigations.
        const sameOrigin = req.get('Origin') === stationOrigin || (power && req.get('Sec-Fetch-Site') === 'same-origin');
        if (granted('piano') && (read || ((power || release) && sameOrigin))) {
          req.screen = { id: station.id, householdId, appId: 'piano', pianoDevice: true };
          return admit(power || release ? 'device.control.write' :
            req.path === device ? 'device.read' : 'device.control.read');
        }
        if (granted('party-games') && /^GET \/gaming\/environments\/party-games\/(profile|catalog)$/.test(operation)) {
          req.screen = { id: station.id, householdId, appId: 'party-games' };
          return admit('gaming.read');
        }
        if (['GET /supervision/bootstrap', 'GET /supervision/access'].includes(operation)
            || (operation === 'POST /supervision/consumer-ack' && sameOrigin)) {
          req.screen = { id: station.id, householdId, stationCredential: station.credentialId };
          return admit(req.method === 'GET' ? 'supervision.read' : 'supervision.write');
        }
      }
      if (req.method !== 'GET') return res.sendStatus(403);
      // Screen files are installation-bound. Publish only a deliberately shared layout.
      if (householdId === installationHousehold && req.path === '/screens/' + station.id
          && station.grants.some(g => g.scope === 'resource' && g.action === 'room.view'
            && g.resource.type === 'screen' && g.resource.id === station.id)) {
        req.screen = { id: station.id, householdId, sharedLayout: true };
        return admit('screens.read');
      }
      const match = /^\/screens\/([\w-]+)\/apps\/([\w-]+)$/.exec(req.path);
      const appId = req.path === '/piano/display-config' ? 'piano' : match?.[2];
      if (!appId || (match && match[1] !== station.id)
          || !granted(appId)) return res.sendStatus(403);
      req.screen = { id: station.id, householdId, appId };
      return admit(match ? 'screens.read' : 'piano.read');
    }

    if (admittedSharedRead(req) || !scopedAuth.routes.enabledFor(req)) return next();
    // Camera service events use the installed per-camera workload guard.
    // Other camera paths still require a browser session and room grant.
    if (req.method === 'POST' && /^\/camera\/[A-Za-z0-9][A-Za-z0-9_.-]{0,127}\/event$/.test(req.path)
        && householdId === installationHousehold && !req.authIdentity && !req.screen
        && typeof scopedAuth.inheritedAdmission === 'function'
        && typeof req.verifyWorkload === 'function' && /^Bearer \S+$/i.test(req.get('Authorization') ?? '')) return next();
    const prefix = req.path.split('/')[1].toLowerCase();
    if (!['camera', 'home', 'home-automation', 'home-dashboard', 'screens', 'piano'].includes(prefix)) return next();
    res.set('Cache-Control', 'private, no-store');
    const identity = req.authIdentity;
    if (!identity?.session || identity.actor?.kind !== 'account') return res.sendStatus(401);
    if (householdId !== installationHousehold || identity.householdId !== householdId) return res.sendStatus(403);
    for (const data of [req.query, req.body]) {
      if ([data?.hid, data?.household, data?.householdId, data?.homeId]
        .some(id => id !== undefined && id !== householdId)) return res.sendStatus(403);
    }
    // Some legacy GET paths operate equipment. Only known data paths
    // share the home.read grant with the dashboard.
    const home = ['home', 'home-automation'].includes(prefix);
    const readOnly = /^\/(?:home|home-automation)\/(?:entropy|weather|status|ha\/state\/[^/]+)\/?$/i.test(req.path);
    const control = !['GET', 'HEAD'].includes(req.method) || (home && !readOnly);
    if (control && (!req.secure || req.get('Origin') !== 'https://' + req.get('Host'))) return res.sendStatus(403);
    // Home dashboard writes resolve their exact configured entity/scene inside
    // the use case, then run the provider call under that resource grant.
    const dashboardCommand = prefix === 'home-dashboard' && req.method === 'POST'
      && /^\/home-dashboard\/(?:toggle|scene\/[^/]+)\/?$/.test(req.path);
    const homeAssistantCommand = ['home', 'home-automation'].includes(prefix)
      && /^\/(?:home|home-automation)\/ha\/(?:call|script\/[^/]+)\/?$/.test(req.path)
      && (req.method === 'POST' || (req.method === 'GET' && req.path.includes('/script/')));
    if (dashboardCommand || homeAssistantCommand) {
      req.roomAdmission = dashboardCommand && /^\/home-dashboard\/scene\//.test(req.path)
        ? 'home.scene.activate' : 'home.control';
      admitScopedApplication(req, resolveRouteApp(req.path, appRoutes ?? {}));
      return next();
    }
    const domain = prefix.startsWith('home') ? 'home' : prefix;
    try {
      return await scopedAuth.accessService.runAuthorized({
        ctx: { ...identity, surface: 'browser' },
        action: domain + (control ? '.control' : '.read'),
        resource: { type: 'app', id: domain, householdId },
        revalidate: () => scopedAuth.routes.isCurrent(identity) && !!scopedAuth.sessionStore.resolve({
          householdId, accountId: identity.actor.id, sid: identity.session.id,
        }),
      }, () => { req.roomAdmission = domain + (control ? '.control' : '.read'); return admit(); });
    } catch (error) {
      return res.sendStatus(accessErrorStatus(error) ?? 503);
    }
  };
}
