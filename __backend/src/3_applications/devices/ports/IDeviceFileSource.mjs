/**
 * IDeviceFileSource Port — read-only access to files kept on a device.
 *
 * Some content lives only on a device: RetroArch's playlists, saves and
 * thumbnails sit on the TV's own storage. Something on that device serves
 * them over the network (a file-manager app, the Dayside Station Android app), and
 * which one is a deployment choice made in the device's `file_server` block.
 * Callers depend on this port and never learn which provider answered, how
 * it builds its URLs, or what its listing looks like on the wire.
 *
 * Paths are absolute paths on the device, unencoded
 * (`/storage/emulated/0/RetroArch/playlists/Nintendo 64.lpl`).
 *
 * A failure is thrown as a {@link DeviceFileSourceError} whose `code` says what
 * kind of failure it was, so a caller can tell "that file is not there" from
 * "the device did not answer".
 *
 * @module applications/devices/ports
 */

/**
 * @typedef {Object} DeviceFileEntry
 * @property {string} name - File or directory name, without its directory
 * @property {boolean} isDirectory
 * @property {number|null} size - Bytes, when the provider reports it
 * @property {number|null} modifiedMs - Last modification, epoch milliseconds, when reported
 */

/**
 * @typedef {Object} DeviceFile
 * @property {string} contentType
 * @property {Buffer} bytes
 */

/** Failure kinds a provider maps its own errors onto. */
export const DeviceFileErrorCode = Object.freeze({
  /** No file or directory at that path. */
  NOT_FOUND: 'not_found',
  /** The provider will not serve that path (outside what it shares). */
  FORBIDDEN: 'forbidden',
  /** The file is larger than the provider will send. */
  TOO_LARGE: 'too_large',
  /** The device did not answer, refused the credentials, or answered with something unusable. */
  UNAVAILABLE: 'unavailable',
});

export class DeviceFileSourceError extends Error {
  /**
   * @param {string} code - one of {@link DeviceFileErrorCode}
   * @param {string} message
   * @param {{path?: string}} [details]
   */
  constructor(code, message, { path } = {}) {
    super(message);
    this.name = 'DeviceFileSourceError';
    this.code = code;
    if (path !== undefined) this.path = path;
  }
}

export class IDeviceFileSource {
  /**
   * @param {string} _path - absolute directory path on the device
   * @returns {Promise<DeviceFileEntry[]>}
   */
  async list(_path) { throw new Error('IDeviceFileSource.list not implemented'); }

  /**
   * @param {string} _path - absolute file path on the device
   * @returns {Promise<DeviceFile>}
   */
  async read(_path) { throw new Error('IDeviceFileSource.read not implemented'); }
}

/**
 * Check if object implements IDeviceFileSource
 * @param {any} obj
 * @returns {boolean}
 */
export function isDeviceFileSource(obj) {
  return (
    obj !== null &&
    typeof obj === 'object' &&
    typeof obj.list === 'function' &&
    typeof obj.read === 'function'
  );
}

/**
 * Assert that object implements IDeviceFileSource
 * @param {any} obj
 * @param {string} [context]
 * @throws {Error} if object doesn't implement interface
 */
export function assertDeviceFileSource(obj, context = 'DeviceFileSource') {
  if (!isDeviceFileSource(obj)) {
    throw new Error(`${context} must implement IDeviceFileSource interface`);
  }
}

/** Content type for a file name, for providers that do not send one. */
export function contentTypeForName(name = '') {
  const ext = String(name).toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  return CONTENT_TYPES[ext] || 'application/octet-stream';
}

const CONTENT_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  json: 'application/json',
  lpl: 'application/json',
  txt: 'text/plain',
  cfg: 'text/plain',
};

export default {
  isDeviceFileSource,
  assertDeviceFileSource,
};
