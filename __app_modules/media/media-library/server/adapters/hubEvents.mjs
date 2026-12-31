/**
 * Reads the headset hub's event streams (Server-Sent Events) for the adapters that follow them.
 */

/** Push reconnect backoff: doubles from initialMs, capped at maxMs. */
export const WATCH_BACKOFF = Object.freeze({ initialMs: 1000, maxMs: 30000 });

/** The hub pings every 15 s; silence this long means the link is dead. */
export const WATCH_IDLE_TIMEOUT_MS = 45000;

/** One SSE event (or unfinished line) larger than this ends the connection. */
export const SSE_MAX_PENDING_CHARS = 1024 * 1024;

/**
 * Follows one of the hub's event streams until stopped: reads it, and connects again when it ends, goes silent or
 * fails, waiting twice as long each time up to `backoff.maxMs`. `hello` resets the wait.
 * @param {{ url: string, name: string, onEvent: (event: { event: string, data: string }) => void,
 *   onStatus?: (status: 'connected'|'disconnected') => void, fetchImpl?: Function, logger?: object,
 *   backoff?: { initialMs: number, maxMs: number }, idleMs?: number }} options - `name` starts its log events
 * @returns {() => void} stop: nothing is called after it
 */
export function followHubEvents({
  url, name, onEvent, onStatus, fetchImpl = globalThis.fetch, logger = console,
  backoff = WATCH_BACKOFF, idleMs = WATCH_IDLE_TIMEOUT_MS,
}) {
  let stopped = false;
  let status = null;
  let waitMs = backoff.initialMs;
  let attempt = 0;
  let lossWarned = false;
  let controller = null;
  let retryTimer = null;
  let idleTimer = null;

  const call = (fn, arg, event) => {
    if (stopped || typeof fn !== 'function') return;
    try { fn(arg); } catch (err) { logger.warn?.(`${name}.callback_failed`, { event, error: err?.message }); }
  };
  const setStatus = (next) => {
    if (stopped || status === next) return;
    status = next;
    call(onStatus, next, 'status');
  };
  const heard = (message) => {
    if (stopped) return;
    if (message.event === 'hello') {
      waitMs = backoff.initialMs;
      lossWarned = false;
      setStatus('connected');
    } else call(onEvent, message, message.event);
  };

  const connect = async () => {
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
      const response = await fetchImpl(url, { method: 'GET', headers: { Accept: 'text/event-stream' }, signal: ctl.signal });
      if (response.status !== 200 || !response.body) {
        reason = `http ${response.status}`;
        await response.body?.cancel?.().catch(() => {});
      } else {
        const parser = createSseParser(heard);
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
      reason = idle ? `idle ${idleMs}ms` : err?.code === 'SSE_OVERSIZE' ? 'oversize' : (err?.message || 'error');
      ctl.abort();
    } finally {
      clearTimeout(idleTimer);
    }
    if (stopped) return;
    const nextAttemptMs = waitMs;
    waitMs = Math.min(backoff.maxMs, waitMs * 2);
    logger[lossWarned ? 'debug' : 'warn']?.(`${name}.disconnected`, { path: new URL(url).pathname, reason, attempt, nextAttemptMs });
    lossWarned = true;
    setStatus('disconnected');
    if (!stopped) retryTimer = setTimeout(connect, nextAttemptMs);
  };

  connect();
  return () => {
    stopped = true;
    clearTimeout(retryTimer);
    clearTimeout(idleTimer);
    controller?.abort();
  };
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
