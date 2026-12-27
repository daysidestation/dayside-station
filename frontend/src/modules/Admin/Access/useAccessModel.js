import { createContext, useContext, useEffect, useRef } from 'react';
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
export function useAccessModel() {
  const { summary } = useAccessShell();
  const own = useSummaryRead(!summary);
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
function useProjection(path, label, { follows = true, reopens = true } = {}) {
  const read = useAllowed(useApiResource(path, { ...READ, enabled: Boolean(path), label }));
  const before = useRef(false);
  if (read.data) before.current = true;
  useRefusedRead(read.error, path === ACCESS_API ? (before.current ? 'again' : 'first') : null);
  const { saves, openings } = useAccessShell();
  const seen = useRef({ saves, openings });
  useEffect(() => {
    const was = seen.current;
    seen.current = { saves, openings };
    const changed = was.saves !== saves && follows && path && changesWithASave(path);
    if (changed || (was.openings !== openings && reopens && path && isRefusal(read.error?.status))) read.reload();
  }, [saves, openings]); // eslint-disable-line react-hooks/exhaustive-deps
  return read;
}

/** One operation, permission, role, person, screen or service. */
export const useAccessEntity = (kind, id, options) => useProjection(id ? apiPathFor({ kind, id }) : null, LOG_NAME.entity(kind), options);

/** Any other read: the policy, the history, the household's places, a tree, a search. `path` null reads nothing. */
export const useAccessRead = (path, label = LOG_NAME.list, options = undefined) => useProjection(path, label, options);

// The frame owns a single outline while the side list is visible. A filter
// changes the API request, so that list reads its own matches. Nothing is
// kept across visits and every read still shares the refusal and save rules.
export const TreeOutline = createContext(null);
export const treePath = params => ACCESS_API + '/operation-tree?' +
  new URLSearchParams(Object.entries(params).filter(([, value]) => value != null && value !== '')).toString();

export function useTreeOutline(kind, channel, query = '') {
  const shared = useContext(TreeOutline);
  const permissions = kind === 'permission';
  const path = !kind ? null : permissions ? ACCESS_API + '/permission-tree' : treePath({ channel, query });
  const same = path && shared?.path === path;
  const own = useAccessRead(same ? null : path, permissions ? LOG_NAME.permissions : 'operations');
  return same ? shared : { ...own, path };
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
