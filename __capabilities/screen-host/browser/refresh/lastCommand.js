let at = 0;

/** Somebody worked this screen from elsewhere: a phone, a key, a routine. As much a use of it as a touch. */
export function noteCommand(now = Date.now()) { at = now; }

/** When that last happened; 0 for never on this page. */
export const lastCommandAt = () => at;
