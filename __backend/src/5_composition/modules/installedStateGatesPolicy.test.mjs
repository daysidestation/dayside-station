import { describe, expect, it } from 'vitest';
import { INSTALLED_STATE_GATES_POLICY } from './installedStateGatesPolicy.mjs';

describe('installed State Gates policy', () => {
  it('gates Skyline Glider on the same fail-closed school-day decision as piano games', () => {
    expect(INSTALLED_STATE_GATES_POLICY.policy_revision).toBeGreaterThan(2);
    expect(INSTALLED_STATE_GATES_POLICY.entitlements['fitness.skyline-glider']).toEqual({
      gate: 'school.day-complete',
      failure_posture: 'fail_closed',
    });
  });

  it('gates Skyline Invaders on the same fail-closed school-day decision', () => {
    expect(INSTALLED_STATE_GATES_POLICY.policy_revision).toBeGreaterThan(3);
    expect(INSTALLED_STATE_GATES_POLICY.entitlements['fitness.skyline-invaders']).toEqual({ gate: 'school.day-complete', failure_posture: 'fail_closed' });
  });

  it('gates Reflex Ball on the same fail-closed school-day decision (revision bumped so it activates)', () => {
    expect(INSTALLED_STATE_GATES_POLICY.policy_revision).toBeGreaterThanOrEqual(14);
    expect(INSTALLED_STATE_GATES_POLICY.entitlements['fitness.reflex-ball']).toEqual({ gate: 'school.day-complete', failure_posture: 'fail_closed' });
  });

  it('declares the school.work.complete claim and its gate', () => {
    const p = INSTALLED_STATE_GATES_POLICY;
    expect(p.claim_types['school.work.complete']).toMatchObject({
      accepted_publishers: ['school'], subject_kinds: ['learner'], period_kinds: ['interval'],
    });
    expect(p.gates['school.work-complete'].expression).toEqual({
      claim: { type: 'school.work.complete', publisher: 'school', subject: '$subject', period: '$period' },
    });
    expect(p.gates['school.work-complete'].reason_labels).toEqual({
      CLAIM_FALSE: 'Schoolwork was not finished for this study day.',
      CLAIM_MISSING: 'School has not reported this study day yet.',
    });
  });

  it('adds the fail-closed reward-episode entitlements', () => {
    const e = INSTALLED_STATE_GATES_POLICY.entitlements;
    expect(INSTALLED_STATE_GATES_POLICY.policy_revision).toBeGreaterThanOrEqual(12);
    expect(e['fitness.reward-episode']).toEqual({ gate: 'school.work-complete', failure_posture: 'fail_closed' });
    expect(e['fitness.reward-episode.any-day']).toEqual({ gate: 'school.day-complete', failure_posture: 'fail_closed' });
  });
});
