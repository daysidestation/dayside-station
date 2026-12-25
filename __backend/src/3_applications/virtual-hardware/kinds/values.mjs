/** The inputs an action asks for, as data the page draws its controls from. */
export const number = (id, label, { min, max, step = 1, start, unit }) => ({ id, label, type: 'number', min, max, step, start, unit });
/** One key of a keyboard, by its MIDI number. */
export const keys = (id, label, { min, max, start }) => ({ id, label, type: 'keys', min, max, step: 1, start });
export const choice = (id, label, options, start = options[0]?.id) => ({ id, label, type: 'choice', options, start });
export const text = (id, label, { max = 80, hint } = {}) => ({ id, label, type: 'text', max, ...(hint ? { hint } : {}) });

/** The values as the action may use them, or null when one of them is not allowed. */
export function readValues(inputs = [], given = {}) {
  const values = {};
  for (const input of inputs) {
    const value = given?.[input.id] ?? input.start;
    if (input.type === 'number' || input.type === 'keys') {
      if (typeof value !== 'number' || !Number.isFinite(value) || (input.type === 'keys' && !Number.isInteger(value)) || value < input.min || value > input.max) return null;
    } else if (input.type === 'choice') {
      if (!input.options.some(({ id }) => id === value)) return null;
    } else if (typeof value !== 'string' || !value.trim() || value.length > input.max) return null;
    values[input.id] = input.type === 'text' ? value.trim() : value;
  }
  return values;
}

/** "Robin's", "The Oyls'". */
export const whose = (name) => (name.endsWith('s') ? `${name}'` : `${name}'s`);
/** A device id made from the names in the household's own settings. */
export const idFrom = (...parts) => parts.join('-').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
