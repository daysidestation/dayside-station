const QUIET_MS = 160;
const TURN_PX = 30;
const FLICK_MS = 250;
const NOTCH_MS = 180;

/** One click of a mouse wheel, as browsers report it: whole lines, or a multiple of 120. */
const isNotch = (event) => event.deltaMode > 0 || (event.wheelDelta != null && event.wheelDelta !== 0 && event.wheelDelta % 120 === 0);

/**
 * Turns wheel events into page turns: one for each click of a mouse wheel, one
 * for each trackpad flick. A flick goes on sending events for a second as it
 * slows down; those are the same flick, until the events pause or grow again.
 *
 * `turn(event, delta, now)` answers 1, -1 or 0. `hold(delta, now)` says a
 * gesture is doing something else (panning), so its tail turns no page.
 */
export function createWheelTurns() {
  let total = 0;
  let heardAt = -Infinity;
  let turnedAt = -Infinity;
  let size = 0;
  let spent = false;

  const hear = (delta, now) => {
    if (now - heardAt > QUIET_MS) { total = 0; spent = false; size = 0; }
    heardAt = now;
  };

  return {
    hold(delta, now) {
      hear(delta, now);
      spent = true;
      size = Math.abs(delta);
    },
    turn(event, delta, now) {
      if (!delta) return 0;
      hear(delta, now);
      const before = size;
      size = Math.abs(delta);
      if (isNotch(event)) {
        if (spent && now - turnedAt < NOTCH_MS) return 0;
        // The tail of a flick can look like a click; it only ever shrinks.
        if (spent && size < before) return 0;
      } else {
        if (spent && !(size > before * 1.5 && size >= TURN_PX / 2 && now - turnedAt > FLICK_MS)) return 0;
        if (spent) { spent = false; total = 0; }
        if (Math.sign(delta) !== Math.sign(total)) total = 0;
        total += delta;
        if (Math.abs(total) < TURN_PX) return 0;
      }
      total = 0;
      spent = true;
      turnedAt = now;
      return Math.sign(delta);
    },
  };
}
