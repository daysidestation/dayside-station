import { boundInstructor, instructionScope } from '../../domain/InstructionScope.mjs';

const deny = Object.freeze({ effect: 'deny' });
// No standing authority for person records, controls, media or native writes.
// Grade eligibility discloses no submissions and cannot dispatch a grade.
const operations = new Map([
  ...['identify', 'enrollment', 'schedule', 'progress'].map(action => [action, 'instruct.assigned.read']),
  ['activity', 'instruct.activity.read'], ['grade', 'instruct.assessment.read'],
]);

export class ResolveInstructionAccess {
  constructor({ iam, relationships, householdId, clock, designatedEnabled = false }) {
    Object.assign(this, { iam, relationships, householdId, clock, designatedEnabled });
  }

  async #current(identity) {
    return this.iam && (typeof this.designatedEnabled === 'function' ? this.designatedEnabled() : this.designatedEnabled) === true
      && boundInstructor(identity, this.householdId, this.iam.members?.(this.householdId), this.clock())
      && await this.iam.current(identity) === true;
  }

  async #snapshot(identity, permissions) {
    if (!await this.#current(identity)) return null;
    const ctx = { ...identity, surface: 'browser' };
    const { householdId } = this;
    let policyRevision;
    // AccessService.authorize invokes IAM checkPolicies and re-resolves the account.
    for (const action of new Set(['instruct.enter', ...permissions])) {
      const decision = await this.iam.accessService.authorize(ctx, action, action === 'instruct.enter'
        ? { type: 'app', id: 'instruct', householdId } : { type: 'router', id: 'instruct', householdId });
      if (decision.effect !== 'allow' || !Number.isSafeInteger(decision.policyRevision)
          || (policyRevision !== undefined && decision.policyRevision !== policyRevision)) return null;
      policyRevision = decision.policyRevision;
    }
    const { grants, revision } = await this.relationships.read();
    if (!await this.#current(identity) || (this.iam.revision && this.iam.revision(householdId) !== policyRevision)) return null;
    return { grants, revision, policyRevision };
  }

  async enter(identity, expectedPolicy) {
    const snapshot = await this.#snapshot(identity, ['instruct.assigned.read']);
    if (!snapshot || (expectedPolicy !== undefined && snapshot.policyRevision !== expectedPolicy)) return false;
    const now = this.clock();
    return snapshot.grants.some(row => instructionScope(identity, snapshot.grants, ['identify', 'enrollment'], row, now));
  }

  async mayCheckGrade(identity, participantId, resourceId) {
    const snapshot = await this.#snapshot(identity, ['instruct.assessment.read']);
    const now = this.clock();
    return snapshot?.grants.some(row => row.participantId === participantId && row.resourceId === resourceId
      && instructionScope(identity, snapshot.grants, ['grade'], row, now)) === true;
  }

  async assigned(identity) {
    const observation = await this.#snapshot(identity, ['instruct.assigned.read', 'instruct.activity.read']);
    const initial = observation ?? await this.#snapshot(identity, ['instruct.assigned.read']);
    if (!initial) return null;
    const now = this.clock();
    if (!initial.grants.some(row => instructionScope(identity, initial.grants, ['identify', 'enrollment'], row, now))) return null;
    const checks = [];
    return {
      permits: (required, target) => {
        if ((!observation && required.includes('activity')) || !instructionScope(identity, initial.grants, required, target, now)) return false;
        checks.push({ required, target });
        return true;
      },
      current: async () => {
        const latest = await this.#snapshot(identity, ['instruct.assigned.read', ...(observation ? ['instruct.activity.read'] : [])]);
        const end = this.clock();
        return latest?.policyRevision === initial.policyRevision && latest.revision === initial.revision
          && latest.grants.some(row => instructionScope(identity, latest.grants, ['identify', 'enrollment'], row, end))
          && checks.every(({ required, target }) => instructionScope(identity, latest.grants, required, target, end));
      },
    };
  }

  async resolveInstructionAccess(identity, action, target) {
    const required = Array.isArray(action) ? [...action] : [action];
    if (!required.length || !required.every(name => operations.has(name)) || target?.householdId !== this.householdId) return deny;
    const snapshot = await this.#snapshot(identity, required.map(name => operations.get(name)));
    if (!snapshot || !instructionScope(identity, snapshot.grants, required, target, this.clock())) return deny;
    return { effect: 'allow', policyRevision: snapshot.policyRevision, revision: snapshot.revision };
  }
}
