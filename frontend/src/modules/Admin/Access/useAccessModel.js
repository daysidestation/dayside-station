import { useEffect, useRef, useState } from 'react';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';
import { ACCESS_API, apiPathFor } from './accessLinks.js';
import { isRefusal } from './accessLock.js';
import { useAccessShell, useRefusedRead } from './accessShell.js';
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
  if (isRefusal(resource.error?.status)) refused.current = resource.data;
  return resource.data !== null && resource.data === refused.current ? { ...resource, data: null } : resource;
}

/** The frame's own read of the summary. Everything inside the frame shares it through `useAccessModel`. */
export function useSummaryRead(enabled = true) {
  return useAllowed(useApiResource(enabled ? `${ACCESS_API}/model` : null, { ...READ, label: LOG_NAME.model }));
}

/**
 * The summary: mode, counts, what is unchecked, and the index of people, screens, services and roles.
 * One read serves the frame and its pages; the frame decides when it is asked again.
 */
export function useAccessModel(enabled = true) {
  const { summary } = useAccessShell();
  const own = useSummaryRead(!summary && enabled);
  return summary ?? own;
}

/**
 * What no saved policy, group or place changes: the operations, services, jobs and permissions come from the
 * installed contracts, the mode is switched on its own, and the log of refusals is read again on its own time.
 */
const NOT_SAVED_HERE = ['operation-tree', 'system', 'catalog', 'mode', 'refusals'].map(name => `${ACCESS_API}/${name}`);
const changesWithASave = path => !NOT_SAVED_HERE.some(fixed => path === fixed || path.startsWith(fixed + '?'));

/**
 * Every read of the Access pages but the summary, which `saved()` has read again itself. A change saved
 * anywhere in Access has it read again once, also when it was saved from a page left before the answer
 * came. `follows: false` is for a part that says at its call why it does not need that.
 * One that is refused tells the lock of the whole of Access (accessLock.js), whichever part asked for it, and is
 * read again once when Retry has opened that lock (`reopens: false` where it is asked again anyway).
 */
function useProjection(path, label, { follows = true, reopens = true, generation, paused = false } = {}) {
  // On a 403 the frame can reopen itself after checking the policy. A read
  // denied in this round must still wait for an explicit retry.
  const [denied, setDenied] = useState(null);
  const held = generation !== undefined && denied?.generation === generation;
  // A mounted reader may switch away and back to the same address. Its
  // previous list of people must not reappear while the new read is pending.
  const read = useAllowed(useApiResource(path, {
    ...READ, enabled: Boolean(path) && !paused && !held, resetOnDisable: true, label,
    deps: [generation], clearDataOnError: generation !== undefined,
  }));
  const before = useRef(false);
  if (read.data) before.current = true;
  useRefusedRead(held ? denied.error : read.error, path === ACCESS_API ? (before.current ? 'again' : 'first') : null);
  if (generation !== undefined && !held && isRefusal(read.error?.status)) setDenied({ generation, error: read.error });
  const { saves, openings } = useAccessShell();
  const seen = useRef({ saves, openings });
  useEffect(() => {
    const was = seen.current;
    seen.current = { saves, openings };
    const changed = was.saves !== saves && follows && path && changesWithASave(path);
    if (changed || (was.openings !== openings && reopens && path && isRefusal(read.error?.status))) read.reload();
  }, [saves, openings]); // eslint-disable-line react-hooks/exhaustive-deps
  // A new policy can leave the path unchanged. Hide the previous answer in
  // the render that asks again, before the transport's effect starts.
  const [accepted, setAccepted] = useState(generation);
  // This effect follows the resource effect. A fast answer can settle in
  // the same batch as its loading transition, skipping a loading render.
  useEffect(() => { setAccepted(generation); }, [generation]);
  if (held) return { ...read, error: denied.error, data: null, loading: false };
  if (generation !== undefined && (paused || accepted !== generation || read.loading || read.error)) {
    return { ...read, data: null, loading: !paused && !read.error };
  }
  return read;
}

/** One operation, permission, role, person, screen or service. */
export const useAccessEntity = (kind, id, options) => useProjection(id ? apiPathFor({ kind, id }) : null, LOG_NAME.entity(kind), options);

/** Any other read: the policy, the history, the household's places, a tree, a search. `path` null reads nothing. */
export const useAccessRead = (path, label = LOG_NAME.list, options = undefined) => useProjection(path, label, options);

/**
 * What a failed read means to the person looking at it.
 * `kind` is `refused`, `missing`, `unavailable` or `failed`.
 */
export function describeAccessError(error, what = PROBLEM.thisPage) {
  const status = error?.status;
  if (status === 401) return { kind: 'refused', ...PROBLEM.signIn };
  if (status === 403) return { kind: 'refused', ...PROBLEM.notAdmin };
  if (status === 404) return { kind: 'missing', title: PROBLEM.missing.title(what), detail: error.why ?? PROBLEM.missing.detail };
  if (status === 503) return { kind: 'unavailable', title: PROBLEM.unavailable.title(what), detail: PROBLEM.unavailable.detail };
  return { kind: 'failed', title: PROBLEM.failed.title(what), detail: PROBLEM.failed.detail };
}

/** A word the server gives for a count it could not compute, in plain language. */
const REASONS = PROBLEM.reasons;
export const reasonText = word => REASONS[word] ?? String(word ?? PROBLEM.notKnown).replaceAll('_', ' ');
