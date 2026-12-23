/**
 * withRequestContext — run a router (or any handler) inside a request
 * context holding the server-generated request ID, caller's User-Agent and `X-Dayside-Device` header
 * (see #system/runtime/requestContext.mjs).
 *
 * Mount at ingress and re-enter the same context after body parsing, since
 * parsers may finish on a stream event outside the original async context.
 */
import { randomUUID } from 'node:crypto';
import { runWithRequestContext } from '../../runtime/requestContext.mjs';

const header = (req, name) => {
  const value = typeof req.get === 'function' ? req.get(name) : req.headers?.[name.toLowerCase()];
  return typeof value === 'string' && value ? value.slice(0, 256) : null;
};

/**
 * @param {Function} handler - express router / middleware
 * @returns {Function}
 */
export const requestContextTarget = Symbol('request-context handler');

const requestStore = Symbol('server request context');

export function withRequestContext(handler, onRefusal = null, { monotonicClock = () => performance.now() } = {}) {
  const now = () => {
    try {
      const value = monotonicClock();
      return Number.isFinite(value) ? value : NaN;
    } catch { return NaN; }
  };
  const wrapped = function requestContextHandler(req, res, next) {
    if (!req[requestStore]) {
      const started = now();
      let observed = false, operation = null;
      const requestId = randomUUID();
      const context = { requestId, userAgent: header(req, 'User-Agent'), device: header(req, 'X-Dayside-Device'),
        markIAMObserved: () => { observed = true; },
        // The catalog operation this request reached, for its log lines only.
        noteOperation: id => { operation = id; }, notedOperation: () => operation };
      Object.defineProperty(req, requestStore, { value: context });
      res.setHeader('X-Request-Id', requestId);
      if (onRefusal) res.once('finish', () => {
        const elapsedMs = now() - started;
        queueMicrotask(() => {
          // Mounted contract handlers can emit a more specific refusal on finish.
          if (!observed && [400, 401, 403, 413, 428, 500, 503].includes(res.statusCode)) {
            runWithRequestContext(context, () => onRefusal(res.statusCode, elapsedMs));
          }
        });
      });
    }
    return runWithRequestContext(req[requestStore], () => handler(req, res, next));
  };
  Object.defineProperty(wrapped, requestContextTarget, { value: handler });
  return wrapped;
}

export default withRequestContext;
