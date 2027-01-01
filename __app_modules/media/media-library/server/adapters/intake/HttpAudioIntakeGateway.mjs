/**
 * HttpAudioIntakeGateway — IAudioIntakeGateway over HTTP to the playback hub.
 *
 * Wire format (`__capabilities/playback/services/playback-hub`):
 *
 *   GET  /api/intake               200 → {sources:[Source]}
 *   GET  /api/intake/<id>/state    200 → Source; 404 unknown source
 *   POST /api/intake/<id>/command  body {command} → 200 {ok:true};
 *                                  400 bad command, 404 unknown, 502 phone refused
 *   GET  /api/intake/<id>/stream.mp3
 *                                  200 audio/mpeg, endless; 503 no audio; 404 unknown
 *   GET  /api/intake/events        200 text/event-stream, endless:
 *                                    event: hello   data {sources:[id]}
 *                                    event: intake  data Source (one changed source)
 *                                    `: ping` comment every 15 s when idle
 *                                  404 on a hub older than push
 *
 *   Source: {id, name, connected, state:{status, position_ms,
 *            track:{title, artist, album, duration_ms}}|null, sampled_at}
 *
 * Observations are stamped with the BACKEND's receive time (clock()), never
 * the hub's sampled_at: the two machines' clocks are not assumed to agree.
 *
 * Errors are InfrastructureError with codes: INTAKE_HTTP_ERROR (status),
 * INTAKE_TIMEOUT, INTAKE_NETWORK_ERROR, INTAKE_BAD_RESPONSE, INTAKE_BAD_ID,
 * and for openStream INTAKE_UNKNOWN_SOURCE (404), INTAKE_NO_AUDIO (503),
 * INTAKE_ABORTED (the caller's signal fired before the hub answered).
 *
 * JSON calls go through the injected HttpClient. openStream uses an injected
 * fetch (default the global): HttpClient reads every body to its end, and the
 * stream body never ends.
 *
 * watch() (push) follows /api/intake/events (../hubEvents.mjs) through the same injected fetch and
 * parses the SSE incrementally. `hello` reports 'connected' and resets the
 * reconnect backoff; `intake` maps the view like a listSources() element
 * (sampledAt = backend clock) and calls onSource(source); a malformed event
 * is logged at debug and skipped. Any failure (connect error, non-200, stream
 * end or error, more than SSE_MAX_PENDING_CHARS of one unfinished event
 * (`oversize`), or nothing at all, not even a ping, for watchIdleTimeoutMs)
 * logs `intake.watch.disconnected` (warn for the first in a streak, debug
 * after, reset by hello), reports 'disconnected' (once per transition; a channel that never connected
 * reports it on the first failure) and reconnects after a backoff that
 * doubles from watchBackoff.initialMs to watchBackoff.maxMs. Callback errors
 * are caught and logged; nothing escapes as an unhandled rejection.
 */

import { Readable } from 'node:stream';
import { InfrastructureError } from '#system/utils/errors/InfrastructureError.mjs';
import { HttpClient } from '#system/services/HttpClient.mjs';
import { IAudioIntakeGateway } from '../../application/intake/ports/IAudioIntakeGateway.mjs';
import { WATCH_BACKOFF, WATCH_IDLE_TIMEOUT_MS, followHubEvents } from '../hubEvents.mjs';

const ID_PATTERN = /^[a-z0-9-]+$/;

/** How long openStream waits for the hub's response headers. */
export const STREAM_CONNECT_TIMEOUT_MS = 5000;

const str = (value) => (typeof value === 'string' ? value : null);
const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

const badResponse = (path, detail) => new InfrastructureError(`intake hub ${path}: ${detail}`, {
  code: 'INTAKE_BAD_RESPONSE', path,
});

export class HttpAudioIntakeGateway extends IAudioIntakeGateway {
  /** @type {string} */ #baseUrl;
  /** @type {number} */ #timeoutMs;
  /** @type {number} */ #streamConnectTimeoutMs;
  /** @type {object} */ #httpClient;
  /** @type {Function} */ #fetch;
  /** @type {() => number} */ #clock;
  /** @type {object} */ #logger;
  /** @type {{ initialMs: number, maxMs: number }} */ #watchBackoff;
  /** @type {number} */ #watchIdleTimeoutMs;

  /**
   * @param {{
   *   baseUrl: string,
   *   httpClient?: import('#system/services/HttpClient.mjs').HttpClient,
   *   fetchImpl?: Function,
   *   requestTimeoutSec?: number,
   *   streamConnectTimeoutMs?: number,
   *   clock?: () => number,
   *   watchBackoff?: { initialMs?: number, maxMs?: number },
   *   watchIdleTimeoutMs?: number,
   *   logger?: object
   * }} deps
   */
  constructor({
    baseUrl, httpClient, fetchImpl = globalThis.fetch, requestTimeoutSec = 2,
    streamConnectTimeoutMs = STREAM_CONNECT_TIMEOUT_MS, clock = () => Date.now(),
    watchBackoff = WATCH_BACKOFF, watchIdleTimeoutMs = WATCH_IDLE_TIMEOUT_MS, logger,
  } = {}) {
    super();
    if (typeof baseUrl !== 'string' || baseUrl.length === 0) {
      throw new InfrastructureError('HttpAudioIntakeGateway requires baseUrl', {
        code: 'MISSING_CONFIG', field: 'baseUrl', value: baseUrl,
      });
    }
    if (typeof requestTimeoutSec !== 'number' || !Number.isFinite(requestTimeoutSec) || requestTimeoutSec <= 0) {
      throw new InfrastructureError('HttpAudioIntakeGateway.requestTimeoutSec must be a positive number', {
        code: 'INVALID_CONFIG', field: 'requestTimeoutSec', value: requestTimeoutSec,
      });
    }
    this.#baseUrl = baseUrl.replace(/\/$/, '');
    this.#timeoutMs = Math.max(1, Math.round(requestTimeoutSec * 1000));
    this.#streamConnectTimeoutMs = streamConnectTimeoutMs;
    this.#logger = logger || console;
    this.#httpClient = httpClient || new HttpClient({ logger: this.#logger });
    this.#fetch = fetchImpl;
    this.#clock = clock;
    this.#watchBackoff = { ...WATCH_BACKOFF, ...watchBackoff };
    this.#watchIdleTimeoutMs = watchIdleTimeoutMs;
  }

  get supportsWatch() {
    return true;
  }

  /**
   * Push channel over GET /api/intake/events (see the file header).
   * @param {(source: { id: string, name: string, connected: boolean, observation: object|null }) => void} onSource
   * @param {{ onStatus?: (status: 'connected'|'disconnected') => void }} [options]
   * @returns {() => void} stop: aborts the request, cancels any reconnect,
   *   and no callback fires afterwards
   */
  watch(onSource, { onStatus } = {}) {
    return followHubEvents({
      url: `${this.#baseUrl}/api/intake/events`, name: 'intake.watch', onStatus,
      fetchImpl: this.#fetch, logger: this.#logger, backoff: this.#watchBackoff, idleMs: this.#watchIdleTimeoutMs,
      onEvent: ({ event, data }) => {
        if (event !== 'intake') return;
        const view = parseJson(data);
        if (!view || typeof view !== 'object' || typeof view.id !== 'string') {
          this.#logger.debug?.('intake.watch.bad_event', { event, data: data.slice(0, 200) });
          return;
        }
        onSource(this.#mapSource(view, this.#clock()));
      },
    });
  }

  async listSources() {
    const path = '/api/intake';
    const { status, body } = await this.#request('GET', path, null);
    if (status >= 400) throw this.#httpError(path, status, body);
    if (!body || typeof body !== 'object' || !Array.isArray(body.sources)) {
      throw badResponse(path, 'expected {sources: []}');
    }
    const receivedAt = this.#clock();
    return body.sources
      .filter((source) => source && typeof source === 'object' && typeof source.id === 'string')
      .map((source) => this.#mapSource(source, receivedAt));
  }

  async readSource(id) {
    if (!isValidId(id)) return null;
    const path = `/api/intake/${id}/state`;
    const { status, body } = await this.#request('GET', path, null);
    if (status === 404) return null;
    if (status >= 400) throw this.#httpError(path, status, body);
    if (!body || typeof body !== 'object' || typeof body.id !== 'string') {
      throw badResponse(path, 'expected a source object');
    }
    return this.#mapSource(body, this.#clock());
  }

  async send(id, command) {
    assertValidId(id);
    const path = `/api/intake/${id}/command`;
    const { status, body } = await this.#request('POST', path, { command });
    if (status >= 400) throw this.#httpError(path, status, body);
  }

  async openStream(id, { signal } = {}) {
    assertValidId(id);
    const path = `/api/intake/${id}/stream.mp3`;
    const url = `${this.#baseUrl}${path}`;

    // One controller ends the request: the connect timeout (until headers
    // arrive) or the caller's signal (for the request's whole life).
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, this.#streamConnectTimeoutMs);
    const onCallerAbort = () => controller.abort(signal.reason);
    if (signal?.aborted) onCallerAbort();
    else signal?.addEventListener?.('abort', onCallerAbort, { once: true });
    const detach = () => signal?.removeEventListener?.('abort', onCallerAbort);

    let response;
    try {
      response = await this.#fetch(url, { method: 'GET', headers: { Accept: 'audio/mpeg' }, signal: controller.signal });
    } catch (err) {
      detach();
      if (timedOut) {
        throw new InfrastructureError(`intake hub stream timeout after ${this.#streamConnectTimeoutMs}ms: ${path}`, {
          code: 'INTAKE_TIMEOUT', timeoutMs: this.#streamConnectTimeoutMs, path,
        });
      }
      if (signal?.aborted) {
        throw new InfrastructureError(`intake hub stream aborted by caller: ${path}`, { code: 'INTAKE_ABORTED', path });
      }
      throw new InfrastructureError(`intake hub network error: GET ${path}: ${err?.message}`, {
        code: 'INTAKE_NETWORK_ERROR', method: 'GET', path, cause: err?.message,
      });
    } finally {
      clearTimeout(timer);
    }

    if (response.status !== 200 || !response.body) {
      detach();
      const text = await response.text().catch(() => '');
      const code = response.status === 404 ? 'INTAKE_UNKNOWN_SOURCE'
        : response.status === 503 ? 'INTAKE_NO_AUDIO' : 'INTAKE_HTTP_ERROR';
      throw new InfrastructureError(`intake hub ${path} returned ${response.status}`, {
        code, status: response.status, body: parseJson(text),
      });
    }

    const stream = Readable.fromWeb(response.body);
    // The caller's abort ends the stream without an error: it asked for it.
    signal?.removeEventListener?.('abort', onCallerAbort);
    const endOnAbort = () => {
      stream.destroy();
      controller.abort(signal.reason);
    };
    if (signal?.aborted) endOnAbort();
    else signal?.addEventListener?.('abort', endOnAbort, { once: true });
    stream.once('close', () => signal?.removeEventListener?.('abort', endOnAbort));

    this.#logger.debug?.('intake.stream.opened', { sourceId: id });
    return { stream, contentType: response.headers.get('content-type') || 'audio/mpeg' };
  }

  // -----------------------------------------------------------------------
  // Private
  // -----------------------------------------------------------------------

  #mapSource(source, receivedAt) {
    return {
      id: source.id,
      name: str(source.name) ?? source.id,
      connected: source.connected === true,
      observation: this.#mapState(source.state, receivedAt),
    };
  }

  #mapState(state, receivedAt) {
    if (!state || typeof state !== 'object') return null;
    const track = state.track && typeof state.track === 'object' ? state.track : {};
    return {
      status: str(state.status),
      positionMs: num(state.position_ms),
      track: {
        title: str(track.title),
        artist: str(track.artist),
        album: str(track.album),
        durationMs: num(track.duration_ms),
      },
      sampledAt: receivedAt,
    };
  }

  #httpError(path, status, body) {
    return new InfrastructureError(`intake hub ${path} returned ${status}`, {
      code: 'INTAKE_HTTP_ERROR', status, body,
    });
  }

  /**
   * Single chokepoint for JSON calls. Returns {status, body}; throws
   * InfrastructureError on timeout, network failure or a 2xx body that is not JSON.
   */
  async #request(method, path, body) {
    let response;
    try {
      response = await this.#httpClient.requestRaw(method, `${this.#baseUrl}${path}`, {
        body,
        headers: { Accept: 'application/json' },
        responseType: 'text',
        timeout: this.#timeoutMs,
      });
    } catch (err) {
      if (err && (err.code === 'TIMEOUT' || err.name === 'AbortError' || err.code === 'ABORT_ERR')) {
        throw new InfrastructureError(`intake hub request timeout after ${this.#timeoutMs}ms: ${method} ${path}`, {
          code: 'INTAKE_TIMEOUT', timeoutMs: this.#timeoutMs, method, path,
        });
      }
      throw new InfrastructureError(`intake hub network error: ${method} ${path}: ${err?.message}`, {
        code: 'INTAKE_NETWORK_ERROR', method, path, cause: err?.message,
      });
    }
    const text = typeof response.data === 'string' ? response.data : '';
    const parsed = parseJson(text);
    if (response.status < 300 && text.length > 0 && parsed === undefined) {
      throw badResponse(path, 'body is not JSON');
    }
    return { status: response.status, body: parsed ?? null };
  }
}

function isValidId(id) {
  return typeof id === 'string' && ID_PATTERN.test(id);
}

function assertValidId(id) {
  if (!isValidId(id)) {
    throw new InfrastructureError('intake source id must match ^[a-z0-9-]+$', { code: 'INTAKE_BAD_ID', value: id });
  }
}

/** Parsed JSON, or undefined when the text is not JSON. */
function parseJson(text) {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export default HttpAudioIntakeGateway;
