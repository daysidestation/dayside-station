import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStateGatesModule } from '../../../state-gates/server/composition.mjs';
import { StateGatesGrantPublisher } from './StateGatesGrantPublisher.mjs';

const HOME = 'home';
const T0 = Date.parse('2026-12-07T15:00:00-08:00');
const DAY_START = Date.parse('2026-12-07T05:00:00-08:00');
const DAY_END = Date.parse('2026-12-08T03:00:00-08:00');
const SCHOOL_DAY = { kind: 'interval', id: 'school-day:2026-12-07', startsAt: DAY_START, endsAt: DAY_END };
const SCHOOL = Object.freeze({ service: 'school' });
const APPROVALS = Object.freeze({ service: 'approvals' });
const noLog = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child() { return this; } });

/** The household policy the approvals docs give, cut to what piano.games reads. */
const policy = () => ({
  schema: 'dayside.state-gates-policy/v1', policy_revision: 9,
  publishers: { school: { description: 'School' }, approvals: { description: 'Parent approvals' } },
  subject_sets: {},
  claim_types: {
    'school.day.complete': {
      schema_version: 1, value: { type: 'boolean' }, subject_kinds: ['learner'], period_kinds: ['interval'],
      accepted_publishers: ['school'], visibility: 'subscriber', validity: { must_fit_period: true },
    },
    'approvals.piano-games.granted': {
      schema_version: 1, value: { type: 'boolean' }, subject_kinds: ['learner'], period_kinds: ['interval'],
      accepted_publishers: ['approvals'], visibility: 'subscriber',
    },
  },
  gates: {
    'school.day-complete': {
      schema_version: 1, subject_kinds: ['learner'], period_kinds: ['interval'],
      expression: { claim: { type: 'school.day.complete', publisher: 'school', subject: '$subject', period: '$period' } },
    },
    'piano.games-allowed': {
      schema_version: 1, subject_kinds: ['learner'], period_kinds: ['interval'],
      expression: { any: [
        { reference: { gate: 'school.day-complete' } },
        { claim: { type: 'approvals.piano-games.granted', publisher: 'approvals', subject: '$subject',
          period: { kind: 'interval', id: 'approvals-current', startsAt: 0, endsAt: null } } },
      ] },
    },
  },
  entitlements: { 'piano.games': { gate: 'piano.games-allowed', failure_posture: 'fail_closed' } },
});

const dirs = [];
afterEach(() => {
  vi.useRealTimers();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

async function rig() {
  vi.useFakeTimers({ now: T0 });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'approvals-gates-'));
  dirs.push(directory);
  const configService = {
    getHouseholdPath: () => path.join(directory, 'state-gates/current'),
    reloadHouseholdAppConfig: () => policy(),
    getHouseholdAppConfig: () => policy(),
    getHouseholdUsers: () => ['user_3'],
    getHouseholdDevices: () => ({ devices: {} }),
    getHouseholdTimezone: () => 'America/Los_Angeles',
    getAllHouseholdIds: () => [],
  };
  const gates = await createStateGatesModule({
    householdId: HOME, eventBus: { publish: vi.fn(async () => {}) }, configService,
    clock: { now: () => Date.now() }, logger: noLog(),
    producerPrincipals: { school: SCHOOL, approvals: APPROVALS },
  });
  const publisher = new StateGatesGrantPublisher({
    observe: (assertion) => gates.ingress.observe(HOME, APPROVALS, assertion),
    getGates: () => gates.administrationOperations.getCurrentGates(HOME),
    getEntitlements: () => gates.administrationOperations.getCurrentEntitlements(HOME),
  });
  const decision = async () => {
    const { items } = await gates.administrationOperations.getCurrentEntitlements(HOME, { capabilityId: 'piano.games' });
    return items.find((item) => item.subject?.id === 'user_3' && item.period?.id === SCHOOL_DAY.id);
  };
  await gates.ingress.observe(HOME, SCHOOL, {
    assertionId: 'school:day-complete:user_3:2026-12-07', claimTypeId: 'school.day.complete',
    subject: { kind: 'learner', id: 'user_3' }, period: SCHOOL_DAY, value: false,
    sourceRevision: T0, observedAt: T0, validFrom: T0, validUntil: DAY_END, evidenceRef: 'school-completion:open',
  });
  return { gates, publisher, decision };
}

describe('approval grants through a real State Gates module', () => {
  it('grants piano.games on the school-day instance while the approval lasts, then denies it again', async () => {
    const { gates, publisher, decision } = await rig();
    try {
      await publisher.publish({ claimType: 'approvals.piano-games.granted', subjectId: 'user_3', value: false, nowMs: T0 });
      expect(await decision()).toMatchObject({ decision: 'denied', degraded: false });

      await publisher.publish({
        claimType: 'approvals.piano-games.granted', subjectId: 'user_3', value: true, nowMs: T0,
        validUntil: T0 + 15 * 60_000, actor: { id: 'user_1', roles: ['parent'] }, evidenceRef: 'approval:apr-0123456789abcdef',
      });
      expect(await decision()).toMatchObject({ decision: 'granted', degraded: false });

      // The approval runs out: the boundary re-evaluates without a new assertion.
      await vi.advanceTimersByTimeAsync(15 * 60_000 + 1_000);
      await gates.administrationOperations.evaluateGates(HOME);
      expect((await decision()).decision).toBe('denied');

      // The approvals service also writes the end explicitly.
      await publisher.publish({ claimType: 'approvals.piano-games.granted', subjectId: 'user_3', value: false, nowMs: Date.now() });
      expect(await decision()).toMatchObject({ decision: 'denied', degraded: false });
    } finally {
      gates.dispose();
    }
  });

  it('finds the claim read by the entitlement in the active policy', async () => {
    const { gates, publisher } = await rig();
    try {
      expect(await publisher.refusal({ claimType: 'approvals.piano-games.granted', entitlement: 'piano.games' })).toBeNull();
      expect(await publisher.refusal({ claimType: 'approvals.other', entitlement: 'piano.games' })).toBe('claim_not_read_by_entitlement');
    } finally {
      gates.dispose();
    }
  });
});
