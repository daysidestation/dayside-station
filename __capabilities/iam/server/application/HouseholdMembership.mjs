import { applyHandover, applyRole, isAdultProfile, membershipKey, membershipOf } from '#domains/access/services/ProfileMembership.mjs';

const refuse = (status, code) => ({ status, code });
const KEPT_MS = 5 * 60_000;
const WORD = { owner: 'the owner', admin: 'an administrator', member: 'a member' };

/**
 * Who is the owner, an administrator or a member of the household, and the
 * only way that changes: the owner makes another adult an administrator or a
 * member again, or hands the ownership to another adult.
 *
 * It reads and writes the member profiles and the household file, which are
 * what today's checks read (ProfileMembership.mjs). Every change is previewed,
 * then activated by its digest; a handover also has to name the successor again.
 *
 * `store`   { readHousehold(), writeHousehold(h), readProfile(id), writeProfile(id, p), hasPassword(id) }
 * `record`  saves one history entry before anything is written; a change that cannot be recorded is refused
 * `endSessions(id)` signs a person out, since a session carries the roles it was created with
 */
export function createHouseholdMembership({ store, record, endSessions = () => {}, clock = Date.now, token = () => globalThis.crypto.randomUUID(), logger = null }) {
  const pending = new Map();

  function state() {
    const household = store.readHousehold();
    const year = new Date(clock()).getUTCFullYear();
    const users = Array.isArray(household?.users) ? household.users.filter(id => typeof id === 'string') : [];
    const people = users.map(id => {
      const profile = store.readProfile(id);
      const adult = isAdultProfile(profile, year);
      const signIn = Boolean(profile) && store.hasPassword(id) === true;
      return { id, profile, adult, signIn, membership: membershipOf(household, profile, id) };
    });
    return { household, people, owner: people.find(row => row.membership === 'owner') ?? null };
  }

  /** Why this person cannot be an administrator or the owner, or null. */
  function unfit(person) {
    if (!person.profile) return 'no_profile';
    if (!person.adult) return 'not_adult';
    if (!person.signIn) return 'no_sign_in';
    return null;
  }

  const isOwner = (current, actorId) => Boolean(current.owner && current.owner.id === actorId && current.owner.adult);

  function read(actorId) {
    const current = state();
    return {
      ownerId: current.owner?.id ?? null, you: actorId ?? null, canChange: isOwner(current, actorId),
      people: current.people.map(person => ({
        id: person.id, membership: person.membership, adult: person.adult, signIn: person.signIn, unfit: unfit(person),
      })),
    };
  }

  /** The change as it would be made now, or a refusal. Writes nothing. */
  function plan(actorId, change) {
    const current = state();
    if (!isOwner(current, actorId)) return refuse(403, 'owner_only');
    const { kind, personId, role } = change ?? {};
    const target = typeof personId === 'string' ? current.people.find(row => row.id === personId) : null;
    if (!target) return refuse(404, 'no_such_member');
    if (kind === 'role') {
      if (!['admin', 'member'].includes(role)) return refuse(400, 'invalid_change');
      // The owner stops being the owner only by handing over, so the household always has one.
      if (target.id === actorId || target.membership === 'owner') return refuse(409, 'owner_needs_handover');
      if (role === 'admin' && unfit(target)) return refuse(409, unfit(target));
      // Also true of an administrator's profile that holds more than an administrator's roles: setting it again tidies it.
      if (membershipKey(applyRole(target.profile, role)) === membershipKey(target.profile)) return refuse(409, 'no_change');
      const signedOut = [target.id];
      return { current, target, signedOut, summary: { kind, personId: target.id, from: target.membership, to: role, signedOut,
        text: `${target.id} becomes ${WORD[role]}.` } };
    }
    if (kind === 'handover') {
      if (target.id === actorId) return refuse(409, 'no_change');
      if (unfit(target)) return refuse(409, unfit(target));
      const signedOut = [actorId, target.id];
      return { current, target, signedOut, summary: { kind, personId: target.id, from: target.membership, to: 'owner', outgoing: actorId, outgoingTo: 'admin', signedOut,
        movesHead: true,
        text: `${target.id} becomes the owner and the head of the household. ${actorId} stops being the owner and stays an administrator.` } };
    }
    return refuse(400, 'invalid_change');
  }

  const stamp = (plan, change) => JSON.stringify([change.kind, change.personId, change.role ?? null, plan.current.household?.head ?? null,
    plan.current.people.map(person => [person.id, membershipKey(person.profile), person.adult, person.signIn])]);

  function preview(actorId, change) {
    const planned = plan(actorId, change);
    if (planned.status) return planned;
    const wanted = { kind: change.kind, personId: change.personId, ...(change.kind === 'role' ? { role: change.role } : {}) };
    const digest = token();
    const now = clock();
    for (const [key, row] of pending) if (now - row.at >= KEPT_MS) pending.delete(key);
    if (pending.size >= 64) pending.delete(pending.keys().next().value);
    pending.set(digest, { actorId, change: wanted, stamp: stamp(planned, wanted), at: now });
    return { digest, summary: planned.summary, needsConfirm: wanted.kind === 'handover' };
  }

  function activate(actorId, digest, confirm = null) {
    const staged = typeof digest === 'string' ? pending.get(digest) : null;
    if (!staged || staged.actorId !== actorId || clock() - staged.at >= KEPT_MS) return refuse(409, 'stale');
    const planned = plan(actorId, staged.change);
    if (planned.status) { pending.delete(digest); return planned; }
    if (stamp(planned, staged.change) !== staged.stamp) { pending.delete(digest); return refuse(409, 'stale'); }
    // A handover is confirmed a second time, by naming who receives it.
    if (staged.change.kind === 'handover' && confirm !== staged.change.personId) return refuse(400, 'confirm_required');
    pending.delete(digest);
    const { target, summary } = planned;
    const { kind, from, to } = summary;
    const entry = { change: kind, actor: actorId, person: target.id, from, to };
    try {
      if (record({ ...entry, at: clock() }) !== true) return refuse(503, 'history_unavailable');
    } catch (error) {
      logger?.error?.('access.membership.history_failed', { error: error.message });
      return refuse(503, 'history_unavailable');
    }
    try {
      return apply(actorId, planned);
    } catch (error) {
      // The history must not say a change was made that was not.
      let handedOver = false;
      try { handedOver = kind === 'handover' && store.readHousehold()?.head === target.id; } catch { /* unknown: say it did not complete */ }
      try { record({ ...entry, at: clock(), incomplete: true, ...(handedOver ? {} : { failed: true }) }); } catch { /* already logged below */ }
      logger?.error?.('access.membership.change_failed', { change: kind, handedOver, error: error.message });
      throw error;
    }
  }

  function apply(actorId, { current, target, summary }) {
    const { kind, to } = summary;
    if (kind === 'role') {
      // First, so a failure never leaves a session with roles the profile lost.
      endSessions(target.id);
      store.writeProfile(target.id, applyRole(target.profile, to));
    } else {
      const steps = applyHandover(current.household, current.owner.profile, target.profile, target.id);
      store.writeProfile(actorId, steps.prepared);
      try {
        store.writeProfile(target.id, steps.successor);
        store.writeHousehold(steps.household);
      } catch (error) {
        // Not handed over. Put back what was written, as far as it can be.
        for (const [id, profile] of [[target.id, target.profile], [actorId, current.owner.profile]]) {
          try { store.writeProfile(id, profile); } catch { logger?.error?.('access.membership.not_put_back', { change: 'handover' }); }
        }
        throw error;
      }
      // Handed over from here on. The successor signs in again as the owner; the outgoing owner as an administrator.
      endSessions(target.id);
      endSessions(actorId);
      store.writeProfile(actorId, steps.outgoing);
    }
    logger?.warn?.('access.membership.changed', { change: kind, to });
    return { done: true, summary };
  }

  return { read, preview, activate };
}
