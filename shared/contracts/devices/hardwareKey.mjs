/**
 * What a piece of hardware is, whichever port it is in. A serial only ever appears as the first 12 hex digits of the
 * SHA-256 of its text. `@<place>` is added when two connected items would otherwise have one key.
 *
 * A monitor's maker and product are the three letters and four lowercase hex digits of its own ID (EDID). Its serial is
 * the number in the EDID, hashed as decimal text; 0, 0xffffffff and 0x01010101 count as no serial. Any other display
 * name is the connector it is on. Addresses that systems give when the real one is hidden are refused.
 */
const HASH = '(:[0-9a-f]{12})?';
const ADDRESS = '((?!(?:00:){5}00|(?:ff:){5}ff|02:(?:00:){4}00)(?:[0-9a-f]{2}:){5}[0-9a-f]{2})';
const FORMS = Object.freeze({
  usb: new RegExp(`^usb:[0-9a-f]{4}:[0-9a-f]{4}${HASH}$`),
  display: new RegExp(`^display:[A-Z]{3}-[0-9a-f]{4}${HASH}$`),
  bluetooth: new RegExp(`^bluetooth:${ADDRESS}$`),
  wifi: new RegExp(`^wifi:${ADDRESS}$`),
  ethernet: new RegExp(`^ethernet:${ADDRESS}$`),
});
const CONNECTOR = /^display:[\w.-]{1,64}$/;
const PLACE = /^[\w.:-]{1,64}$/;

export const INTERFACES = Object.freeze(Object.keys(FORMS));

/** The interface a key belongs to and the one basis it can have: only a unique ID, in no particular place, is `id`. */
function read(key) {
  if (typeof key !== 'string') return null;
  const [base, place, ...more] = key.split('@');
  if (more.length || (place !== undefined && !PLACE.test(place))) return null;
  const kind = INTERFACES.find(name => base.startsWith(`${name}:`));
  const match = kind && FORMS[kind].exec(base);
  if (!match && !CONNECTOR.test(base)) return null;
  if (!match || place !== undefined) return { kind, basis: 'place' };
  return { kind, basis: match[1] ? 'id' : 'model' };
}

export const hardwareKey = key => read(key) !== null;
/** What a key stands on: the device's own ID (`id`), its model only (`model`), or where it is (`place`). */
export const basisOf = key => read(key)?.basis ?? null;
export const interfaceOf = key => read(key)?.kind ?? null;

/** Whether a key is what its basis says, so a guess is never shown as certain. */
export function keyFits(key, basis) {
  const found = basisOf(key);
  return found !== null && found === basis;
}
