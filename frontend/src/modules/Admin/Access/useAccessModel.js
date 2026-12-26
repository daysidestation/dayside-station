import { useApiResource } from '../../../lib/hooks/useApiResource.js';
import { ACCESS_API, apiPathFor } from './accessLinks.js';
import { LOG_NAME, PROBLEM } from './words.js';

// The projection is read per administrator and is never cached past the visit:
// it names people and what each holds.
const READ = { dedupe: false, retryTransient: true };

/** The summary: mode, counts, what is unchecked, and the index of people, screens, services and roles. */
export function useAccessModel() {
  return useApiResource(`${ACCESS_API}/model`, { ...READ, label: LOG_NAME.model });
}

/** One operation, permission, role, person, screen or service. */
export function useAccessEntity(kind, id) {
  return useApiResource(id ? apiPathFor({ kind, id }) : null, { ...READ, label: LOG_NAME.entity(kind) });
}

/** Any other projection read (operations list, search). `path` null reads nothing. */
export function useAccessRead(path, label = LOG_NAME.list) {
  return useApiResource(path, { ...READ, enabled: Boolean(path), label });
}

/**
 * What a failed read means to the person looking at it.
 * `kind` is `refused`, `missing`, `unavailable` or `failed`.
 */
export function describeAccessError(error, what = PROBLEM.thisPage) {
  const status = error?.status;
  if (status === 401) return { kind: 'refused', ...PROBLEM.signIn };
  if (status === 403) return { kind: 'refused', ...PROBLEM.notAdmin };
  if (status === 404) return { kind: 'missing', title: PROBLEM.missing.title(what), detail: error.why ?? PROBLEM.missing.detail };
  if (status === 503) return { kind: 'unavailable', ...PROBLEM.unavailable };
  return { kind: 'failed', title: PROBLEM.failed.title(what), detail: PROBLEM.failed.detail };
}

/** A word the server gives for a count it could not compute, in plain language. */
const REASONS = PROBLEM.reasons;
export const reasonText = word => REASONS[word] ?? String(word ?? PROBLEM.notKnown).replaceAll('_', ' ');
