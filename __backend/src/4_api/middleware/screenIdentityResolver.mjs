import { sha256Bytes } from '#system/utils/sha256.mjs';
import { DISPATCH_KEY, extensionOrigin } from '#shared-contracts/devices/dispatchExtension.mjs';
import { matchesAdmittedTarget } from '../utils/admittedTarget.mjs';
import { markHttpMiddleware } from '#system/http/terminalHttpMount.mjs';
import { admitScopedApplication, resolveRouteApp } from './permissionGate.mjs';
import { accessErrorStatus } from '../utils/accessErrorStatus.mjs';
import { isServiceRequest } from './serviceAccess.mjs';

// __backend/src/4_api/middleware/screenIdentityResolver.mjs

/**
 * Screens never sign in. A screen is identified by the device id it already sends
 * (`X-Dayside-Device: fleet:<name>`, see deviceResolver), and only when that name is
 * declared in the household's devices.yml and the request arrives over the house network.
 *
 * Sets `req.screen = { id }` and nothing else: it is NOT a sign-in. `req.user` stays
 * unset, so every route that requires a signed-in person (admin, migration, editing)
 * still refuses a screen. Only routes that opt in through `screenOrUserViewerFor`
 * (showing an agenda, starting its activities) accept it.
 *
 * Fails closed: an unreadable device registry identifies no screen.
 */
export function screenIdentityResolver({ isDeclaredScreen, scoped = () => false, logger = null, observe = null, clock = Date.now }) {
  if (typeof isDeclaredScreen !== 'function') throw new Error('isDeclaredScreen is required');
  const announced = new Set();
  let currentHour;
  return (req, _res, next) => {
    if (req.screen || scoped(req) || req.user || !req.isLocal || req.deviceIdSource !== 'header') return next();
    const deviceId = req.deviceId;
    if (typeof deviceId !== 'string' || !deviceId.startsWith('fleet:')) return next();
    const id = deviceId.slice('fleet:'.length);
    let declared = false;
    try { declared = isDeclaredScreen(id, req.householdId) === true; }
    catch (error) { logger?.warn?.('auth.screen.registry_unreadable', { error: error.message }); }
    if (!declared) return next();
    req.screen = { id };
    const lastSeen = clock();
    const hour = Math.floor(lastSeen / 3_600_000);
    if (hour !== currentHour) {
      announced.clear();
      currentHour = hour;
    }
    const key = JSON.stringify([req.householdId, id]);
    if (!announced.has(key)) {
      announced.add(key);
      logger?.info?.('auth.screen.identified', { screen: id, householdId: req.householdId });
      observe?.({ householdId: req.householdId, id, lastSeen });
    }
    next();
  };
}

export default screenIdentityResolver;

/** The shared-room permission a path answers to, or null. */
export function roomOperation(req) {
  const prefix = req.path.split('/')[1].toLowerCase();
  if (!['camera', 'home', 'home-automation', 'home-dashboard', 'screens', 'piano'].includes(prefix)) return null;
  // Some legacy GET paths operate equipment. Only known data paths
  // share the home.read grant with the dashboard.
  const home = ['home', 'home-automation'].includes(prefix);
  const readOnly = /^\/(?:home|home-automation)\/(?:entropy|weather|status|ha\/state\/[^/]+)\/?$/i.test(req.path);
  const control = !['GET', 'HEAD'].includes(req.method) || (home && !readOnly);
  const domain = prefix.startsWith('home') ? 'home' : prefix;
  return { control, domain, action: domain + (control ? '.control' : '.read') };
}

/**
 * What a person is asked for at a shared room's door. The room permissions are
 * declared for routers, and a permission held through a role is granted for the
 * kind of thing it is declared for: asking for anything else turns away
 * everybody whose permission came from a role.
 */
export const roomResource = (domain, householdId) => ({ type: 'router', id: domain, householdId });

// Identity evidence for the station bootstrap capture. A replacement at the
// same mount path cannot attest to this factory's secure-origin gate.
const stationIngressHandlers = new WeakSet();

export function isStationIngress(handler) {
  return stationIngressHandlers.has(handler);
}

const DISPATCH = extensionOrigin(sha256Bytes(Buffer.from(DISPATCH_KEY, 'base64')));
const DISPATCH_STEPS = new Set(['/pair', '/challenge', '/session']);

// Dispatch is a client with a key of its own, and Chromium names it in Origin, which no web page can do. It signs in
// like any screen and gets nothing else here: no cookie of the browser's counts for it, and it is given none.
const fromDispatch = req => req.get('Origin') === DISPATCH && req.method === 'POST' && DISPATCH_STEPS.has(req.path)
  && req.get('Cookie') === undefined && req.body?.browser === undefined;

// Android's native challenge exchange sends no browser Origin.
// Screens pair at whatever secure address the station answers on.
// `enforce: false` (access mode off or warn) lets another origin through and logs it, as the access rules do; TLS is asked
// for in every mode, since a screen's session is in the answer. Web pages of other sites are refused before this, by crossSiteGuard.
export function stationIngress({ enforce = true, logger = null } = {}) {
  const handler = markHttpMiddleware((req, res, next) => {
    const here = 'https://' + req.get('Host')?.toLowerCase();
    if (!req.secure) return res.sendStatus(403);
    const origin = req.get('Origin');
    if (origin === undefined || origin === here || fromDispatch(req)) return next();
    if (enforce) return res.sendStatus(403);
    logger?.sampled?.('access.station.would_refuse', { step: req.path, origin: origin.slice(0, 200) }, { maxPerMinute: 20 });
    return next();
  });
  stationIngressHandlers.add(handler);
  return handler;
}

const stationRequests = new WeakMap();

/** Where a person signs in, on a paired screen as anywhere else. */
export const isSignInPath = path => /^\/auth(?:\/|$)/i.test(path);

export function admittedStationRequest(req) {
  const admission = stationRequests.get(req);
  return !!admission && admission.screen === req.screen && admission.method === req.method
    && admission.url === req.originalUrl && admission.householdId === req.householdId
    && matchesAdmittedTarget(req, admission.target);
}

// Return a verifier only for the exact admitted activity route. The device
// dispatcher still checks the credential, resource, policy and projection.
export function stationActivityVerifier(req, action) {
  const admission = stationRequests.get(req);
  return admittedStationRequest(req) && admission.action === action ? admission.verifyActivity : null;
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

/** Whether this request was let in as a shared screen, by its reviewed list. */
export const isSharedScreenRequest = req => Boolean(stationRequests.get(req)?.shared);

/**
 * The second check, at the handler: `operations` are the mounted routes the
 * handler serves. Grants are read again, so a revoked screen stops here.
 */
export async function currentSharedScreen(req, operations) {
  const admission = stationRequests.get(req);
  const unchanged = () => admission?.shared && admittedStationRequest(req) && !req.authIdentity && !req.user;
  if (!unchanged()) return false;
  try {
    const allowed = await admission.shared();
    if (!unchanged()) return false;
    const matches = allowed.filter(row => operations.includes(row.operation));
    if (!matches.length) return false;
    req.screenAccess = { operations: matches, revision: admission.version };
    return true;
  } catch { return false; }
}

/** Resolve only verified station evidence. A LAN device header alone also
 * sets req.screen, so it can never establish authority here. */
export function pianoStationResolver(pagesScreen, sharedScreenAreas) {
  if (pagesScreen && typeof sharedScreenAreas !== 'function') throw new Error('sharedScreenAreas is required');
  return async req => {
    const operation = req.method + ' /api/v1/piano' + req.route.path;
    const station = pagesScreen ? await pagesScreen(req)
      : await currentSharedScreen(req, [operation]) && req.screen;
    if (!station || station.householdId !== req.householdId ||
        (pagesScreen && !req.openAtHome && !sharedScreenAreas(station.grants ?? []).some(area => area.id === 'piano' && area.act)) ||
        (req.deviceIdSource === 'header' && req.deviceId !== 'fleet:' + station.id)) return null;
    return { id: station.id, householdId: station.householdId };
  };
}

// Only the content-trim dispatcher can request workload proof from a station
// admission. Both targets are fixed by the verified station and its household.
export async function verifyStationContentTrim(req, action, resource) {
  const admission = stationRequests.get(req);
  const eligible = () => admittedStationRequest(req) && !req.authIdentity && !req.user
    && admission?.action === 'device.content-trim.write' && req.method === 'PUT'
    && req.params?.deviceId === admission.screen.id
    && resource?.householdId === admission.householdId
    && (req.deviceIdSource !== 'header' || req.deviceId === 'fleet:' + admission.screen.id)
    && ((action === 'device.content-trim.write' && resource.type === 'content-trims' && resource.id === admission.householdId)
      || (action === 'device.control.write' && resource.type === 'device' && resource.id === admission.screen.id));
  if (!eligible() || !admission.verifyContentTrim) return null;
  const principal = await admission.verifyContentTrim(action, resource);
  return eligible() ? principal : null;
}

/**
 * Lets a paired screen through to what its areas allow.
 *
 * Screens share the station's address with everyone else. Someone who signs in on a
 * screen is then that person until they sign out, and a request is never both: a
 * screen's cookie beside a person's sign-in counts for nothing.
 */
export function roomAccess({ sharedScreen, activitySeats, registry, scopedAuth, installationHousehold, appRoutes = {} }) {
  // The shared-screen policy (application layer) is handed in by whoever mounts this.
  const { sharedScreenAreas, sharedScreenMatches } = sharedScreen;
  const activities = ['piano', 'fitness', 'school'];
  const seatAction = 'activity.record';
  const seats = activities.map(activity => ({
    method: 'POST', path: `/${activity}/activity/seat`,
  }));
  const catalog = scopedAuth.catalog;
  if (seats.length && typeof activitySeats?.issueRoomSeat === 'function' && catalog) {
    catalog.registerAction({
      id: seatAction, scope: 'household', callerKinds: ['device'], surfaces: ['kiosk', 'room'], proof: ['device'],
    });
    for (const seat of seats) {
      seat.binding = catalog.registerSurface({
        surfaceId: 'http.household-identity', channel: 'http', operation: seat.method + ' /api/v1' + seat.path,
        owner: 'household-identity', action: seatAction, kind: 'command', effectTarget: 'activity.seat',
      });
    }
  }
  const activityPath = new RegExp(`^/(${activities.join('|')})/activity(?:/seat)?$`);
  return markHttpMiddleware(async (req, res, next) => {
    const { householdId } = req;
    const cookies = (req.get('Cookie') ?? '').split(';').map(s => s.trim())
      .filter(s => s.startsWith('__Host-dayside_station='));
    const host = req.get('Host')?.toLowerCase();
    const stationOrigin = 'https://' + host;
    const isPerson = Boolean(req.user || req.authIdentity);
    let station = null;
    // Signing in is the one thing beyond a screen's areas, and works whatever its pairing.
    if (cookies.length && req.secure && !isPerson && !isSignInPath(req.path) && scopedAuth.routes.enabledFor(req)) {
      if (cookies.length === 1) station = await registry.verifyStation(cookies[0].split('=').slice(1).join('='), householdId);
      if (station?.kind !== 'device' || station.householdId !== householdId) {
        res.set('Cache-Control', 'private, no-store');
        return res.sendStatus(401);
      }
    }
    const admit = (action = null, verifyActivity = null, verifyContentTrim = null, shared = null) => {
      if (station && req.screen) {
        const screen = Object.freeze(req.screen);
        const { id, credentialId, version } = station;
        const current = async () => {
          const latest = await registry.verifyStation(cookies[0].slice('__Host-dayside_station='.length), householdId);
          if (!latest || latest.kind !== 'device' || latest.id !== id || latest.householdId !== householdId
              || latest.credentialId !== credentialId || latest.version !== version || !scopedAuth.routes.enabledFor(req)) return false;
          if (action === 'supervision.read' || action === 'supervision.write') return Boolean(credentialId);
          const type = screen.sharedLayout ? 'screen' : 'app';
          const target = screen.sharedLayout ? id : screen.appId;
          return latest.grants.some(g => g.action === 'room.view' && g.scope === 'resource'
            && g.effect !== 'deny' && g.resource.type === type && g.resource.id === target);
        };
        stationRequests.set(req, { screen, version, action, method: req.method, url: req.originalUrl, householdId,
          current: verifyContentTrim || shared ? null : current, shared, verifyActivity, verifyContentTrim, target: req.baseUrl + req.url });
      }
      admitScopedApplication(req, resolveRouteApp(req.path, appRoutes));
      return next();
    };
    if (station) {
      res.set('Cache-Control', 'private, no-store');
      if (req.get('Origin') && req.get('Origin') !== stationOrigin) return res.sendStatus(403);
      const granted = id => station.grants.some(g => g.action === 'room.view' && g.scope === 'resource'
        && g.resource.type === 'app' && g.resource.id === id);
      const activity = activityPath.exec(req.path)?.[1];
      if (activity && req.method === 'POST') {
        const canRecord = device => device?.kind === 'device' && device.id === station.id
          && device.householdId === householdId && ['room.view', seatAction].every(action =>
            device.grants.some(g => g.action === action && g.scope === 'resource'
              && g.resource.type === 'app' && g.resource.id === activity));
        if (!activitySeats || req.get('Origin') !== stationOrigin || !canRecord(station)) return res.sendStatus(403);
        req.screen = { id: station.id, householdId, appId: activity, activity: true };
        if (req.path.endsWith('/seat')) {
          // A reviewed contract may join this exact registered seat handler.
          // The original binding and both current station grants remain mandatory.
          const binding = seats.find(seat => seat.path === req.path)?.binding;
          if (catalog && (!binding || catalog.surface(binding) !== binding ||
              binding.operation !== req.method + ' ' + req.baseUrl.toLowerCase() + req.path)) return res.sendStatus(403);
          try {
            const seatId = activitySeats.issueRoomSeat?.({
              hostId: householdId, stationId: station.id, activityId: activity,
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
        const activities = /^\/device(?:\/([A-Za-z0-9][A-Za-z0-9_.-]{0,127}))?\/activities$/.exec(req.path);
        if (activities && ['GET','POST'].includes(req.method)) {
          const write = req.method === 'POST';
          const targetId = activities[1];
          if (req.get('Authorization') !== undefined || !station.credentialId ||
              (write && (targetId !== station.id || req.get('Origin') !== stationOrigin))) return res.sendStatus(403);
          const action = write ? 'device.write' : 'device.read';
          const credential = cookies[0].slice('__Host-dayside_station='.length);
          req.screen = { id:station.id, householdId };
          return admit(action, async (operation,target) => {
            if (operation !== action || target?.householdId !== householdId || req.user || req.authIdentity
                || !admittedStationRequest(req) || !scopedAuth.routes.enabledFor(req)) return null;
            if (targetId ? target.type !== 'device' || target.id !== targetId
              : target.type !== 'device' && !(target.type === 'fleet' && target.id === householdId)) return null;
            const proof = await registry.verifyWorkload({credential,operation,target});
            return proof?.credentialId === station.credentialId && proof.version === station.version
              && proof.bindingRevision === station.bindingRevision && proof.id === station.id
              && admittedStationRequest(req) ? proof : null;
          });
        }
        const effect = /^\/emulator\/effects\/([A-Za-z0-9._-]+)$/.exec(req.path)?.[1];
        if (effect && req.method === 'POST') {
          // A grant for this one effect. A games screen without one uses the list below.
          const authorized = principal => principal?.kind === 'device' && principal.id === station.id
            && principal.householdId === householdId
            && principal.grants.some(g => g.action === 'room.view' && g.scope === 'resource'
              && g.resource.type === 'app' && g.resource.id === 'emulator')
            && principal.grants.some(g => g.action === 'emulator.effect.write' && g.scope === 'resource'
              && g.resource.type === 'effect' && g.resource.id === effect);
          if (req.get('Origin') !== stationOrigin) return res.sendStatus(403);
          if (authorized(station)) {
            req.screen = { id: station.id, householdId, appId: 'emulator' };
            req.currentEmulatorStation = async () => req.params.effectId === effect
              && authorized(await registry.verifyStation(cookies[0].split('=').slice(1).join('='), householdId));
            return admit();
          }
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
        if (operation === 'PUT ' + device + '/mix/content-trim') {
          const cookie = req.get('Cookie');
          const currentOrigin = () => req.secure && req.get('Host')?.toLowerCase() === host
            && req.get('Origin') === stationOrigin && req.get('Cookie') === cookie
            && scopedAuth.routes.enabledFor(req);
          if (!currentOrigin() || !station.credentialId) return res.sendStatus(403);
          const verifyContentTrim = async (action, target) => {
            if (!currentOrigin()) return null;
            const latest = await registry.verifyWorkload({
              credential: cookies[0].slice('__Host-dayside_station='.length), operation: action, target,
            });
            return currentOrigin() && latest && ['id', 'kind', 'householdId', 'credentialId', 'version', 'bindingRevision']
              .every(key => latest[key] === station[key]) ? latest : null;
          };
          req.screen = { id: station.id, householdId };
          return admit('device.content-trim.write', null, verifyContentTrim);
        }
        const read = ['GET ' + device, 'GET ' + device + '/screen/override'].includes(operation);
        const power = ['GET ' + device + '/screen/on', 'GET ' + device + '/screen/off'].includes(operation);
        const release = operation === 'DELETE ' + device + '/screen/override';
        // The WebView omits Origin on same-origin GETs. Fetch Metadata distinguishes
        // the legacy screen power fetch from cross-site images and navigations.
        const sameOrigin = req.get('Origin') === stationOrigin || (power && req.get('Sec-Fetch-Site') === 'same-origin');
        // A screen paired with areas holds a grant for itself and uses the list below.
        const paired = station.grants.some(g => g.action === 'device.write' && g.scope === 'resource'
          && g.resource.type === 'device' && g.resource.id === station.id);
        if (granted('piano') && !paired && (read || ((power || release) && sameOrigin))) {
          req.screen = { id: station.id, householdId, appId: 'piano', pianoDevice: true };
          return admit(power || release ? 'device.control.write' :
            req.path === device ? 'device.read' : 'device.control.read');
        }
        // Looking only. A screen that may host uses the list below.
        const hosts = sharedScreenAreas(station.grants).some(area => area.id === 'party-games' && area.act);
        if (granted('party-games') && !hosts && /^GET \/gaming\/environments\/party-games\/(profile|catalog)$/.test(operation)) {
          req.screen = { id: station.id, householdId, appId: 'party-games' };
          return admit('gaming.read');
        }
        if (['GET /supervision/bootstrap', 'GET /supervision/access'].includes(operation)
            || (operation === 'POST /supervision/consumer-ack' && sameOrigin)) {
          req.screen = { id: station.id, householdId, stationCredential: station.credentialId };
          return admit(req.method === 'GET' ? 'supervision.read' : 'supervision.write');
        }
      }
      // The reviewed list for screens that nobody signs in on. The older
      // operations above keep their own checks.
      if (householdId === installationHousehold && req.get('Authorization') === undefined) {
        const { method, path } = req;
        // A picked name must be someone in this household. `guest` keeps no records.
        const isMember = person => person === 'guest' || (typeof person === 'string'
          && [scopedAuth.directory?.member(householdId, person), scopedAuth.directory?.storageOwner(householdId, person)].some(row => row?.active));
        const inputs = [req.query, req.body];
        const matches = grants => sharedScreenMatches({ method, path, screenId: station.id, grants, inputs, isPerson: isMember });
        const acts = matches(station.grants);
        const foreign = [req.query, req.body].some(data => [data?.hid, data?.household, data?.householdId, data?.homeId]
          .some(id => id != null && id !== householdId));
        // A page elsewhere could load an image from a GET that operates something.
        const ownPage = req.get('Origin') === stationOrigin || (method === 'GET' && req.get('Sec-Fetch-Site') === 'same-origin');
        if (acts.length && !foreign && (acts.every(row => row.kind === 'view') || ownPage)) {
          const { id, credentialId, version } = station;
          req.screen = { id, householdId, shared: true };
          return admit(null, null, null, async () => {
            const latest = await registry.verifyStation(cookies[0].slice('__Host-dayside_station='.length), householdId);
            return latest?.kind === 'device' && latest.id === id && latest.householdId === householdId
              && latest.credentialId === credentialId && latest.version === version && scopedAuth.routes.enabledFor(req)
              ? matches(latest.grants) : [];
          });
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

    if (!scopedAuth.routes.enabledFor(req)) return next();
    // An enrolled background service was already held to its own list.
    if (isServiceRequest(req)) return next();
    // Camera service events use the installed per-camera workload guard.
    // Other camera paths still require a browser session and room grant.
    if (req.method === 'POST' && /^\/camera\/[A-Za-z0-9][A-Za-z0-9_.-]{0,127}\/event$/.test(req.path)
        && householdId === installationHousehold && !req.authIdentity && !req.screen
        && typeof scopedAuth.inheritedAdmission === 'function'
        && typeof req.verifyWorkload === 'function' && /^Bearer \S+$/i.test(req.get('Authorization') ?? '')) return next();
    if (!roomOperation(req)) return next();
    res.set('Cache-Control', 'private, no-store');
    const identity = req.authIdentity;
    if (!identity?.session || identity.actor?.kind !== 'account') return res.sendStatus(401);
    if (householdId !== installationHousehold || identity.householdId !== householdId) return res.sendStatus(403);
    for (const data of [req.query, req.body]) {
      if ([data?.hid, data?.household, data?.householdId, data?.homeId]
        .some(id => id != null && id !== householdId)) return res.sendStatus(403);
    }
    const { control, domain, action } = roomOperation(req);
    if (control && (!req.secure || req.get('Origin') !== 'https://' + req.get('Host'))) return res.sendStatus(403);
    try {
      return await scopedAuth.accessService.runAuthorized({
        ctx: { ...identity, surface: 'browser' },
        action,
        resource: roomResource(domain, householdId),
        revalidate: () => scopedAuth.routes.isCurrent(identity) && !!scopedAuth.sessionStore.resolve({
          householdId, accountId: identity.actor.id, sid: identity.session.id,
        }),
      }, () => { req.roomAdmission = action; return admit(); });
    } catch (error) {
      return res.sendStatus(accessErrorStatus(error) ?? 503);
    }
  }, seats);
}
