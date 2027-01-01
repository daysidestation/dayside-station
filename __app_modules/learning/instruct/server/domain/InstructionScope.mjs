import { ValidationError } from '#domains/core/errors/index.mjs';

// Literal names only. Adding a new action never expands an existing grant.
export const instructionFamilies = Object.freeze({
  visibility: ['identify', 'enrollment', 'schedule', 'progress', 'history', 'submissions', 'recordings', 'biometrics', 'instructorNotes'],
  assessment: ['annotate', 'feedback', 'notes', 'grade', 'regrade', 'attest', 'requestRevision', 'approveAdvancement', 'flag'],
  curriculum: ['browse', 'author', 'compose', 'defineCriteria', 'publish', 'revise', 'retire'],
  assignments: ['recommend', 'enroll', 'assign', 'scheduleAssignment', 'setGoals', 'adjustPacing', 'excuse', 'unlock', 'reassign', 'withdraw', 'overrideAssignment'],
  observation: ['presence', 'activity', 'performance', 'telemetry', 'appView', 'listen', 'watch'],
  communication: ['message', 'prompt', 'invite', 'call', 'dropIn', 'present', 'point', 'annotateLive', 'demonstrate', 'participate'],
  direction: ['navigate', 'transport', 'configure', 'direct', 'assist', 'intervene', 'override'],
});
const actions = new Set(Object.values(instructionFamilies).flat());
const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,121}$/.test(value);
const fields = ['id', 'householdId', 'accountId', 'personId', 'participantId', 'discipline', 'resourceId'];

const conditions = new Set(['standing', 'notify', 'scheduled', 'accepted-session', 'participant-initiated', 'per-action']);

function validCondition(row) {
  if (!conditions.has(row.condition)) return false;
  if (row.revokedAt !== undefined && (!Number.isSafeInteger(row.revokedAt) || row.effect !== 'allow')) return false;
  if (row.condition !== 'scheduled') return row.window === undefined;
  const window = row.window;
  return Number.isSafeInteger(window?.startsAt) && Number.isSafeInteger(window.expiresAt)
    && Object.keys(window).length === 2 && row.startsAt <= window.startsAt
    && window.startsAt < window.expiresAt && window.expiresAt <= row.expiresAt;
}

export function validRelationships(value) {
  const invalid = () => { throw new ValidationError('Invalid instruction relationships', { code: 'invalid_relationships' }); };
  if (!Number.isSafeInteger(value?.revision) || value.revision < 1 || !Array.isArray(value.grants)
      || Object.keys(value).some(key => !['revision', 'grants'].includes(key))) invalid();
  const seen = new Set();
  for (const row of value.grants) {
    if (!fields.every(key => identifier(row?.[key])) || seen.has(row.id)
        || Object.keys(row).some(key => !fields.includes(key) && !['actions', 'effect', 'startsAt', 'expiresAt', 'condition', 'window', 'revokedAt'].includes(key))
        || !['allow', 'deny'].includes(row.effect) || !Array.isArray(row.actions) || !row.actions.length
        || !row.actions.every(name => actions.has(name)) || !Number.isSafeInteger(row.startsAt)
        || !Number.isSafeInteger(row.expiresAt) || row.expiresAt <= row.startsAt || !validCondition(row)) invalid();
    seen.add(row.id);
  }
  return value;
}

function verifiedMember(identity, householdId, members, now, participant, administrator = false) {
  const { actor, membership, session, evidence } = identity ?? {};
  if (!householdId || householdId !== identity?.householdId || actor?.kind !== 'account' || !actor.id
      || !membership?.personId || !session?.id || !Array.isArray(evidence)
      || !evidence.some(item => item.kind === 'session' && item.ref === session.id && Number.isFinite(item.expiresAt)
        && item.expiresAt > now) || !Array.isArray(members)) return false;
  const bindings = members.filter(row => row.active && (row.accountId === actor.id || row.personId === membership.personId
    || ((participant || administrator) && membership.storageKey && row.storageKey === membership.storageKey)));
  return bindings.length === 1 && [bindings[0], membership].every(member =>
    member.accountId === actor.id && member.personId === membership.personId && member.active === true
    && member.householdId === householdId && member.ageClass === 'adult' && member.revision === membership.revision
    && Number.isSafeInteger(member.revision) && Array.isArray(member.roles)
    && (administrator ? member.storageKey === membership.storageKey && !member.roles.includes('instruct-only')
      && member.roles.some(role => role === 'admin' || role === 'owner')
      : participant ? member.storageKey && member.storageKey === membership.storageKey
      && !member.roles.some(role => ['admin', 'owner', 'instruct-only'].includes(role))
      : member.roles.length === 1 && member.roles[0] === 'instruct-only' && !member.groups?.length));
}

export function boundAdministrator(identity, householdId, members, now) {
  return verifiedMember(identity, householdId, members, now, false, true);
}

export function boundInstructor(identity, householdId, members, now) {
  return verifiedMember(identity, householdId, members, now, false);
}

export function boundParticipant(identity, householdId, members, now) {
  return verifiedMember(identity, householdId, members, now, true);
}

export function validNow(grant, now) {
  return grant.revokedAt === undefined && grant.startsAt <= now && now < grant.expiresAt
    && (grant.condition !== 'scheduled' || (grant.window?.startsAt <= now && now < grant.window.expiresAt));
}

export function activeScope(identity, grant, now) {
  return grant.accountId === identity.actor.id && grant.personId === identity.membership.personId
    && grant.householdId === identity.householdId && validNow(grant, now);
}

// A single grant covers the complete requested operation. A matching denial
// of any constituent action wins even when a second grant covers all of them.
export function instructionScope(identity, grants, required, target, now, approved) {
  if (target?.householdId !== identity.householdId || !required.length || !required.every(action => actions.has(action))) return false;
  let allowed = false;
  for (const grant of grants) {
    if (!activeScope(identity, grant, now) || grant.participantId !== target.participantId
        || grant.discipline !== target.discipline || grant.resourceId !== target.resourceId) continue;
    if (grant.effect === 'deny' && required.some(action => grant.actions.includes(action))) return false;
    if (grant.effect !== 'allow' || !required.every(action => grant.actions.includes(action))) continue;
    const sessionOnly = !['standing', 'scheduled'].includes(grant.condition) || required.includes('direct');
    if (!sessionOnly || approved?.has(grant.id)) allowed = true;
  }
  return allowed;
}

// Permission to place a call covers the instructor's voice. Receiving a
// learner's voice or images and presenting images each have their own grant.
// Each action is decided against this same target, including explicit denies.
export function conversationScope(identity, grants, target, now) {
  const permits = action => instructionScope(identity, grants, [action], target, now);
  if (!permits('invite') || !permits('call')) return null;
  return { listen: permits('listen'), watch: permits('watch'), present: permits('present'),
    ...(permits('dropIn') && { dropIn: true }) };
}
