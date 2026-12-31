import { describe, expect, it, vi } from 'vitest';
import { StateGatesEngine } from "../../../../__capabilities/state-gates/server/application/StateGatesEngine.mjs";

const start = Date.parse('2026-08-30T12:00:00-07:00');

function candidate({ maxAgeMs = null } = {}) {
  return {
    schemaVersion: 1, policyRevision: 1, digest: 'policy-one', publishers: { source: {} }, subjectSets: {},
    claimTypes: {
      'school.done': {
        schemaVersion: 1, valueSchema: { type: 'boolean' }, subjectKinds: ['learner'],
        periodKinds: ['local_day'], acceptedPublishers: ['source'], visibility: 'subscriber',
        validity: { maxAgeMs },
      },
    },
    gates: {
      'school.required': {
        schemaVersion: 1, subjectKinds: ['learner'], periodKinds: ['local_day'],
        expression: {
          kind: 'claim', claimTypeId: 'school.done', publisherId: 'source',
          subject: '$subject', period: '$period', nodeId: 'claim',
        },
      },
    },
    entitlements: { 'media.access': { gateId: 'school.required', failurePosture: 'fail_closed' } },
  };
}

function fixture({
  letOthersRun, onLoad, policy = candidate(), commitOutcomes = [], authorize = async () => ({ allowed: true }),
  subjects = [{ kind: 'household', id: 'home' }, { kind: 'learner', id: 'user_4' }], logger = null,
} = {}) {
  let now = start;
  let snapshot = null;
  const journal = [];
  const published = [];
  let commits = 0;
  const replayAfter = vi.fn(async (_householdId, afterRevision, limit) => ({
    schema: 'dayside.state-gates-replay/v1', afterRevision, nextRevision: snapshot?.householdRevision ?? 0,
    currentRevision: snapshot?.householdRevision ?? 0, oldestAvailableRevision: 1, hasMore: false,
    events: journal.filter(event => event.householdRevision > afterRevision).slice(0, limit),
  }));
  const engine = new StateGatesEngine({
    letOthersRun,
    policySource: { loadCandidate: async () => structuredClone(policy) },
    projectionRepository: {
      load: async () => {
        onLoad?.();
        return snapshot;
      },
      commitRevision: async (_householdId, expectedRevision, next, events) => {
        const forced = commitOutcomes[commits];
        commits += 1;
        if (forced === false || (snapshot?.householdRevision ?? 0) !== expectedRevision) return { committed: false };
        snapshot = structuredClone(next);
        journal.push(...structuredClone(events));
        return { committed: true };
      },
    },
    transitionRepository: {
      pending: async () => [], markPublished: async () => {}, replayAfter,
      oldestAvailableRevision: async () => 1, compactThrough: async () => {},
    },
    eventPublisher: { publish: async events => published.push(...structuredClone(events)) },
    administrationAuthorizer: { authorize },
    loadSubjects: async () => structuredClone(subjects), logger,
    publisherIds: async () => ['source'], roleIds: async () => ['parent', 'admin'],
    now: () => now, timezone: () => 'America/Los_Angeles',
  });
  const command = (value, sourceRevision = 1) => ({
    assertionId: 'source:done:user_4:2026-08-30', claimTypeId: 'school.done', publisherId: 'source',
    subject: { kind: 'learner', id: 'user_4' },
    period: { kind: 'local_day', id: '2026-08-30' },
    value, sourceRevision, observedAt: start, validFrom: start,
  });
  return {
    engine, command, journal, published, replayAfter,
    snapshot: () => snapshot, commits: () => commits, setNow: value => { now = value; },
  };
}

describe('StateGatesEngine verification matrix', () => {
  it('keeps observations ordered across a slow load and a revision retry', async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    const yieldTurn = vi.fn(async () => new Promise(resolve => setImmediate(resolve)));
    try {
      const f = fixture({ commitOutcomes: [true, false, true, true], letOthersRun: yieldTurn,
        onLoad: () => clock.mockReturnValue(clock() + 150) });
      await f.engine.activatePolicyGraph('home');
      const results = await Promise.all([
        f.engine.observeAssertion('home', f.command(true, 1)),
        f.engine.observeAssertion('home', f.command(false, 2)),
      ]);
      expect(yieldTurn).toHaveBeenCalled();
      expect(results.map(result => result.currentRevision)).toEqual([2, 3]);
      expect(f.commits()).toBe(4);
      expect(f.published).toEqual(f.journal);
    } finally {
      clock.mockRestore();
    }
  });

  it('does not yield on a fast load', async () => {
    const letOthersRun = vi.fn();
    const f = fixture({ letOthersRun });
    await f.engine.activatePolicyGraph('home');
    await f.engine.observeAssertion('home', f.command(true));
    expect(letOthersRun).not.toHaveBeenCalled();
  });

  it('retries compare-and-swap races and commits on the third attempt', async () => {
    const f = fixture({ commitOutcomes: [false, false, true] });
    await expect(f.engine.activatePolicyGraph('home')).resolves.toMatchObject({
      result: 'activated', currentRevision: 1,
    });
    expect(f.commits()).toBe(3);
    expect(f.snapshot().householdRevision).toBe(1);
    expect(f.journal.every(event => event.householdRevision === 1)).toBe(true);
  });

  it('fails after three compare-and-swap races without allocating a revision', async () => {
    const f = fixture({ commitOutcomes: [false, false, false] });
    await expect(f.engine.activatePolicyGraph('home')).rejects.toMatchObject({
      code: 'REVISION_CONFLICT', status: 409,
    });
    expect(f.commits()).toBe(3);
    expect(f.snapshot()).toBeNull();
    expect(f.journal).toEqual([]);
  });

  it('reevaluates corrections, retractions, and expiry with ordered transition batches', async () => {
    const f = fixture({ policy: candidate({ maxAgeMs: 1_000 }) });
    await f.engine.activatePolicyGraph('home');
    await f.engine.observeAssertion('home', f.command(true, 1));
    expect((await f.engine.getCurrentGates('home')).items[0].evaluation.state).toBe('satisfied');

    await f.engine.observeAssertion('home', f.command(false, 2));
    expect((await f.engine.getCurrentEntitlements('home')).items[0]).toMatchObject({
      decision: 'denied', basisState: 'unsatisfied', degraded: false,
    });
    const correction = f.journal.filter(event => event.householdRevision === 3);
    expect(correction.map(event => event.ordinal)).toEqual(correction.map((_event, index) => index));
    expect(correction.map(event => event.kind)).toEqual([
      'StateObservation', 'GateStateChanged', 'StateObservation', 'EntitlementDecisionChanged',
    ]);

    await f.engine.retractAssertion('home', {
      assertionId: f.command(false, 2).assertionId, publisherId: 'source', sourceRevision: 3,
      retractedAt: start + 1,
    });
    expect((await f.engine.getCurrentGates('home')).items[0].evaluation.state).toBe('indeterminate');
    expect((await f.engine.getCurrentEntitlements('home')).items[0]).toMatchObject({
      decision: 'denied', basisState: 'indeterminate', degraded: true,
    });

    const expiry = fixture({ policy: candidate({ maxAgeMs: 1_000 }) });
    await expiry.engine.activatePolicyGraph('home');
    await expiry.engine.observeAssertion('home', expiry.command(true, 1));
    expiry.setNow(start + 1_000);
    await expiry.engine.evaluateGates('home', 'validity_boundary');
    expect((await expiry.engine.getCurrentGates('home')).items[0].evaluation).toMatchObject({
      state: 'indeterminate', reasons: [{ code: 'CLAIM_STALE' }],
    });
    expect(expiry.journal.find(event => event.householdRevision === 3 && event.kind === 'GateStateChanged')?.payload)
      .toMatchObject({ from: 'satisfied', to: 'indeterminate', cause: 'validity_boundary' });
  });

  it('SD07.3: a repeated retraction keeps the first evidence; only a higher revision replaces it', async () => {
    const f = fixture();
    await f.engine.activatePolicyGraph('home');
    await f.engine.observeAssertion('home', { ...f.command(true, 1), evidenceRef: 'sheet-one' });
    const retract = (sourceRevision, evidenceRef) => f.engine.retractAssertion('home', {
      assertionId: f.command(true).assertionId, publisherId: 'source', sourceRevision, evidenceRef, retractedAt: start + sourceRevision,
    });
    expect(await retract(2, 'retraction-one')).toMatchObject({ result: 'retracted', currentRevision: 3 });
    const kept = structuredClone(f.snapshot());

    expect(await retract(2, 'retraction-changed')).toMatchObject({ result: 'idempotent', currentRevision: 3 });
    expect(f.snapshot()).toEqual(kept);
    expect(kept.assertions).toHaveLength(1);
    expect(kept.assertions[0]).toMatchObject({ status: 'retracted', sourceRevision: 2, evidenceRef: 'retraction-one' });

    await expect(retract(1, 'late')).rejects.toMatchObject({ code: 'STALE_SOURCE_REVISION' });
    expect(await retract(3, 'retraction-two')).toMatchObject({ result: 'retracted', currentRevision: 4 });
    expect(f.snapshot().assertions[0]).toMatchObject({
      status: 'retracted', sourceRevision: 3, supersedesSourceRevision: 2, evidenceRef: 'retraction-two',
    });
  });

  it('IF09.3: only a real state change after the first observation is announced as a change', async () => {
    const policy = candidate();
    Object.assign(policy.claimTypes['school.done'], { valueSchema: { type: 'integer', min: 0, unit: 'minute' } });
    const expression = policy.gates['school.required'].expression;
    policy.gates['school.required'].expression = {
      kind: 'comparison', nodeId: 'minutes', op: 'gte', value: 30, unit: 'minute',
      claim: { claimTypeId: expression.claimTypeId, publisherId: 'source', subject: '$subject', period: '$period' },
    };
    policy.gates['school.required'].progress = { basisNodeId: 'minutes' };
    // The day gate first appears already satisfied: the second policy adds it over evidence that is there.
    const gates = policy.gates;
    policy.gates = { 'school.other': { ...gates['school.required'], expression: { ...gates['school.required'].expression, value: 999 } } };
    policy.entitlements = {};
    const f = fixture({ policy });
    const at = revision => f.published.filter(event => event.householdRevision === revision
      && (event.payload.gateId ?? event.payload.current?.gateId) === 'school.required');
    await f.engine.activatePolicyGraph('home');
    await f.engine.observeAssertion('home', f.command(30, 1));
    Object.assign(policy, { gates, policyRevision: 2, digest: 'policy-two' });
    await f.engine.activatePolicyGraph('home');
    expect(at(3).map(event => event.kind)).toEqual(['StateObservation']);
    expect(at(3)[0].payload).toMatchObject({ initial: true, current: { state: 'satisfied' } });

    // More minutes, same state: an observation, and no change.
    await f.engine.observeAssertion('home', f.command(45, 2));
    expect(at(4).map(event => event.kind)).toEqual(['StateObservation']);
    expect(at(4)[0].payload).toMatchObject({ initial: false, current: { state: 'satisfied', progress: { current: 45 } } });

    // Out and back twice: every real change is announced, each with its own transition ID.
    for (const [index, minutes] of [10, 31, 11, 32].entries()) await f.engine.observeAssertion('home', f.command(minutes, 3 + index));
    const changes = f.published.filter(event => event.kind === 'GateStateChanged' && event.payload.gateId === 'school.required');
    expect(changes.map(event => [event.payload.from, event.payload.to])).toEqual([
      ['satisfied', 'unsatisfied'], ['unsatisfied', 'satisfied'],
      ['satisfied', 'unsatisfied'], ['unsatisfied', 'satisfied'],
    ]);
    expect(new Set(changes.map(event => event.transitionId)).size).toBe(4);
  });

  it('IF09.5: live and journalled events, a retirement included, carry no private evidence', async () => {
    const policy = candidate();
    const f = fixture({ policy });
    await f.engine.activatePolicyGraph('home');
    await f.engine.observeAssertion('home', { ...f.command(true, 1), evidenceRef: 'CANARY-EVIDENCE' });
    policy.policyRevision = 2; policy.digest = 'policy-two';
    policy.gates = { 'school.other': policy.gates['school.required'] };
    policy.entitlements = {};
    await f.engine.activatePolicyGraph('home');
    // The canary really is held by the engine, so its absence below means something.
    expect(JSON.stringify(f.snapshot())).toContain('CANARY-EVIDENCE');
    const replay = await f.engine.replayTransitions('home', 0, 500);
    for (const events of [f.published, replay.events]) {
      const gone = events.filter(event => event.kind === 'StateRetired');
      expect(gone.map(event => event.payload.gateId ?? event.payload.capabilityId).sort()).toEqual(['media.access', 'school.required']);
      expect(Object.keys(gone[0].payload).sort()).toEqual(['cause', 'gateId', 'key', 'observationKind', 'period', 'policyRevision', 'subject']);
      expect(JSON.stringify(events)).not.toMatch(/CANARY-EVIDENCE|source:done|assertionId|evidenceRef/);
    }
  });

  it('skips a malformed catalog subject and still commits, logging it once', async () => {
    // 2026-12-08: a device's location settings object became a room with no id
    // and every write in the household failed for 4.5 hours.
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const f = fixture({
      logger,
      subjects: [{ kind: 'household', id: 'home' }, { kind: 'learner', id: 'user_4' }, { kind: 'room', id: { users: ['user_4'] } }],
    });
    await f.engine.activatePolicyGraph('home');
    await f.engine.observeAssertion('home', f.command(true, 1));
    await f.engine.observeAssertion('home', f.command(false, 2));
    expect((await f.engine.getCurrentGates('home')).items[0].evaluation.state).toBe('unsatisfied');
    const skipped = logger.error.mock.calls.filter(([event]) => event === 'state-gates.subject.skipped');
    expect(skipped).toHaveLength(1);
    expect(skipped[0][1]).toMatchObject({ householdId: 'home', code: 'INVALID_SUBJECT_ID' });
  });

  it('rejects forged manual authority before allocating state', async () => {
    const authorize = vi.fn(async (_actor, capability) => ({ allowed: capability !== 'attest' }));
    const f = fixture({ authorize });
    await f.engine.activatePolicyGraph('home');
    await expect(f.engine.observeManualAttestation('home', { id: 'member-a', roles: ['member'] }, f.command(true)))
      .rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    expect(f.snapshot().householdRevision).toBe(1);
    expect(authorize).toHaveBeenCalledWith(
      { id: 'member-a', roles: ['member'] }, 'attest',
      expect.objectContaining({ claimTypeId: 'school.done' }),
    );
  });

  it('rejects authored local-period boundary drift before commit', async () => {
    const f = fixture();
    await f.engine.activatePolicyGraph('home');
    const command = f.command(true);
    command.period = {
      kind: 'local_day', id: '2026-08-30',
      startsAt: Date.parse('2026-08-30T00:00:00Z'), endsAt: Date.parse('2026-08-31T00:00:00Z'),
    };
    await expect(f.engine.observeAssertion('home', command)).rejects.toMatchObject({
      code: 'PERIOD_BOUNDARY_MISMATCH', field: 'period',
    });
    expect(f.snapshot().householdRevision).toBe(1);
  });

  it('caps replay pages at 500 revision batches and preserves the cursor', async () => {
    const f = fixture();
    await f.engine.activatePolicyGraph('home');
    await f.engine.replayTransitions('home', 0, 50_000);
    expect(f.replayAfter).toHaveBeenCalledWith('home', 0, 500);
  });
});
