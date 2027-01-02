import { matcher } from './sharedScreen.mjs';

/**
 * What each background service may call with its own key. Nobody signs in as one,
 * and a key opens only the calls listed for its service.
 *
 * `live` names what it may send and hear on a live connection (liveTopics.mjs).
 * `when` limits a call further by what it asks for. `facts` holds what the
 * household configured for the service. __docs/reference/iam/background-services.md
 */
export const SERVICE_USAGE = 'background-service';

const plain = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const only = (value, names) => Object.keys(plain(value)).every(name => names.includes(name));

/** Its own speakers' plugs, and the one alert channel it was given. Nothing else in the house. */
function hubHomeCall({ body, facts }) {
  const { domain, service, data } = plain(body);
  if (!only(body, ['domain', 'service', 'data'])) return false;
  if (domain === 'switch') {
    return ['turn_on', 'turn_off'].includes(service) && only(data, ['entity_id'])
      && typeof data?.entity_id === 'string' && facts.switches.includes(data.entity_id);
  }
  return domain === 'notify' && Boolean(service) && service === facts.alertService
    && only(data, ['message']) && typeof data?.message === 'string';
}
const hubSwitch = ({ path, facts }) => facts.switches.includes(decodeURIComponent(path.replace(/\/$/, '').split('/').pop()));
const audioFile = ({ path }) => /^\/proxy\/plex\/(?:library\/parts|music)\//i.test(path) && !/\.\.|%2e|%2f|%5c/i.test(path);

const services = {
  'content-filter-worker': {
    name: 'Content filter worker',
    calls: [
      ['POST /content-filter/jobs/claim'], ['POST /content-filter/:ratingKey/jobs/:runId/progress'],
      ['POST /content-filter/:ratingKey/jobs/:runId/complete'], ['POST /content-filter/:ratingKey/jobs/:runId/usage'],
      ['POST /content-filter/clips/claim'], ['POST /content-filter/:ratingKey/clips/done'],
      ['PUT /content-filter/:ratingKey/clips/:name'], ['PUT /content-filter/:ratingKey/clips/:name/peaks'],
    ],
  },
  'playback-hub': {
    name: 'Playback hub',
    calls: [
      ...['GET', 'HEAD'].flatMap(method => [
        [`${method} /queue/:source`], [`${method} /queue/:source/*splat`],
        [`${method} /stream/:contentId{/*splat}`], [`${method} /proxy/plex/*splat`, audioFile],
      ]),
      ['POST /client-log'],
      // The same handlers are mounted under both names.
      ...['home', 'home-automation'].flatMap(root => [
        [`POST /${root}/ha/call`, hubHomeCall], [`GET /${root}/ha/state/:entityId`, hubSwitch],
      ]),
    ],
  },
  'garage-sensors': { name: 'Garage sensors', calls: [['GET /fitness'], ['GET /emulator/input/report-decoders']],
    // Its live connection: heart rate and cadence, the fingerprint reader and the box's Bluetooth.
    live: {
      sends: ['fitness', 'logging', 'fitness.transport.health', 'biometric.scan', 'fitness.unlock.result', 'fitness.enroll.progress',
        'fitness.enroll.result', 'fitness.fingerprint.quality.result', 'fitness.fingerprint.delete.result', 'bt_inventory', 'bt.pair.progress',
        'bt.remove.result', 'bt.scan.progress', 'bt.remote.key', 'display.power.result'],
      hears: ['fitness.unlock.request', 'fitness.enroll.request', 'fitness.fingerprint.delete.request', 'fitness.fingerprint.quality.request',
        'bt.pair.request', 'bt.remove', 'bt.scan.request', 'bt.inventory.request', 'display.power.request'],
    } },
  'garage-keypad': { name: 'Garage keypad', calls: [['POST /fitness/kiosk_screenshot']] },
  // The automations: buttons and tags that work the screens, and what the house reports.
  // It reads nobody's records. An approval needs its own token too, which the route checks.
  'home-assistant': {
    name: 'Home Assistant',
    calls: [
      ['GET /device/:deviceId/on'], ['GET /device/:deviceId/off'], ['GET /device/:deviceId/load'],
      ['GET /device/:deviceId/volume/:level'], ['GET /device/:deviceId/audio/:audioDevice'],
      ['GET /device/:deviceId/screen/toggle'], ['POST /device/:deviceId/screen/override'], ['POST /device/:deviceId/ambience'],
      ['GET /trigger/:location/:type/:value'], ['PUT /trigger/:location/:type/:value/note'],
      ['POST /camera/:id/event'], ['POST /fitness/garage-speaker/events'],
      ['GET /gratitude/card/print{/:location}'], ['POST /newsreporter/:id/deliver'],
      ['POST /donow/approvals/:id/approve'], ['POST /donow/approvals/:id/deny'],
    ],
  },
  // Paper screens on the wall. They have no browser to pair, so all of them share one key.
  'eink-panels': { name: 'E-ink panels', calls: [['GET /eink/:id/config'], ['GET /eink/:id/panel'], ['GET /eink/:id/action/:action']] },
  // A watch app used as a remote control. It has nobody to sign in and no browser to pair.
  'watch-remote': { name: 'Watch remote', calls: [['POST /device/:deviceId/input']] },
  // The scripts that ask whether anybody is using the house before a deploy or a cleanup.
  'house-upkeep': {
    name: 'House upkeep',
    calls: [['GET /fitness/emergency'], ['GET /arcade-game-sessions/open'], ['GET /content-filter/jobs'], ['GET /school/reading/session']],
  },
  // `dscli device`, on the computer of whoever looks after the devices.
  'device-operator': {
    name: 'Device operator',
    calls: [['GET /fleet/devices'], ['GET /fleet/hardware'], ['GET /fleet/:id'], ['GET /fleet/:id/screen-checks'], ['GET /fleet/:id/screen-checks/:build/:page'], ['POST /fleet/:id/commands'], ['PUT /fleet/:id/package/:digest'], ['GET /device'], ['GET /device/config'], ['GET /fitness'],
      ['GET /device/:deviceId/on'], ['GET /device/:deviceId/off'], ['GET /device/:deviceId/volume/:level']],
    // `dscli device notes` plays a Linux terminal's keyboard, as the MIDI recorder at the keyboard does.
    live: { sends: ['piano@midi'] },
  },
};

export const BACKGROUND_SERVICES = Object.freeze(Object.fromEntries(Object.entries(services).map(([id, { name, calls, live = {} }]) =>
  [id, Object.freeze({ id, name, live: Object.freeze({ sends: Object.freeze(live.sends ?? []), hears: Object.freeze(live.hears ?? []) }), calls: Object.freeze(calls.map(([entry, when = null]) => {
    const [method, path] = entry.split(' ');
    return Object.freeze({ method, path, pattern: matcher(path), operation: `${method} /api/v1${path}`, when });
  })) })])));

/** The listed calls this request may be. The dispatcher accepts only the one Express selected. */
export function serviceMatches(id, { method, path, body, facts }) {
  if (!Object.hasOwn(BACKGROUND_SERVICES, id ?? '')) return [];
  return BACKGROUND_SERVICES[id].calls.filter(call => {
    if (call.method !== method || !call.pattern.test(path)) return false;
    // A request that cannot be read is refused.
    try { return !call.when || call.when({ path, body, facts }) === true; } catch { return false; }
  });
}
