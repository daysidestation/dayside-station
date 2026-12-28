/**
 * Turns the ids of pages, screens and devices into one another, for the devices with several screens
 * (0_system/config/deviceScreens.mjs). Every other id is a device with one page, and comes back as it is.
 *
 * Three kinds of id, and only the first is ever shown to anybody:
 *   device   `office`        what a person or an app sends to and reads
 *   address  `office~desk`   one screen of it, inside the station only
 *   page     `office-desk`   the browser page on that screen: its sign-in and the topic it listens on
 *
 * The first screen's page has the device's own id. So an id from outside always means the device, and only a page that
 * speaks for itself is asked for by `addressOf`.
 */
const MARK = '~';

export class DeviceScreens {
  #listed;
  #main = new Map();
  #held = new Set();

  /** @param {{ list: () => Array<{ deviceId: string, screens: Array<{ id, name, page, display }> }> }} deps */
  constructor({ list = () => [] } = {}) { this.#listed = list; }

  /** @returns {Array<{ deviceId, screens }>} */
  list() { return this.#listed(); }

  #find(id) {
    if (typeof id !== 'string') return null;
    const [deviceId, screenId] = id.split(MARK);
    for (const device of this.#listed()) {
      if (device.deviceId === deviceId) return { ...device, screen: device.screens.find(({ id }) => id === screenId) ?? null };
      const screen = device.screens.find(({ page }) => page === id);
      if (screen) return { ...device, screen };
    }
    return null;
  }

  /** The device any of the three belongs to. */
  deviceOf(id) { return this.#find(id)?.deviceId ?? id; }

  /** The address of the screen a page is on. */
  addressOf(page) {
    const found = this.#find(page);
    const screen = found?.screens.find(row => row.page === page);
    return screen ? found.deviceId + MARK + screen.id : page;
  }

  /** The page a command goes to: that screen's, or the main one's for a device. */
  pageOf(id) {
    const found = this.#find(id);
    if (!found) return id;
    return (found.screen ?? this.#mainOf(found)).page;
  }

  /** The address of the device's main screen; the first one until the station has said. Null for a device with one page. */
  mainOf(deviceId) {
    const found = this.#find(deviceId);
    return found ? found.deviceId + MARK + this.#mainOf(found).id : null;
  }

  #mainOf({ deviceId, screens }) { return screens.find(({ id }) => id === this.#main.get(deviceId)) ?? screens[0]; }

  setMain(address) {
    const found = this.#find(address);
    if (found?.screen) this.#main.set(found.deviceId, found.screen.id);
  }

  /** While something moves from one screen to another neither page speaks for the device: it stays as it last was. */
  hold(deviceId) { this.#held.add(deviceId); }
  release(deviceId) { this.#held.delete(deviceId); }

  /** The ids something said by a page counts for: its screen's address, and the device's own when it is the main one. */
  heardAs(page) {
    const address = this.addressOf(page);
    if (address === page) return [page];
    const deviceId = this.deviceOf(page);
    return address === this.mainOf(deviceId) && !this.#held.has(deviceId) ? [address, deviceId] : [address];
  }

  /** Whether an id is an address, which nobody outside the station is told. */
  isInside(id) { return typeof id === 'string' && id.includes(MARK) && this.#find(id)?.screen != null; }
}

export default DeviceScreens;
