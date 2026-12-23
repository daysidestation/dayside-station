/**
 * What an enrolled screen may open with nobody signed in.
 *
 * Each area is the app id of a `room.view` grant. `view` needs that grant. `act`
 * also needs `activity.record` for the same area. `:self` stands for the screen's
 * own device id, so a screen can never name another device.
 *
 * Every entry is a reviewed operation. Leave out anything about one person's
 * money, health, life history or messages, and anything that administers the
 * household. __docs/reference/iam/shared-screens.md
 */
const media = {
  view: [
    'GET /list', 'GET /list/:source{/*splat}', 'GET /queue/:source', 'GET /queue/:source/*splat',
    'GET /play/:source', 'GET /play/:source/*splat', 'GET /play/plex/mpd/:id',
    'GET /display/:source', 'GET /display/:source/*splat', 'GET /info/:source', 'GET /info/:source/*splat',
    'GET /siblings/:source', 'GET /siblings/:source/*splat', 'GET /item/:source{/*splat}',
    'GET /content/:source/image/:id', 'GET /content/:source/info/:id{/:modifiers}', 'GET /content/item/:source{/*splat}',
    'GET /content/playables/:source{/*splat}', 'GET /content/schedule/:source',
    'GET /local-content/collection-cover/:adapter/:collection', 'GET /local-content/collection-cover/:adapter/:collection/*splat',
    'GET /local-content/collection-icon/:adapter/:collection', 'GET /local-content/collection/:name', 'GET /local-content/cover{/*splat}',
    'GET /local-content/hymn/:number', 'GET /local-content/poem/*splat', 'GET /local-content/primary/:number',
    'GET /local-content/scripture/*splat', 'GET /local-content/talk/*splat',
    'GET /local/thumbnail{/*splat}', 'GET /local/stream{/*splat}',
    'GET /stream/:contentId{/*splat}', 'GET /stream/ambient/:id', 'GET /stream/readalong/:collection{/*splat}',
    'GET /stream/singalong/:collection/:id',
    'GET /track/chapters/:source{/*splat}', 'GET /track/levels/:source{/*splat}', 'GET /track/lyrics/:source{/*splat}',
    'GET /text/item/:source{/*splat}', 'GET /provenance/:ratingKey', 'GET /provenance/logo/:provider',
    'GET /art/featured', 'GET /art/preset/:key', 'GET /art/ambiance/:profile/featured', 'GET /art/ambiance/:profile/tracks',
    'GET /canvas/current', 'GET /canvas/image/*splat', 'GET /config/player', 'GET /livestream/:channel', 'GET /livestream/:channel/listen',
  ],
  act: ['POST /play/log', 'POST /playback/outcomes', 'POST /item/menu-log', 'POST /list/menu-log', 'POST /stream/release'],
};

const home = {
  view: [
    'GET /home/weather', 'GET /home/entropy', 'GET /home/status', 'GET /home/events',
    'GET /home-automation/weather', 'GET /home-automation/entropy', 'GET /home-automation/status', 'GET /home-automation/events',
    'GET /household/roster', 'GET /entitlements', 'GET /entropy', 'GET /entropy/:source',
  ],
  act: ['GET /home/keyboard{/:keyboard_id}', 'GET /home-automation/keyboard{/:keyboard_id}',
    'POST /home/ha/script/:scriptId', 'POST /home-automation/ha/script/:scriptId'],
};

const fitness = {
  view: [
    'GET /fitness', 'GET /fitness/emergency', 'GET /fitness/equipment_fan/status', 'GET /fitness/exercises',
    'GET /fitness/exercises/:slug', 'GET /fitness/exercises/taxonomy', 'GET /fitness/governed-content', 'GET /fitness/menu-music',
    'GET /fitness/menu/:id', 'GET /fitness/presence', 'GET /fitness/reflex-ball/board', 'GET /fitness/remote-buttons',
    'GET /fitness/reward-episodes', 'GET /fitness/reward-episodes/:childId/options', 'GET /fitness/show/:id',
    'GET /fitness/show/:id/playable', 'GET /fitness/skyline-glider/courses', 'GET /fitness/skyline-glider/world',
    'GET /fitness/skyline-invaders/levels', 'GET /fitness/skyline-invaders/world', 'GET /fitness/suggestions', 'GET /fitness/workouts',
    'GET /fitness/workouts/:id', 'GET /fitness/workouts/:id/run', 'GET /fitness/zone_led/metrics', 'GET /fitness/zone_led/status',
    'GET /fitness/sessions', 'GET /fitness/sessions/dates', 'GET /fitness/sessions/:sessionId', 'GET /fitness/sessions/episode-history',
    'GET /fitness/resumable', 'GET /fitness/playback-budgets', 'GET /fitness/session_lock/:sessionId',
    'GET /fitness/cycle-races', 'GET /fitness/cycle-races/:raceId', 'GET /fitness/cycle-races/ladder',
    'GET /fitness/cycle-races/rival-pool', 'GET /fitness/cycle-races/personal-bests',
    'GET /earnings/standings', 'GET /earnings/gems', 'GET /earnings/workout/:sessionId/paid',
  ],
  act: [
    'POST /fitness/ambience/:id/effect/:effectId', 'POST /fitness/ambience/:id/start', 'POST /fitness/ambience/:id/stop',
    'POST /fitness/dance/accent', 'POST /fitness/dance/bpm', 'POST /fitness/dance/start', 'POST /fitness/dance/stop',
    'POST /fitness/emergency/abort', 'POST /fitness/emergency/commit', 'POST /fitness/emergency/release',
    'POST /fitness/equipment_fan', 'POST /fitness/equipment_fan/reset', 'POST /fitness/garage-human-activity',
    'POST /fitness/garage-speaker/events', 'POST /fitness/reflex-ball/scan-window',
    'POST /fitness/reward-episodes/:childId/claim', 'POST /fitness/reward-episodes/:childId/complete',
    'POST /fitness/reward-episodes/:childId/resume', 'POST /fitness/reward-episodes/:childId/scan',
    'POST /fitness/workouts/run', 'POST /fitness/zone_led', 'POST /fitness/zone_led/reset',
    'POST /fitness/live-session/claim', 'DELETE /fitness/live-session', 'POST /fitness/session_lock', 'DELETE /fitness/session_lock',
    'POST /fitness/save_session', 'POST /fitness/save_screenshot', 'POST /fitness/sessions/:sessionId/end',
    'POST /fitness/sessions/:sessionId/timelapse', 'POST /fitness/sessions/:sessionId/strength', 'POST /fitness/voice_memo',
    'POST /fitness/cycle-races', 'POST /fitness/playback-budgets/observe',
    'POST /fitness/reflex-ball/runs', 'POST /fitness/skyline-glider/runs', 'POST /fitness/skyline-invaders/runs',
  ],
};

/** Any enrolled screen, whatever its areas: its own controls and the pictures every page uses. */
const own = {
  view: ['GET /auth/context', 'GET /device/:self', 'GET /device/:self/mix', 'GET /device/:self/volume', 'GET /static/art/*splat', 'GET /static/entropy/:icon',
    'GET /static/equipment/:id', 'GET /static/img/*splat', 'GET /static/users/:id'],
  act: ['PUT /device/:self/mix/surface', 'GET /device/:self/volume/:level'],
};

const areas = { media, home, fitness };
const anyArea = null;

const literal = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The mounted route notation, as an expression over a request path. */
function matcher(path, screenId) {
  let source = '';
  for (const part of path.match(/\{[^}]*\}|:self|:\w+|\*\w+|[^:*{]+/g)) {
    if (part.startsWith('{')) source += part.startsWith('{/*') ? '(?:/.+)?' : '(?:/[^/]+)?';
    else if (part === ':self') source += literal(screenId);
    else if (part.startsWith(':')) source += '[^/]+';
    else if (part.startsWith('*')) source += '.+';
    else source += literal(part);
  }
  return new RegExp('^' + source + '/?$', 'i');
}

const rows = Object.entries({ ...areas, own }).flatMap(([area, kinds]) => ['view', 'act'].flatMap(kind =>
  kinds[kind].map(entry => {
    const [method, path] = entry.split(' ');
    return Object.freeze({ area: area === 'own' ? anyArea : area, kind, method, path,
      operation: `${method} /api/v1${path.replace(':self', ':deviceId')}` });
  })));

/** Every reviewed operation, for the inventory, warning mode and tests. */
export const sharedScreenOperations = () => rows;
const areaByOperation = new Map(rows.map(row => [row.operation, row.area ?? 'any']));
/** The area that would open this operation to an enrolled screen, `any` for every screen, or null. */
export const sharedScreenArea = operation => areaByOperation.get(operation) ?? null;
export const SHARED_SCREEN_AREAS = Object.freeze(Object.keys(areas));

const AREA_ACTIONS = ['room.view', 'activity.record'];

/** The grants for a screen's chosen areas, or null when the choice is not valid. */
export function sharedScreenGrants(screenId, chosen) {
  if (!Array.isArray(chosen) || !chosen.length || new Set(chosen.map(row => row?.id)).size !== chosen.length
      || !chosen.every(row => Object.hasOwn(areas, row?.id ?? '') && typeof row.act === 'boolean')) return null;
  const allow = (name, action, resource) => ({ id: `screen.${name}.${action}`, action, scope: 'resource', effect: 'allow',
    grantee: { kind: 'device', id: screenId }, resource });
  // Every screen reports what it is showing, and only for itself.
  return [...['device.read', 'device.write'].map(action => allow('self', action, { type: 'device', id: screenId })),
    ...chosen.flatMap(({ id, act }) => AREA_ACTIONS.slice(0, act ? 2 : 1).map(action => allow(id, action, { type: 'app', id })))];
}

/** The areas a screen holds, in the form an administrator chooses them. */
export const sharedScreenAreas = grants => SHARED_SCREEN_AREAS.filter(id => holds(grants, 'room.view', id))
  .map(id => ({ id, act: holds(grants, 'activity.record', id) }));

const holds = (grants, action, area) => grants.some(grant => grant.action === action && grant.scope === 'resource'
  && grant.effect !== 'deny' && grant.resource?.type === 'app' && (area ? grant.resource.id === area : Object.hasOwn(areas, grant.resource.id)));

const permits = (grants, { area, kind }) => holds(grants, 'room.view', area)
  && (kind === 'view' || holds(grants, 'activity.record', area));

/**
 * The reviewed operations this request may be, for this screen's current grants.
 * A path can fit more than one pattern. The dispatcher accepts only the one that
 * Express really selected, and only when it is in this list.
 */
export function sharedScreenMatches({ method, path, screenId, grants }) {
  return rows.filter(row => row.method === method && permits(grants, row) && matcher(row.path, screenId).test(path));
}
