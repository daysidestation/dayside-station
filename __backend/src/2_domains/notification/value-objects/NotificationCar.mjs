import { findPushTextDefects } from '../push/pushText.mjs';

/**
 * What a push does while its phone projects to Android Auto
 * (__docs/reference/notifications/push-standard.md "In the car").
 *
 *   speak  sent to the car at once, as a message from Dayside Station that is read aloud;
 *          needs `spoken`, one or two sentences written to be heard
 *   hold   kept on the phone until the drive ends, then summed up in one card (the default)
 *   never  phone only, as when not driving
 *
 * Off the car every push behaves as before, whatever its mode.
 */
export const CAR_MODES = Object.freeze(['speak', 'hold', 'never']);
const MAX_SPOKEN = 240;
// Heard, not read: no links, no ids, no symbols a voice reads letter by letter.
const UNSPEAKABLE = /(https?:\/\/|www\.|[#{}<>|`*_\\]|\p{Extended_Pictographic})/u;

export class NotificationCar {
  constructor({ mode = 'hold', spoken = null } = {}) {
    if (!CAR_MODES.includes(mode)) {
      throw new Error(`NotificationCar: invalid mode "${mode}". Valid: ${CAR_MODES.join(', ')}`);
    }
    if (mode === 'speak') {
      if (typeof spoken !== 'string' || spoken.trim().length < 1 || spoken.length > MAX_SPOKEN) {
        throw new Error(`NotificationCar: a spoken push needs spoken text of 1-${MAX_SPOKEN} characters`);
      }
      const defects = findPushTextDefects(spoken);
      if (defects.length) throw new Error(`NotificationCar: spoken text has text defects: ${defects.join(', ')}`);
      if (UNSPEAKABLE.test(spoken)) throw new Error('NotificationCar: spoken text must not hold links, symbols or emoji');
    }
    this.mode = mode;
    this.spoken = mode === 'speak' ? spoken.trim() : null;
    Object.freeze(this);
  }

  /** null or undefined: the default (hold). */
  static from(raw) {
    if (raw instanceof NotificationCar) return raw;
    return new NotificationCar(raw ?? {});
  }

  toWire() {
    return { mode: this.mode, spoken: this.spoken };
  }
}

export default NotificationCar;
