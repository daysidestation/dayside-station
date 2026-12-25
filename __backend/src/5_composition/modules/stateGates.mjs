/** Installed graph supplied explicitly; the neutral capability owns execution. */
import {createOtpCardEnrollment, validOtpId as validId, createStateGatesModule as createStateGatesRuntime} from '../../../../__capabilities/state-gates/server/composition.mjs';
import {INSTALLED_STATE_GATES_POLICY} from './installedStateGatesPolicy.mjs';
export {stateGatesRetryDelay} from '../../../../__capabilities/state-gates/server/composition.mjs';

export function householdOtpLoaders(configService) {
  function read(service, id) {
    // File providers have no status. Infisical retains "ready" with a
    // lastCause after a failed refresh, so check both before trusting absence.
    const status = configService.getSecretsStatus?.();
    if (status != null && (status.state !== 'ready' || status.lastCause != null)) {
      throw new Error('OTP configuration unavailable');
    }
    return configService.getHouseholdAuth(service, id);
  }

  return {
    loadPolicy: (id) => read('otp-policy', id),
    loadAssignments: id => read('otp-assignments', id),
    loadCredentials: async (id) => {
      const otp = read('otp', id);
      if (otp != null && (!Object.hasOwn(otp, 'credentials') || !Array.isArray(otp.credentials))) {
        throw new Error('Invalid OTP configuration');
      }
      const credentials = (otp?.credentials ?? []).map(entry => ({ ...entry, sourceUser: null }));
      // The roster and file location establish ownership. A personal file
      // cannot grant a household role or choose a different principal.
      for (const member of configService.getHouseholdUsers?.(id) ?? []) {
        const user = typeof member === 'string' ? member : member?.username ?? member?.userId ?? member?.id;
        if (!validId(user) || user === '.' || user === '..' || configService.getUserHouseholdId?.(user) !== id) continue;
        const personal = await configService.getUserAuthFresh('otp', user);
        if (personal == null) continue;
        if (!Array.isArray(personal.credentials)) throw new Error('Invalid personal OTP configuration');
        for (const entry of personal.credentials) {
          if (!entry || entry.enabled !== true || Object.hasOwn(entry, 'owner')) continue;
          if (entry.kind === 'card' && !Number.isSafeInteger(entry.enrollmentStep)) continue;
          credentials.push({ ...entry, sourceUser: user, owner: { type: 'user', id: user } });
        }
      }
      return credentials;
    },
    loadSecret: (id) => read('dayside-android', id)?.placeholders?.tablet_totp_secret ?? null,
  };
}

export async function createStateGatesModule({
  configService, eventBus, householdId, clock = { now: () => Date.now() }, logger = console,
  roleIds = [], producerPrincipals = {},
  installedPolicy = INSTALLED_STATE_GATES_POLICY,
  // Journal + projection share current.json and every commit rewrites the
  // whole file, so journal size is the cost of every write (JSON since
  // 2026-09-25: about 5 ms for 500 entries). 5000 entries / 30 days
  // let it reach 2.6 MB and never compact; 500 / 7d keeps a commit cheap while
  // still exceeding what replay (limit <= 500) or delivery recovery consumes.
  // Cursors older than compactedThrough get the 410 the design already handles.
  journalRetention = { maxEntries: 500, maxAgeMs: 7 * 24 * 60 * 60 * 1000 },
  retryPolicy: retryPolicyInput = {},
  approverCode = null, scopedAuth = null,
}) {
  const authorizeIssuer = scopedAuth && createGateIssuerAuthorizer(scopedAuth);
  const runtime = await createStateGatesRuntime({authorizeIssuer,configService,eventBus,householdId,clock,logger,roleIds,producerPrincipals,installedPolicy,journalRetention,retryPolicy:retryPolicyInput,approverCode});
  if (scopedAuth) {
    scopedAuth.accessService.domains['state-gates'] = runtime.exceptions.evaluator(
      input => resolveGates(runtime.container, input, clock.now()));
  }
  return runtime;
}
export default createStateGatesModule;

export function createGateIssuerAuthorizer({ catalog, accessService, sessionStore, tokenOptions }) {
  const action = 'state-gates.exception.issue';
  if (!catalog.action(action)) catalog.registerAction({
    id: action, scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'],
  });
  return ({ ctx, issuer, gateHouseholdId: householdId, gateId, dependentId }, issue) => {
    if (!ctx || ctx.householdId !== householdId) return null;
    const sid = ctx.evidence?.find(item => item.kind === 'session')?.ref;
    return accessService.runAuthorized({
      ctx, action, resource: { householdId, type: 'gate', id: gateId },
      revalidate() {
        const session = sid && sessionStore.resolve({ householdId, accountId: ctx.actor.id, sid });
        return Boolean(session && session.credentialRevision === tokenOptions.credentialRevision(ctx.actor.id));
      },
    }, ({ ctx: { membership } }) => {
      if (membership.personId !== issuer || membership.ageClass !== 'adult'
        || !membership.roles.includes(`guardian.${dependentId}`)) return null;
      return issue();
    });
  };
}

// The operation loader supplies the complete home and host requirements.
// Missing, stale or indeterminate evaluations cannot be waived.
async function resolveGates(container, { ctx, resource }, now) {
  const { dependentId, hostId, requirements } = ctx.gateContext;
  if (resource.householdId !== hostId || !Array.isArray(requirements) || !requirements.length) {
    throw new Error('Missing gate requirements');
  }
  const closedGates = [];
  let validUntil = null;
  for (const { gateHouseholdId, gateId, subjectKind, subjectId, periodId, waivable } of requirements) {
    if (!gateId || !gateHouseholdId || !subjectKind || !subjectId) throw new Error('Incomplete gate');
    const { items } = await container.getCurrentGates(gateHouseholdId, { gateId, subjectKind, subjectId, periodId });
    const gate = items.length === 1 && items[0].evaluation;
    if (!gate || !['satisfied', 'unsatisfied'].includes(gate.state) || gate.validFrom > now
      || (gate.validUntil != null && gate.validUntil <= now)) throw new Error('Gate unavailable');
    if (gate.validUntil != null) validUntil = Math.min(validUntil ?? Infinity, gate.validUntil);
    if (gate.state === 'unsatisfied') {
      if (waivable !== true) return null;
      closedGates.push({ gateHouseholdId, gateId });
    }
  }
  return { dependentId, hostId, closedGates, validUntil };
}

export function createPhoneOtpEnrollment({ configService, householdId, getProfile, deviceProofs, now }) {
  const loaders = householdOtpLoaders(configService);
  const active = record => record && record.active !== false && record.disabled !== true && record.status !== 'inactive'
    && [record.householdId, record.household_id].every(id => id == null || id === householdId);
  return createOtpCardEnrollment({
    deviceProofs, now, householdId,
    adminOf(deviceId) {
      const phone = configService.getHouseholdDevices(householdId)?.devices?.[deviceId];
      return phone?.otp_admin === true && phone.content_control?.provider === 'phone-inbox' ? phone.owner : null;
    },
    users: () => configService.getHouseholdUsers(householdId)
      .filter(user => typeof user === 'string' || active(user))
      .map(user => typeof user === 'string' ? user : user.username ?? user.userId ?? user.id)
      .filter(id => validId(id) && !['.', '..'].includes(id) && active(getProfile(id))
        && (!configService.getUserHouseholdId || configService.getUserHouseholdId(id) === householdId)),
    async readCards() {
      if (!configService.canCommitHouseholdAuth('otp-assignments', householdId)) throw new Error('Assignments unavailable');
      const credentials = await loaders.loadCredentials(householdId);
      return { credentials, document: loaders.loadAssignments(householdId), policy: loaders.loadPolicy(householdId),
        legacy: loaders.loadSecret(householdId) };
    },
    commitAssignments: (expected, value) => configService.commitHouseholdAuth('otp-assignments', expected, value, householdId),
    read() {
      if (!configService.canCommitHouseholdAuth('otp', householdId)) throw new Error('Durable storage unavailable');
      return { policy: loaders.loadPolicy(householdId), legacy: loaders.loadSecret(householdId),
        otp: configService.getHouseholdAuth('otp', householdId) };
    },
    commit: (expected, value) => configService.commitHouseholdAuth('otp', expected, value, householdId),
  });
}
