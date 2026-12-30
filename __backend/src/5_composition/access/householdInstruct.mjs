import { tokenResolver } from '#api/middleware/tokenResolver.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { permissionRecord } from './contractCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createFoundationActionCatalog, foundationGrants } from '#apps/auth/ActionCatalog.mjs';

// What an administrator may do in Instruct with the household's existing sign-in.
// The administrator directs a lesson and the learner needs no sign-in. Consent, a learner's own screen, media in a
// room and restricted instructors identify those people by scoped sign-in, so their permissions are named nowhere here.
export const parentPermissions = Object.freeze([
  'instruct.enter', 'instruct.courses.read', 'instruct.today.read', 'instruct.people.read',
  'instruct.library.read', 'instruct.draft.write', 'instruct.publish.write', 'instruct.adopt.write', 'instruct.retire.write',
  'instruct.scores.read', 'instruct.scores.write',
  'instruct.enrollments.read', 'instruct.assignments.read', 'instruct.enroll.write', 'instruct.release.write',
  'instruct.edit.write', 'instruct.adjust.write', 'instruct.reviews.read', 'instruct.resolve.write',
  'instruct.calls.read', 'instruct.calls.write',
  'instruct.sessions.read', 'instruct.sessions.write', 'instruct.observe.read', 'instruct.direct.write', 'instruct.launch.write',
]);
// What a workout inside a lesson reads and saves. Only Instruct asks this service, so nothing else opens.
const workoutPermissions = ['fitness.read', 'fitness.shared.sessions.read', 'fitness.shared.save.write', 'fitness.shared.strength.write'];
/** A director's screen asks again with every tap and every ten seconds. One record covers this long. */
const DIRECTING_RECORD_MS = 10 * 60_000;
const directing = ['instruct.sessions.write', 'instruct.direct.write', 'instruct.resolve.write', ...workoutPermissions];

const administrators = ['owner', 'admin'];
const isRead = id => /\.(?:read|enter)$/.test(id);

/**
 * The access checks Instruct asks for, answered from the live browser policy.
 * It stands in for the scoped runtime while the household has no scoped sign-in.
 * Every answer rereads the session, the roster and the profile.
 */
export function createHouseholdInstruct({ policy, clock = Date.now, logger, householdId, tokenOptions }) {
  const catalog = createFoundationActionCatalog();
  // Instruct's own manifest registers the rest. The lesson connection's two belong to the station's, and their
  // authority is what puts directing on record.
  const [station] = loadContractManifests(['__backend']);
  for (const id of ['instruct.observe.read', 'instruct.direct.write']) {
    const permission = station.permissions.find(row => row.id === id);
    if (permission?.authority !== 'admin') throw new Error('Missing live lesson permission ' + id);
    if (!catalog.action(id)) catalog.registerAction(permission);
    catalog.registerRolePermission(permissionRecord({ ...permission, operations: [] }, permission.authority));
  }
  for (const id of workoutPermissions) if (!catalog.action(id)) {
    catalog.registerAction({ id, scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] });
  }
  const grants = [
    ...foundationGrants(),
    ...[...parentPermissions, ...workoutPermissions].flatMap(action => administrators.map(id => ({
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
  const recorded = new Map();
  const audit = event => {
    if (event.effect !== 'allow') return policy.audit(event);
    if (isRead(event.action)) return true;
    if (!directing.includes(event.action)) return policy.audit(event);
    const key = event.effectiveActor + ' ' + event.action, now = clock();
    if (now - (recorded.get(key) ?? -Infinity) < DIRECTING_RECORD_MS) return true;
    const receipt = policy.audit(event);
    recorded.set(key, now);
    return receipt;
  };
  const authenticate = tokenOptions && tokenResolver(tokenOptions);
  return {
    catalog,
    /** The administrator's own sign-in on the lesson connection, checked again with every message. */
    lessonAccess: authenticate && {
      async connect({ headers }) {
        if (!headers.origin || !policy.enabled()) return null;
        const req = { householdId, headers: { cookie: headers.cookie } };
        await new Promise((done, fail) => { authenticate(req, null, error => (error ? fail(error) : done())); });
        const identity = policy.identify(req.user, householdId);
        return identity?.membership.roles.some(role => administrators.includes(role)) ? identity : null;
      },
      active: identity => identity.evidence[0].expiresAt > clock() && policy.isCurrent(identity),
    },
    accessService: new AccessService({
      audit, catalog, memberships: { forAccount: policy.forAccount, member: policy.forAccount }, clock, logger, policies: { read },
    }),
    policies: { read, readForDecision: read },
    routes: { isCurrent: identity => policy.isCurrent(identity) },
    sessionStore: { resolve: ({ sid, accountId }) => policy.session(sid, accountId) },
  };
}
