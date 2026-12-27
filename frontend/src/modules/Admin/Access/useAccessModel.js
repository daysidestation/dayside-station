import { useEffect, useRef, useState } from 'react';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';
import { ACCESS_API, apiPathFor } from './accessLinks.js';
import { useAccessShell } from './accessShell.js';
import { LOG_NAME, PROBLEM } from './words.js';

// The projection is read per administrator and is never cached past the visit:
// it names people and what each holds.
const READ = { dedupe: false, retryTransient: true };

/**
 * A read as the person may have it. After a 401 or 403 nothing it gave before is handed on, not even while
 * it is asked again. Any other failure leaves what was read on screen.
 */
function useAllowed(resource) {
  const refused = useRef(null);
  if (resource.error?.status === 401 || resource.error?.status === 403) refused.current = resource.data;
  return resource.data !== null && resource.data === refused.current ? { ...resource, data: null } : resource;
}

/** The frame's own read of the summary. Everything inside the frame shares it through `useAccessModel`. */
export function useSummaryRead(enabled = true) {
  return useAllowed(useApiResource(enabled ? `${ACCESS_API}/model` : null, { ...READ, label: LOG_NAME.model }));
}

/**
 * The summary: mode, counts, what is unchecked, and the index of people, screens, services and roles.
 * One read serves the frame and its pages. A page opened later has it read again, and is given nothing
 * from before until that is answered.
 */
export function useAccessModel() {
  const { summary, opened } = useAccessShell();
  const own = useSummaryRead(!summary);
  const [before] = useState(() => (summary && opened.current ? { data: summary.data, error: summary.error } : null));
  useEffect(() => { if (before) summary.reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!summary) return own;
  if (!before || summary.data !== before.data) return summary;
  const error = summary.error === before.error ? null : summary.error;
  return { ...summary, data: null, loading: !error, error };
}

/** One operation, permission, role, person, screen or service. */
export function useAccessEntity(kind, id) {
  return useAllowed(useApiResource(id ? apiPathFor({ kind, id }) : null, { ...READ, label: LOG_NAME.entity(kind) }));
}

/** Any other projection read (operations list, search). `path` null reads nothing. */
export function useAccessRead(path, label = LOG_NAME.list) {
  return useAllowed(useApiResource(path, { ...READ, enabled: Boolean(path), label }));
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
