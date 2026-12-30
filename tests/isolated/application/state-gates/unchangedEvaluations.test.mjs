import { describe, expect, it, vi } from 'vitest';
import { StateGatesEngine } from '../../../../__capabilities/state-gates/server/application/StateGatesEngine.mjs';

const timezone = 'America/Los_Angeles';
const start = Date.parse('2026-08-24T09:00:00-07:00');
const DAY = 86_400_000;
const learner = id => ({ kind: 'learner', id });
const day = id => ({ kind: 'local_day', id });
const claim = (nodeId, extra = {}) => ({ kind: 'claim', claimTypeId: 'school.done', publisherId: 'source', subject: '$subject', period: '$period', nodeId, ...extra });
const gate = expression => ({ schemaVersion: 1, subjectKinds: ['learner'], periodKinds: ['local_day'], expression });
const policy = {
  schemaVersion: 1, policyRevision: 1, digest: 'd'.repeat(64),
  publishers: { source: {} }, subjectSets: { learners: [learner('user_1'), learner('user_2')] },
  claimTypes: {
    'school.done': { schemaVersion: 1, valueSchema: { type: 'boolean' }, subjectKinds: ['learner'], periodKinds: ['local_day'],
      acceptedPublishers: ['source'], visibility: 'subscriber', validity: { maxAgeMs: 2 * DAY } },
  },
  gates: {
    'gate.own': gate(claim('own/1')),
    'gate.everyone': gate({ kind: 'count', over: 'learners', as: 'member', where: claim('everyone/2', { subject: '$member' }), threshold: { atLeast: 2 }, nodeId: 'everyone/1' }),
    'gate.evenings': gate({ kind: 'schedule', days: ['mon', 'wed'], start: '18:00', end: '20:00', nodeId: 'evenings/1' }),
    'gate.named': gate(claim('named/1', { period: null })),
    'gate.through': gate({ kind: 'any', nodeId: 'through/1', children: [
      { kind: 'reference', gateId: 'gate.named', nodeId: 'through/2' }, { kind: 'reference', gateId: 'gate.evenings', nodeId: 'through/3' }] }),
  },
  entitlements: {
    'game.play': { gateId: 'gate.own', failurePosture: 'fail_closed' },
    'game.party': { gateId: 'gate.through', failurePosture: 'fail_open' },
  },
};

function station({ fresh, evaluatedNamedPeriod }) {
  const graph = structuredClone(policy);
  graph.gates['gate.named'].expression.period = evaluatedNamedPeriod;
  let snapshot = null; let now = start; let engine; const events = [];
  const make = () => new StateGatesEngine({
    policySource: { loadCandidate: async () => structuredClone(graph) },
    projectionRepository: {
      load: async () => structuredClone(snapshot),
      commitRevision: async (_id, _revision, next, envelopes) => { snapshot = JSON.parse(JSON.stringify(next)); events.push(...JSON.parse(JSON.stringify(envelopes))); return { committed: true }; },
    },
    transitionRepository: { pending: async () => [], markPublished: async () => {}, replayAfter: vi.fn() },
    eventPublisher: { publish: async () => {} }, administrationAuthorizer: { authorize: async () => true },
    loadSubjects: async () => [learner('user_1'), learner('user_2')], publisherIds: async () => ['source'], roleIds: async () => [],
    now: () => now, timezone: () => timezone,
  });
  engine = make();
  return {
    at: value => { now = value; }, state: () => ({ snapshot, events }),
    run: async work => { if (fresh) engine = make(); return work(engine); },
  };
}

describe('evaluations that cannot have changed are kept', () => {
  it('saves and tells exactly what a full evaluation would', async () => {
    const { PeriodRef } = await import('../../../../__capabilities/state-gates/server/domain/index.mjs');
    const evaluatedNamedPeriod = { ...PeriodRef.localDay('2026-08-24', timezone) };
    const kept = station({ fresh: false, evaluatedNamedPeriod });
    const full = station({ fresh: true, evaluatedNamedPeriod });
    const both = async (at, work) => { for (const one of [kept, full]) { one.at(at); await one.run(work); } expect(kept.state()).toEqual(full.state()); };
    const says = (id, date, value, at) => both(at, engine => engine.observeAssertion('default', {
      assertionId: `done:${id}:${date}`, claimTypeId: 'school.done', publisherId: 'source', subject: learner(id), period: day(date),
      value, sourceRevision: at, observedAt: at, validFrom: at,
    }));
    await both(start, engine => engine.activatePolicyGraph('default'));
    await says('user_1', '2026-08-24', true, start + 1_000);
    await says('user_2', '2026-08-24', true, start + 2_000);
    // The evening window opens and closes, with and without a fact arriving.
    await both(start + 9.5 * 3_600_000, engine => engine.evaluateGates('default'));
    await says('user_1', '2026-08-25', false, start + 12 * 3_600_000);
    await says('user_2', '2026-08-25', true, start + DAY);
    // A late correction of Monday, which two gates of every other day name.
    await says('user_1', '2026-08-24', false, start + DAY + 5_000);
    // Monday's facts go stale.
    await both(start + 3 * DAY, engine => engine.evaluateGates('default'));
    await says('user_1', '2026-08-27', true, start + 3 * DAY + 5_000);
    expect(kept.state().events.length).toBeGreaterThan(10);
  });
});
