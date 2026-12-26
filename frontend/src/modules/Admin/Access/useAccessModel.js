import { useApiResource } from '../../../lib/hooks/useApiResource.js';
import { ACCESS_API, apiPathFor } from './accessLinks.js';

// The projection is read per administrator and is never cached past the visit:
// it names people and what each holds.
const READ = { dedupe: false, retryTransient: true };

/** The summary: mode, counts, what is unchecked, and the index of people, screens, services and roles. */
export function useAccessModel() {
  return useApiResource(`${ACCESS_API}/model`, { ...READ, label: 'access model' });
}

/** One operation, permission, role, person, screen or service. */
export function useAccessEntity(kind, id) {
  return useApiResource(id ? apiPathFor({ kind, id }) : null, { ...READ, label: `access ${kind}` });
}

/** Any other projection read (operations list, search). `path` null reads nothing. */
export function useAccessRead(path, label = 'access list') {
  return useApiResource(path, { ...READ, enabled: Boolean(path), label });
}

/**
 * What a failed read means to the person looking at it.
 * `kind` is `refused`, `missing`, `unavailable` or `failed`.
 */
export function describeAccessError(error, what = 'This page') {
  const status = error?.status;
  if (status === 401) return { kind: 'refused', title: 'Sign in to read the access model',
    detail: 'The access model names people and what each can do, so it always takes a signed-in administrator.' };
  if (status === 403) return { kind: 'refused', title: 'Only an administrator can read the access model',
    detail: 'This sign-in does not open it. Nothing here is shown to anyone else.' };
  if (status === 404) return { kind: 'missing', title: `${what} is not in the access model`,
    detail: 'It may have been renamed or removed. Search for it from the Access overview.' };
  if (status === 503) return { kind: 'unavailable', title: 'The access model could not be built',
    detail: 'The server could not read the contracts, the policy or the pairings just now. Nothing was changed.' };
  return { kind: 'failed', title: `${what} failed to load`, detail: 'Check the connection, then try again.' };
}

/** A word the server gives for a count it could not compute, in plain language. */
const REASONS = {
  member_list_unreadable: 'the household’s people could not be read',
  member_list_unavailable: 'the household’s people are not available',
  pairing_unavailable: 'pairing is not set up on this station',
  pairings_unavailable: 'pairing is not set up on this station',
  pairing_records_unreadable: 'the pairing records could not be read',
  policy_unreadable: 'the access policy could not be read',
  policy_unavailable: 'there is no access policy to read',
  routes_not_surveyed: 'the routes have not been surveyed since the server started',
  measured_by_the_contract_check: 'measured by the contract check, not while the server runs',
};
export const reasonText = word => REASONS[word] ?? String(word ?? 'not known').replaceAll('_', ' ');
