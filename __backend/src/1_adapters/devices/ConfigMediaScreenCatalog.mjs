/**
 * ConfigMediaScreenCatalog — the screens devices.yml declares, as the screen
 * registry sees them (`fleet:<key>`, name, room, type).
 *
 * A device is a media screen when it can be sent content: it has
 * `content_control`, a `fleet` lane, a `plex` client identity, or a playback
 * device type. Cameras, scanners, relays, printers and MIDI gear are not.
 * `wakeable` = something at home can turn its screen on before content loads:
 * `device_control` (a TV's power), or a `content_control` whose adapter wakes
 * the screen in prepareForContent (the Dayside Station app, for a tablet that is its
 * own display). A sleeping wakeable screen can still be sent content.
 * `power` = what a remote's power button toggles: 'device' (device_control,
 * GET /device/<id>/toggle, a TV's power), 'screen' (the Dayside Station app turns
 * its own display on and off, GET /device/<id>/screen/toggle), or null.
 * `shortName` = devices.yml `short_name`, what a target chip says ("Piano" for
 * "Piano Tablet"); left out when not set.
 * `preposition` = devices.yml `preposition`, how a place is said with the short
 * name ("in" office, "on" piano): 'in' or 'on'. A bare `on` is YAML 1.1's `true`,
 * read as 'on'; left out when not set (readers say "on").
 * `volume` = home can step the screen's hardware level (GET /device/<id>/volume/+
 * and /-): a `volume:` block, whose provider either reads the level back and
 * sets the next notch (dayside-android) or steps on its own (homeassistant,
 * a TV's media_player).
 * `controls` = the picture controls a remote may offer at its top level: `fit`
 * (fit / zoom / fill) and `fullscreen` (the player's own fullscreen). devices.yml
 * `remote_controls: [fit, fullscreen]` says it; without one, a screen takes fit
 * and a speaker takes none. Unknown words are dropped.
 *
 * devices.yml stays read-only here: names and rooms changed in the app are
 * overrides in the registry (YamlScreenRegistryDatastore).
 */
// content_control providers whose adapter turns the screen on before loading.
const WAKING_CONTENT_PROVIDERS = new Set(['dayside-android']);

/** The picture controls a screen can say it takes (devices.yml `remote_controls`). */
export const REMOTE_CONTROLS = Object.freeze(['fit', 'fullscreen']);

/** What a remote offers on this device: its own list, or fit for a screen and nothing for a speaker. */
export function controlsOf(device) {
  if (Array.isArray(device.remote_controls)) {
    return REMOTE_CONTROLS.filter((word) => device.remote_controls.includes(word));
  }
  return device.type === 'speaker' ? [] : ['fit'];
}

const PLAYBACK_TYPES = new Set(['shield-tv', 'linux-pc', 'android-tablet', 'speaker', 'smart-tv', 'chromecast', 'kiosk']);

/** What a remote's power button toggles on this device; null when nothing at home can. */
function powerOf(device) {
  if (device.device_control) return 'device';
  if (WAKING_CONTENT_PROVIDERS.has(device.content_control?.provider)) return 'screen';
  return null;
}

/**
 * devices.yml `preposition` as 'in' | 'on', or null when not set. A YAML 1.1 parser
 * reads a bare `on` as `true`, so `true` is 'on'; anything else is not a preposition.
 * @param {unknown} raw
 * @returns {'in'|'on'|null}
 */
export function prepositionOf(raw) {
  if (raw === true) return 'on';
  const word = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return word === 'in' || word === 'on' ? word : null;
}

export class ConfigMediaScreenCatalog {
  #config;

  /** @param {{configService: {getHouseholdDevices: Function}}} deps */
  constructor({ configService }) {
    this.#config = configService;
  }

  /**
   * @param {string} [householdId]
   * @returns {Array<{id:string, screenId:string, name:string, room:string|null, type:string|null,
   *   wakeable:boolean, power:'device'|'screen'|null, volume:boolean, controls:string[], shortName?:string, preposition?:'in'|'on'}>}
   */
  list(householdId) {
    const devices = this.#config?.getHouseholdDevices?.(householdId)?.devices;
    if (!devices || typeof devices !== 'object') return [];
    const out = [];
    const pages = Object.entries(this.#config.getScreenPages?.(householdId) ?? {});
    for (const [key, device] of Object.entries(devices)) {
      if (!device || typeof device !== 'object') continue;
      const media = device.content_control || device.fleet || device.plex || PLAYBACK_TYPES.has(device.type);
      if (!media) continue;
      const shortName = typeof device.short_name === 'string' ? device.short_name.trim() : '';
      const preposition = prepositionOf(device.preposition);
      const aliases = pages.filter(([, page]) => page.pageOf.device === key).map(([id]) => `fleet:${id}`);
      out.push({
        id: `fleet:${key}`,
        screenId: key,
        name: typeof device.name === 'string' && device.name.trim() ? device.name.trim() : key,
        room: typeof device.location === 'string' && device.location.trim() ? device.location.trim() : null,
        type: device.type ?? null,
        wakeable: Boolean(device.device_control) || WAKING_CONTENT_PROVIDERS.has(device.content_control?.provider),
        power: powerOf(device),
        volume: Boolean(device.volume && typeof device.volume === 'object'),
        controls: controlsOf(device),
        ...(aliases.length ? { aliases } : {}),
        ...(shortName ? { shortName } : {}),
        ...(preposition ? { preposition } : {}),
      });
    }
    return out;
  }
}

export default ConfigMediaScreenCatalog;
