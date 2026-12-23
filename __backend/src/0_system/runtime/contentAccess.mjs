/**
 * The content limits on the caller of the current request, for the code that
 * reads content far below HTTP. The access layer sets it after it has verified
 * the caller. Outside a request, and for a caller without limits, it is null.
 *
 * `labels` lists the label names the limits mention, so a source looks up only
 * those. `decide(facts)` answers `{ effect, reason }` for one item.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage();

/** @param {{labels: string[], decide: (facts: object|null) => {effect: string}}|null} access */
export const runWithContentAccess = (access, fn) => storage.run(access ?? null, fn);
export const currentContentAccess = () => storage.getStore() ?? null;
