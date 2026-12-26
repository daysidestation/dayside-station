import { CAPABILITY_GROUPS } from '@shared-contracts/media/capabilities.mjs';

const isFn = (v) => typeof v === 'function';

/** The capability lists of a handler table, one per group of CAPABILITY_GROUPS: the keys of each group, in table order. */
export function deriveCapabilities(handlers) {
  const out = {};
  for (const group of CAPABILITY_GROUPS) {
    out[group] = Object.entries(handlers?.[group] ?? {}).filter(([, handler]) => isFn(handler)).map(([word]) => word);
  }
  return out;
}

/** One handler for each of `words`: how a surface that treats a whole group alike fills its table. */
export function handlerFor(words, handler) {
  return Object.fromEntries(words.map((word) => [word, handler]));
}
