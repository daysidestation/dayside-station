/**
 * Whether a message Station received is the proof a hardware check waits for.
 *
 * `expected` is written in the household's checklist. Its keys are paths into the message ("data.rpm"), and every one
 * must match:
 *   a value         the same value
 *   a list          any of them
 *   {min}, {max}    a number within them
 *   other fields    a nested message; for a list in the message, one entry that matches
 */
export function matches(expected, actual) {
  if (Array.isArray(actual)) return actual.some(entry => matches(expected, entry));
  if (Array.isArray(expected)) return expected.some(option => matches(option, actual));
  if (expected === null || typeof expected !== 'object') return expected === actual;
  if ('min' in expected || 'max' in expected) {
    return typeof actual === 'number' && actual >= (expected.min ?? -Infinity) && actual <= (expected.max ?? Infinity);
  }
  if (actual === null || typeof actual !== 'object') return false;
  const paths = Object.entries(expected);
  return paths.length > 0 && paths.every(([path, value]) => matches(value, path.split('.').reduce((at, key) => at?.[key], actual)));
}

const words = value => (typeof value === 'string' && value.trim() ? value.trim() : null);
const matcher = value => (value && typeof value === 'object' && Object.keys(value).length ? value : null);

/**
 * The checklist as it can be used: an entry with no id, name or instruction is left out, and so is a second one with
 * an id already seen. A check with no `seen` can only be answered by the person doing it.
 */
export function readChecklist(raw) {
  const seenIds = new Set();
  return (Array.isArray(raw) ? raw : []).flatMap(entry => {
    const id = words(entry?.id), name = words(entry?.name), instruction = words(entry?.do);
    if (!id || !name || !instruction || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) || seenIds.has(id)) return [];
    seenIds.add(id);
    return [{ id, name, do: instruction, place: words(entry.place) ?? 'Elsewhere', help: words(entry.help),
      ask: words(entry.ask), seen: matcher(entry.seen), awake: matcher(entry.awake) }];
  });
}
