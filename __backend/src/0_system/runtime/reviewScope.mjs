/**
 * reviewScope: lookups shared by one read-only review.
 *
 * The access pages explain hundreds of permissions for one page view. Inside
 * `runReview` those explanations share what they looked up. Nothing is kept
 * after it ends, and a decision that lets something happen never reads it.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage();

/** A review started inside another one joins it. */
export const runReview = fn => storage.getStore() ? fn() : storage.run(new Map(), fn);

/** @returns {Map|null} the current review's shared lookups */
export const currentReview = () => storage.getStore() ?? null;
