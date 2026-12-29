/**
 * One installed gateway for native display and stage commands. Each delayed
 * device write must check signal.authorized() and signal.cancelled again.
 * @typedef {object} ITargetGateway
 * @property {(handle: object, cue: object, signal: object) => Promise<object>} present
 * @property {(handle: object) => object | Promise<object>} observe
 * @property {(handle: object, signal: object) => void | Promise<void>} release
 */
export function targetGateway(port) {
  for (const operation of ['present', 'observe', 'release']) {
    if (typeof port?.[operation] !== 'function') throw new TypeError('Missing target gateway ' + operation);
  }
  return port;
}
