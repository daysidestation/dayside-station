/**
 * DaysideAndroidFileSource - files on a device, served by the DaysideStation
 * Android app's control API.
 *
 *   GET /files/list?path=<absolute dir>
 *     200 {"ok":true,"path":"...","entries":[{"name","dir","size","modifiedMs"}]}
 *   GET /files/read?path=<absolute file>
 *     200 raw bytes, Content-Type by extension
 *   403 {"error":"outside_roots"} · 404 {"error":"not_found"} · 413 {"error":"too_large"}
 *
 * The token travels as the control API header (DaysideAndroidRestClient owns
 * it), never in a URL.
 *
 * @module adapters/devices
 */
import {
  IDeviceFileSource,
  DeviceFileSourceError,
  DeviceFileErrorCode,
  contentTypeForName,
} from '#apps/devices/ports/IDeviceFileSource.mjs';
import { DaysideAndroidRestClient } from './DaysideAndroidRestClient.mjs';

const LIST_TIMEOUT_MS = 10_000;
const READ_TIMEOUT_MS = 15_000;

export class DaysideAndroidFileSource extends IDeviceFileSource {
  #restClient;

  constructor(config = {}, deps = {}) {
    super();
    if (!deps.httpClient && !deps.restClient) {
      throw new Error('DaysideAndroidFileSource requires httpClient or restClient');
    }
    this.#restClient = deps.restClient || new DaysideAndroidRestClient({
      host: config.host,
      port: config.port,
      token: config.token,
    }, { httpClient: deps.httpClient, logger: deps.logger || console });
  }

  async list(path) {
    const result = await this.#restClient.get('/files/list', { query: { path }, timeout: LIST_TIMEOUT_MS });
    if (!result.ok) throw toError(result, path);
    const entries = result.data?.entries;
    if (!Array.isArray(entries)) {
      throw new DeviceFileSourceError(DeviceFileErrorCode.UNAVAILABLE, 'Device listing had no entries', { path });
    }
    return entries
      .filter((entry) => typeof entry?.name === 'string' && entry.name)
      .map((entry) => ({
        name: entry.name,
        isDirectory: entry.dir === true,
        size: Number.isFinite(entry.size) ? entry.size : null,
        modifiedMs: Number.isFinite(entry.modifiedMs) ? entry.modifiedMs : null,
      }));
  }

  async read(path) {
    const result = await this.#restClient.get('/files/read', { query: { path }, binary: true, timeout: READ_TIMEOUT_MS });
    if (!result.ok) throw toError(result, path);
    const header = result.headers?.['content-type'];
    return {
      contentType: typeof header === 'string' && header ? header : contentTypeForName(path),
      bytes: result.data,
    };
  }
}

/** The client's failure, in the port's words. */
function toError(result, path) {
  const code = result.status === 404 ? DeviceFileErrorCode.NOT_FOUND
    : result.status === 403 ? DeviceFileErrorCode.FORBIDDEN
      : result.status === 413 ? DeviceFileErrorCode.TOO_LARGE
        : DeviceFileErrorCode.UNAVAILABLE;
  return new DeviceFileSourceError(code, `Device file request failed (${result.code}): ${result.error}`, { path });
}

export default DaysideAndroidFileSource;
