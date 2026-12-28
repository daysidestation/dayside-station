/**
 * A device with several screens (household hardware/devices.yml):
 *
 *   office:
 *     screens:                                  # in order: the first one that is on is the main one
 *       tv:   { page: office, display: tv }     # `display`: one of the device's own displays, switched on and off
 *       desk: { page: office-desk }
 *
 * Every screen is one browser page with its own id, for its sign-in and its connection. The first one's page is the
 * device itself. Another page is not a device: it is in no list, and takes its settings from its device.
 */

/** What belongs to the device's own page: its power, the computer's volume, its Plex player and who is in front of it. */
const OWN = ['screens', 'pair', 'device_control', 'os_control', 'volume', 'plex', 'presence', 'screen_path'];

const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const named = value => typeof value === 'string' && value.length > 0;

/**
 * @param {Record<string, object>} devices the household's devices by id
 * @returns {Array<{ deviceId: string, screens: Array<{ id: string, name: string, page: string, display: string|null }> }>}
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
    return [{ deviceId, screens }];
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
