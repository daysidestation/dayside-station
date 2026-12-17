/**
 * A tiny in-page tap on School's own log events. The loggers (schoolLog,
 * imeLog) announce each full event name here after logging; a listener (the
 * friction sentinel) counts the ones it cares about. Nothing here may ever
 * throw into a logger caller.
 */
const listeners = new Set();

export function onSchoolEvent(listener) {
  if (typeof listener !== 'function') return () => {};
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function tapSchoolEvent(name) {
  for (const listener of [...listeners]) {
    try { listener(name); } catch { /* a bad listener never reaches the logger's caller */ }
  }
}
