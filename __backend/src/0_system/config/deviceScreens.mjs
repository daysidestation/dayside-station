/**
 * A device with several screens (household hardware/devices.yml):
 *
 *   office:
 *     screens:                                  # in order: the first one that is on is the main one
 *       tv:   { page: office, display: tv }     # `display`: one of the device's own displays, switched on and off
 *       desk: { page: office-desk }
 *
 *     play_on:                                  # optional: the screen a send means. Without it, the main one
 *       screen: tv                              # one of `screens`, or `current`: whichever is the main one
 *       automatic: { ambience: current }        # another one for a kind of automatic send (AUTOMATIC_SENDS)
 *
 * Every screen is one browser page with its own id, for its sign-in and its connection. The first one's page is the
 * device itself. Another page is not a device: it is in no list, and takes its settings from its device.
 */

/** What belongs to the device's own page: its power, the computer's volume, its Plex player and who is in front of it. */
const OWN = ['screens', 'play_on', 'pair', 'device_control', 'os_control', 'volume', 'plex', 'presence', 'screen_path'];

const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const named = value => typeof value === 'string' && value.length > 0;

/** The sends nobody makes at that moment. Every other send is a person's. */
export const AUTOMATIC_SENDS = Object.freeze(['scheduled', 'home-automation', 'scan', 'ambience']);
/** In `play_on`: whichever screen is the main one. */
export const CURRENT = 'current';

const A_SCREEN = 'Name one of the device\'s screens, or current.';
const KINDS = `Use only ${AUTOMATIC_SENDS.join(', ')}, each with a screen or current.`;

/** What is wrong with a `play_on`, each with the key it is under. Only a device whose screens change places has one. */
function problemsOf(playOn, screens) {
  if (screens?.length !== 2 || !screens[0].display) {
    return [['', 'Only a device with two screens, the first with a display of its own, takes play_on. Remove it or correct screens.']];
  }
  if (!isMap(playOn)) return [['', 'Write it as screen and automatic.']];
  const known = id => id === CURRENT || screens.some(screen => screen.id === id);
  const problems = Object.keys(playOn).filter(key => !['screen', 'automatic'].includes(key)).map(key => [`.${key}`, 'Use only screen and automatic.']);
  if (playOn.screen !== undefined && !known(playOn.screen)) problems.push(['.screen', A_SCREEN]);
  if (playOn.automatic === undefined) return problems;
  if (!isMap(playOn.automatic)) return [...problems, ['.automatic', KINDS]];
  for (const [kind, id] of Object.entries(playOn.automatic)) {
    if (!AUTOMATIC_SENDS.includes(kind)) problems.push([`.automatic.${kind}`, KINDS]);
    else if (!known(id)) problems.push([`.automatic.${kind}`, A_SCREEN]);
  }
  return problems;
}

/** Every wrong `play_on` of the household. Its device then works as if it had none. */
export function playOnProblems(devices) {
  const found = new Map(devicesWithScreens(devices).map(({ deviceId, screens }) => [deviceId, screens]));
  return Object.entries(devices ?? {}).filter(([, record]) => isMap(record) && record.play_on !== undefined).flatMap(([deviceId, record]) =>
    problemsOf(record.play_on, found.get(deviceId)).map(([at, remedy]) => ({ key: `devices.${deviceId}.play_on${at}`, remedy })));
}

/**
 * @param {Record<string, object>} devices the household's devices by id
 * @returns {Array<{ deviceId: string, screens: Array<{ id: string, name: string, page: string, display: string|null }>,
 *   playOn?: { screen: string, automatic: Record<string, string> } }>}
 *   the devices with more than one screen. One that is written wrongly is left out whole, and works as a single screen.
 */
export function devicesWithScreens(devices) {
  const taken = new Set(Object.keys(devices ?? {}));
  return Object.entries(devices ?? {}).flatMap(([deviceId, record]) => {
    if (!isMap(record?.screens)) return [];
    const screens = Object.entries(record.screens).map(([id, screen]) =>
      ({ id, name: named(screen?.name) ? screen.name : id, page: screen?.page, display: screen?.display ?? null }));
    const pages = screens.map(({ page }) => page);
    const right = screens.length > 1 && pages[0] === deviceId && pages.every(named) && new Set(pages).size === pages.length
      && pages.slice(1).every(page => !taken.has(page))
      && screens.every(({ display }) => display === null || isMap(record.device_control?.displays?.[display]));
    if (!right) return [];
    pages.slice(1).forEach(page => taken.add(page));
    const wanted = record.play_on;
    const playOn = wanted !== undefined && !problemsOf(wanted, screens).length
      && { screen: wanted.screen ?? CURRENT, automatic: { ...wanted.automatic } };
    return [{ deviceId, screens, ...(playOn && { playOn }) }];
  });
}

/** The settings of every page that is not a device, by page id: `pageOf` names the device and the screen. */
export function screenPages(devices) {
  return Object.fromEntries(devicesWithScreens(devices).flatMap(({ deviceId, screens }) => screens.slice(1).map(({ id, name, page }) => {
    const settings = Object.fromEntries(Object.entries(devices[deviceId]).filter(([key]) => !OWN.includes(key)));
    const control = settings.content_control;
    return [page, { ...settings, label: `${settings.name ?? deviceId} ${name}`, pageOf: { device: deviceId, screen: id },
      ...(control && { content_control: { ...control, ...(control.topic && { topic: page }) } }) }];
  })));
}
