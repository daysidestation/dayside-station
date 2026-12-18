import { describe, expect, it } from 'vitest';
import { stateGatesFixture } from '../../../_fixtures/supervision/stateGates.mjs';
import { INSTALLED_STATE_GATES_POLICY } from '../../../../__backend/src/5_composition/modules/installedStateGatesPolicy.mjs';

// The household karaoke policy, shaped exactly like the snippet the owner adds to
// household/state-gates/config.yml: every learner's schoolwork AND a supervisor home.
const PRESENCE_PERIOD = { kind: 'interval', id: 'supervisor-presence', startsAt: 0, endsAt: null };
const DAY = { kind: 'interval', id: 'school-day:1970-01-01', startsAt: 0, endsAt: 86_400_000 };
const LEARNER = { kind: 'learner', id: 'user_5' };

function karaokePolicy() {
  const policy = structuredClone(INSTALLED_STATE_GATES_POLICY);
  policy.subject_sets = { 'school.enrolled-learners': { kind: 'learner', members: ['user_5'] } };
  policy.gates['school.all-learners-complete'] = {
    schema_version: 1, subject_kinds: ['learner'], period_kinds: ['interval'],
    expression: { count: {
      over: 'school.enrolled-learners', as: 'learner',
      where: { claim: { type: 'school.day.complete', publisher: 'school', subject: '$learner', period: '$period' } },
      threshold: { exactly: 1 },
    } },
  };
  policy.gates['piano.karaoke-open'] = {
    schema_version: 1, subject_kinds: ['learner'], period_kinds: ['interval'],
    expression: { all: [
      { reference: 'school.all-learners-complete' },
      {
        claim: { type: 'household.supervisor-home', publisher: 'supervisor-presence', subject: '$household', period: PRESENCE_PERIOD },
        reason: 'SUPERVISOR_NOT_HOME',
      },
    ] },
    reason_labels: { SUPERVISOR_NOT_HOME: 'Karaoke opens when a grown-up is home.' },
  };
  policy.entitlements['piano.karaoke'] = { gate: 'piano.karaoke-open', failure_posture: 'fail_closed' };
  return policy;
}

async function setup() {
  const fixture = await stateGatesFixture(karaokePolicy());
  let revision = 0;
  const observe = (command) => fixture.container.observeAssertion('home', { ...command, sourceRevision: ++revision, observedAt: 100000, validFrom: 100000 });
  const schoolwork = done => observe({ publisherId: 'school', assertionId: 'school:user_5:1970-01-01', claimTypeId: 'school.day.complete', subject: LEARNER, period: DAY, value: done, validUntil: DAY.endsAt });
  const presence = home => observe({ publisherId: 'supervisor-presence', assertionId: 'supervisor-presence:home', claimTypeId: 'household.supervisor-home', subject: { kind: 'household', id: 'home' }, period: PRESENCE_PERIOD, value: home });
  const karaoke = async () => (await fixture.container.getCurrentEntitlements('home', { capabilityId: 'piano.karaoke', periodId: DAY.id })).items[0];
  return { ...fixture, schoolwork, presence, karaoke };
}

describe('installed policy declares the supervisor presence contract', () => {
  it('accepts household.supervisor-home from the supervisor-presence publisher', () => {
    const policy = INSTALLED_STATE_GATES_POLICY;
    expect(policy.policy_revision).toBeGreaterThanOrEqual(13);
    expect(policy.publishers['supervisor-presence']).toBeTruthy();
    expect(policy.claim_types['household.supervisor-home']).toMatchObject({
      value: { type: 'boolean' }, subject_kinds: ['household'], period_kinds: ['interval'],
      accepted_publishers: ['supervisor-presence'],
    });
    // No max_age: the producer republishes only on change, so a decision's
    // validUntil never churns (a churn would close karaoke mid-song).
    expect(policy.claim_types['household.supervisor-home'].validity?.max_age).toBeUndefined();
  });
});

describe('piano.karaoke with a supervisor condition', () => {
  it('grants when schoolwork is done and a supervisor is home', async () => {
    const t = await setup();
    await t.schoolwork(true); await t.presence(true);
    expect(await t.karaoke()).toMatchObject({ decision: 'granted', basisState: 'satisfied', reasons: [] });
  });

  it('denies with SUPERVISOR_NOT_HOME when schoolwork is done and nobody is home', async () => {
    const t = await setup();
    await t.schoolwork(true); await t.presence(false);
    expect(await t.karaoke()).toMatchObject({ decision: 'denied', basisState: 'unsatisfied', reasons: [{ code: 'SUPERVISOR_NOT_HOME' }] });
  });

  it('denies with SUPERVISOR_NOT_HOME when presence was never reported', async () => {
    const t = await setup();
    await t.schoolwork(true);
    expect(await t.karaoke()).toMatchObject({ decision: 'denied', degraded: true, reasons: [{ code: 'SUPERVISOR_NOT_HOME' }] });
  });

  it('keeps the schoolwork reason when both conditions fail', async () => {
    const t = await setup();
    await t.schoolwork(false); await t.presence(false);
    const codes = (await t.karaoke()).reasons.map(reason => reason.code);
    expect(codes).toContain('THRESHOLD_NOT_MET');
  });

  it('a presence change emits the karaoke decision change the piano listens for', async () => {
    const t = await setup();
    await t.schoolwork(true); await t.presence(true);
    t.journal.length = 0;
    await t.presence(false);
    const change = t.journal.find(event => event.kind === 'EntitlementDecisionChanged' && event.payload.capabilityId === 'piano.karaoke');
    expect(change?.payload.to.decision).toBe('denied');
  });

  it('re-observing the same presence does not touch the karaoke decision (no mid-song close)', async () => {
    const t = await setup();
    await t.schoolwork(true); await t.presence(true);
    t.journal.length = 0;
    await t.presence(true);
    const touched = t.journal.filter(event => (event.payload?.capabilityId ?? event.payload?.current?.capabilityId) === 'piano.karaoke');
    expect(touched).toEqual([]);
  });
});

describe('switching the supervisor condition off', () => {
  it('reopens karaoke: the producer publishes "home" when no supervisors are listed', async () => {
    const t = await setup();
    await t.schoolwork(true); await t.presence(false);
    expect((await t.karaoke()).decision).toBe('denied');
    await t.presence(true); // list emptied -> condition off -> not required
    expect(await t.karaoke()).toMatchObject({ decision: 'granted', reasons: [] });
  });
});

describe('expression reason codes', () => {
  it('refuses a reason that is not an upper-case code', async () => {
    const policy = karaokePolicy();
    policy.gates['piano.karaoke-open'].expression.all[1].reason = 'nobody home';
    await expect(stateGatesFixture(policy)).rejects.toMatchObject({ code: 'INVALID_REASON_CODE' });
  });
});
