/**
 * IIntakeScreenLoader - Port: the screens a phone's live audio plays on.
 *
 * Production: an adapter over the device slice's wake-and-load service (the
 * same path as `GET /api/v1/device/:id/load?play=intake:<id>`) and its
 * session control (a screen's transport `stop`). Tests use a plain fake.
 *
 * Contract:
 *
 * hasScreen(screen): boolean
 *   True when `screen` names a configured device that can be loaded.
 *
 * load(screen, contentId, { sendKind }?): Promise<{ ok: boolean, error?: string }>
 *   Wake the screen and play `contentId` on it. Resolves `{ ok: false }`
 *   (or rejects) when the screen could not be loaded.
 *
 * stop(screen): Promise<unknown>
 *   Stop the screen's player (it stops playing whatever it shows).
 *
 * showing(screen): string|null
 *   The content id the screen's session last reported playing; null when it
 *   shows nothing or nothing is known.
 */

export class IIntakeScreenLoader {
  // eslint-disable-next-line no-unused-vars
  hasScreen(screen) { throw new Error('IIntakeScreenLoader.hasScreen must be implemented'); }
  // eslint-disable-next-line no-unused-vars
  async load(screen, contentId, options) { throw new Error('IIntakeScreenLoader.load must be implemented'); }
  // eslint-disable-next-line no-unused-vars
  async stop(screen) { throw new Error('IIntakeScreenLoader.stop must be implemented'); }
  // eslint-disable-next-line no-unused-vars
  showing(screen) { throw new Error('IIntakeScreenLoader.showing must be implemented'); }
}

/** Duck-type check: every method of the port is a function. */
export function isIntakeScreenLoader(obj) {
  return !!obj
    && typeof obj.hasScreen === 'function'
    && typeof obj.load === 'function'
    && typeof obj.stop === 'function'
    && typeof obj.showing === 'function';
}

export default IIntakeScreenLoader;
