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
 * watch() (push) reads /api/intake/events through the same injected fetch and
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

const ID_PATTERN = /^[a-z0-9-]+$/;

/** How long openStream waits for the hub's response headers. */
export const STREAM_CONNECT_TIMEOUT_MS = 5000;

/** Push reconnect backoff: doubles from initialMs, capped at maxMs. */
export const WATCH_BACKOFF = Object.freeze({ initialMs: 1000, maxMs: 30000 });

/** The hub pings every 15 s; silence this long means the link is dead. */
export const WATCH_IDLE_TIMEOUT_MS = 45000;

/** One SSE event (or unfinished line) larger than this ends the connection. */
export const SSE_MAX_PENDING_CHARS = 1024 * 1024;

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
    const path = '/api/intake/events';
    const url = `${this.#baseUrl}${path}`;
    const logger = this.#logger;
    const { initialMs, maxMs } = this.#watchBackoff;
    const idleMs = this.#watchIdleTimeoutMs;

    let stopped = false;
    /** @type {'connected'|'disconnected'|null} */
    let status = null;
    let backoffMs = initialMs;
    let attempt = 0;
    /** True once a loss has been warned about; hello resets it. */
    let lossWarned = false;
    /** @type {AbortController|null} */ let controller = null;
    let retryTimer = null;
    let idleTimer = null;

    const call = (fn, arg, event) => {
      if (stopped || typeof fn !== 'function') return;
      try {
        fn(arg);
      } catch (err) {
        logger.warn?.('intake.watch.callback_failed', { event, error: err?.message });
      }
    };
    const setStatus = (next) => {
      if (stopped || status === next) return;
      status = next;
      call(onStatus, next, 'status');
    };

    const onEvent = ({ event, data }) => {
      if (stopped) return;
      if (event === 'hello') {
        backoffMs = initialMs;
        lossWarned = false;
        setStatus('connected');
        return;
      }
      if (event !== 'intake') return;
      const view = parseJson(data);
      if (!view || typeof view !== 'object' || typeof view.id !== 'string') {
        logger.debug?.('intake.watch.bad_event', { event, data: data.slice(0, 200) });
        return;
      }
      call(onSource, this.#mapSource(view, this.#clock()), 'source');
    };

    const connect = async () => {
      retryTimer = null;
      if (stopped) return;
      attempt += 1;
      const ctl = new AbortController();
      controller = ctl;
      let idle = false;
      const armIdle = () => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => { idle = true; ctl.abort(); }, idleMs);
      };
      let reason = 'ended';
      try {
        armIdle();
        const response = await this.#fetch(url, {
          method: 'GET', headers: { Accept: 'text/event-stream' }, signal: ctl.signal,
        });
        if (response.status !== 200 || !response.body) {
          reason = `http ${response.status}`;
          await response.body?.cancel?.().catch(() => {});
        } else {
          const parser = createSseParser(onEvent);
          const decoder = new TextDecoder();
          const reader = response.body.getReader();
          try {
            while (!stopped) {
              const { done, value } = await reader.read();
              if (done) break;
              armIdle();
              parser.push(decoder.decode(value, { stream: true }));
            }
          } finally {
            reader.cancel().catch(() => {});
          }
        }
      } catch (err) {
        reason = idle ? `idle ${idleMs}ms`
          : err?.code === 'SSE_OVERSIZE' ? 'oversize'
            : (err?.message || 'error');
        ctl.abort();
      } finally {
        clearTimeout(idleTimer);
        idleTimer = null;
        if (controller === ctl) controller = null;
      }
      if (stopped) return;
      const delayMs = backoffMs;
      backoffMs = Math.min(maxMs, backoffMs * 2);
      const level = lossWarned ? 'debug' : 'warn';
      lossWarned = true;
      logger[level]?.('intake.watch.disconnected', { path, reason, attempt, nextAttemptMs: delayMs });
      setStatus('disconnected');
      if (stopped) return; // a status callback may have stopped the watch
      retryTimer = setTimeout(start, delayMs);
    };
    const start = () => {
      connect().catch((err) => {
        logger.warn?.('intake.watch.loop_error', { error: err?.message });
      });
    };

    start();
    return () => {
      if (stopped) return;
      stopped = true;
      clearTimeout(retryTimer);
      clearTimeout(idleTimer);
      retryTimer = null;
      idleTimer = null;
      controller?.abort();
      controller = null;
    };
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

/**
 * Incremental Server-Sent Events parser (the subset the hub uses): `event:`
 * and `data:` fields, `:` comments, multi-line data, LF / CRLF / CR line
 * ends, and text split anywhere between push() calls. A blank line
 * dispatches the block when it carried data; the event name defaults to
 * `message`. push() throws an error with code SSE_OVERSIZE once the
 * unfinished line plus the event's data so far exceed `maxPendingChars`.
 * @param {(event: { event: string, data: string }) => void} onEvent
 * @param {{ maxPendingChars?: number }} [options]
 * @returns {{ push: (text: string) => void }}
 */
export function createSseParser(onEvent, { maxPendingChars = SSE_MAX_PENDING_CHARS } = {}) {
  let buffer = '';
  let eventName = '';
  let dataLines = [];
  let dataChars = 0;
  let skipLf = false;
  const oversize = () => Object.assign(new Error(`SSE event exceeds ${maxPendingChars} chars`), { code: 'SSE_OVERSIZE' });

  const line = (text) => {
    if (text === '') {
      if (dataLines.length > 0) onEvent({ event: eventName || 'message', data: dataLines.join('\n') });
      eventName = '';
      dataLines = [];
      dataChars = 0;
      return;
    }
    if (text.startsWith(':')) return;
    const colon = text.indexOf(':');
    const field = colon === -1 ? text : text.slice(0, colon);
    let value = colon === -1 ? '' : text.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') eventName = value;
    else if (field === 'data') {
      dataLines.push(value);
      dataChars += value.length + 1;
    }
  };

  return {
    push(text) {
      if (!text) return;
      buffer += text;
      // A CR that ended the previous push may be the first half of a CRLF.
      if (skipLf && buffer.startsWith('\n')) buffer = buffer.slice(1);
      skipLf = false;
      for (;;) {
        const match = /\r\n|\r|\n/.exec(buffer);
        if (!match) break;
        const text = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        if (match[0] === '\r' && buffer.length === 0) skipLf = true;
        line(text);
        if (dataChars > maxPendingChars) throw oversize();
      }
      if (buffer.length + dataChars > maxPendingChars) throw oversize();
    },
  };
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
