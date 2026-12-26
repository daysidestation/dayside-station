/**
 * The household's first saved access policy, written once when warning mode starts.
 *
 * Until a policy is saved the judge proposes one: the starter policy for the
 * permissions this build declares. Seeding saves exactly that proposal as
 * revision 1, so the judge and Admin read one saved policy the owner can edit.
 * A policy that is already saved is never replaced.
 *
 * The member list is not saved here. People are read from their profiles until
 * enforcement imports them, so a new member shows at once and the import finds
 * no list of ours in its way. __docs/reference/iam/warning-mode.md
 */
export const SEED_NOTE = 'seeded from profiles and declared defaults';

const path = 'auth/access';

/**
 * `store` is the policy store (`read`, `activate`). `propose()` gives the policy
 * to save, `{ grants }`. Returns `{ seeded, revision }`.
 */
export function seedPolicyIfAbsent({ store, propose, householdId, clock = Date.now, receipt = () => `seed-${clock()}` }) {
  const saved = store.read(householdId);
  if (saved.revision > 0) return { seeded: false, revision: saved.revision };
  const { grants } = propose();
  try {
    const published = store.activate(householdId, 0, { grants: grants.map(row => ({ ...row })) }, {
      receipt: receipt(), at: clock(), realActor: 'system', effectiveActor: 'system',
      subjects: [], actions: [], scopes: [], note: SEED_NOTE,
    });
    return { seeded: true, revision: published.revision };
  } catch (error) {
    // Somebody saved one in the same moment. Theirs stands.
    if (error.code !== 'stale_revision') throw error;
    return { seeded: false, revision: store.read(householdId).revision };
  }
}

export const DEFAULTS_NOTE = 'added the defaults of newly declared permissions';

/**
 * A build that declares new permissions proposes grants for them that the saved
 * policy has never held. Add those, and only those: Admin never takes the last
 * grant of a permission away, so a permission the saved policy does not mention
 * is one that is new. A permission it does mention is left exactly as saved.
 * Returns `{ added, revision }`.
 */
export function addNewDefaults({ store, propose, householdId, clock = Date.now, receipt = () => `defaults-${clock()}` }) {
  const saved = store.read(householdId);
  if (saved.revision === 0) return { added: 0, revision: 0 };
  const held = new Set(saved.grants.map(row => row.action));
  const missing = propose().grants.filter(row => !held.has(row.action)).map(row => ({ ...row }));
  if (!missing.length) return { added: 0, revision: saved.revision };
  const { bindings, groupProfiles, roles, assignments, groups } = saved;
  try {
    const published = store.activate(householdId, saved.revision, {
      bindings, groupProfiles, roles, assignments, groups, grants: [...saved.grants.map(row => ({ ...row })), ...missing],
    }, { receipt: receipt(), at: clock(), realActor: 'system', effectiveActor: 'system',
      subjects: [], actions: [...new Set(missing.map(row => row.action))].slice(0, 200), scopes: [], note: DEFAULTS_NOTE });
    return { added: missing.length, revision: published.revision };
  } catch (error) {
    if (error.code !== 'stale_revision') throw error;
    return { added: 0, revision: store.read(householdId).revision };
  }
}

/**
 * What warning mode calls as it starts, with the judge's own rules, and again on
 * its next checks for as long as the policy could not be saved. Returns true once
 * there is nothing left to do. It never throws: a house that cannot save a policy
 * is judged by the proposed one, as before.
 */
export function createPolicySeeder({ dataService, clock = Date.now, logger = null }) {
  let complained = null;
  return function seed(runtime) {
    const householdId = runtime.primary;
    try {
      const { seeded, revision } = seedPolicyIfAbsent({
        store: runtime.savedPolicies, householdId, clock, propose: () => runtime.proposedPolicy(householdId),
      });
      if (!seeded) {
        const topped = addNewDefaults({ store: runtime.savedPolicies, householdId, clock, propose: () => runtime.proposedPolicy(householdId) });
        if (topped.added) logger?.warn?.('iam.policy.defaults_added', { householdId, revision: topped.revision, grants: topped.added });
      }
      const kept = runtime.savedPolicies.read(householdId).grants.length;
      if (seeded) logger?.warn?.('iam.policy.seeded', { householdId, revision, grants: kept });
      // Grants for permissions this build no longer declares are left out as the policy is read.
      const written = dataService.household.readStrictEntry(path, householdId).value?.grants?.length ?? kept;
      if (written > kept) logger?.warn?.('iam.policy.retired_grants_ignored', { householdId, grants: written - kept });
      return true;
    } catch (error) {
      if (complained !== error.message) logger?.error?.('iam.policy.seed_failed', { householdId, error: error.message });
      complained = error.message;
      return false;
    }
  };
}
