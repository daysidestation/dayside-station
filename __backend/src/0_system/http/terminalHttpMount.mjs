import { METHODS } from 'node:http';

// CONNECT reaches Node's separate connect event, not the Express listener.
export const requestHttpMethods = Object.freeze(METHODS.filter(method => method !== 'CONNECT'));

const terminalHandlers = new WeakSet();

/** Identify a mounted handler that can serve responses for its entire prefix. */
export function markTerminalHttpMount(handler) {
  terminalHandlers.add(handler);
  return handler;
}

export function isTerminalHttpMount(handler) {
  return terminalHandlers.has(handler);
}

const middlewareOperations = new WeakMap();

/**
 * Record a reviewed middleware that only prepares, admits or refuses a request,
 * with any independently served operations listed explicitly. An operation
 * with an existing verified dispatcher may carry its exact catalog binding.
 * Capture metadata never wraps the function or grants access.
 */
export function markHttpMiddleware(handler, operations = []) {
  middlewareOperations.set(handler, operations);
  return handler;
}

export function httpMiddlewareOperations(handler) {
  return middlewareOperations.get(handler);
}
