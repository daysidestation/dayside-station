const terminalHandlers = new WeakSet();

/** Identify a mounted handler that can serve responses for its entire prefix. */
export function markTerminalHttpMount(handler) {
  terminalHandlers.add(handler);
  return handler;
}

export function isTerminalHttpMount(handler) {
  return terminalHandlers.has(handler);
}
