import { AccessService } from '#apps/auth/AccessService.mjs';
import { createFoundationActionCatalog, foundationGrants } from '#apps/auth/ActionCatalog.mjs';

// What an administrator may do in Instruct with the household's existing sign-in.
// Live lessons, consent and restricted instructors identify the learner or the
// instructor by scoped sign-in, so their permissions are named nowhere here.
export const parentPermissions = Object.freeze([
  'instruct.enter', 'instruct.courses.read', 'instruct.today.read', 'instruct.people.read',
  'instruct.library.read', 'instruct.draft.write', 'instruct.publish.write', 'instruct.adopt.write', 'instruct.retire.write',
  'instruct.scores.read', 'instruct.scores.write',
  'instruct.enrollments.read', 'instruct.assignments.read', 'instruct.enroll.write', 'instruct.release.write',
  'instruct.edit.write', 'instruct.adjust.write', 'instruct.reviews.read', 'instruct.resolve.write',
  'instruct.calls.read', 'instruct.calls.write',
]);

const administrators = ['owner', 'admin'];
const isRead = id => /\.(?:read|enter)$/.test(id);

/**
 * The access checks Instruct asks for, answered from the live browser policy.
 * It stands in for the scoped runtime while the household has no scoped sign-in.
 * Every answer rereads the session, the roster and the profile.
 */
export function createHouseholdInstruct({ policy, clock = Date.now, logger }) {
  const catalog = createFoundationActionCatalog();
  const grants = [
    ...foundationGrants(),
    ...parentPermissions.flatMap(action => administrators.map(id => ({
      action, scope: 'household', effect: 'allow', grantee: { kind: 'role', id },
    }))),
  ];
  const held = new Set(parentPermissions);
  // A role would otherwise bring every administrator permission Instruct registers.
  const closed = () => catalog.rolePermissions().filter(({ id }) => id.startsWith('instruct.') && !held.has(id))
    .flatMap(({ id: action }) => administrators.map(id => ({
      action, scope: 'household', effect: 'deny', grantee: { kind: 'role', id },
    })));
  const read = householdId => ({ householdId, revision: 1, grants: [...grants, ...closed()] });
  // One page asks several times. Changes and refusals are recorded; allowed reads are not.
  const audit = event => (event.effect === 'allow' && isRead(event.action) ? true : policy.audit(event));
  return {
    catalog,
    accessService: new AccessService({
      audit, catalog, memberships: { forAccount: policy.forAccount, member: policy.forAccount }, clock, logger, policies: { read },
    }),
    policies: { read, readForDecision: read },
    routes: { isCurrent: identity => policy.isCurrent(identity) },
    sessionStore: { resolve: ({ sid, accountId }) => policy.session(sid, accountId) },
  };
}
