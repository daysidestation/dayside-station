/**
 * State Gates policy installed with the application.
 *
 * These definitions are the public contracts for integrations that ship in
 * code. A household-authored state-gates/config.yml still takes precedence;
 * this graph makes the installed School/Piano/Fitness wiring usable before a
 * household needs any custom policy.
 */
export const INSTALLED_STATE_GATES_POLICY = Object.freeze({
  schema: 'dayside.state-gates-policy/v1',
  // Bump this on ANY content change to this policy object (a claim type, a
  // gate expression, a reason label, an entitlement — anything that changes
  // the candidate's digest). `activatePolicyGraph` refuses to activate a
  // candidate whose digest differs from what's already active unless
  // policy_revision strictly increases (POLICY_REVISION_CONFLICT) — nothing
  // else in this file enforces that, and a missed bump fails SILENTLY: the
  // engine just keeps serving the old graph forever, so new claim
  // types/gates/entitlements never exist at runtime. See
  // tests/isolated/composition/installedStateGatesPolicy.test.mjs for the
  // regression test covering this exact failure mode.
  policy_revision: 16,
  publishers: {
    'household-presence': {description:'Trusted household approval-mode evidence'},
    supervision: { description: 'Durable parent intervention authority' },
    school: { description: 'School learner-day completion authority' },
    fitness: { description: 'Fitness weekly movement authority' },
    'kiosk-friction-tracker': { description: 'Per-device unsupervised-input friction score' },
    'parent-code': { description: 'The household parent code was entered on a kiosk' },
    'parent-phone': { description: 'A parent approved a kiosk with the biometric key on their own enrolled phone' },
    'supervisor-presence': { description: 'Whether any configured supervisor is home (location capability)' },
  },
  subject_sets: {},
  claim_types: {
    'supervision.approval-required': {"schema_version": 1, "value": {"type": "boolean"}, "subject_kinds": ["household"], "period_kinds": ["interval"], "accepted_publishers": ["household-presence"], "visibility": "subscriber", "validity": {"max_age": "PT1M"}},
    'supervision.grant-valid': {"schema_version": 1, "value": {"type": "boolean"}, "subject_kinds": ["device"], "period_kinds": ["occurrence"], "accepted_publishers": ["supervision"], "visibility": "subscriber", "validity": {"must_fit_period": true}},
    'supervision.stop-active': {
      schema_version: 1, value: { type: 'boolean' }, subject_kinds: ['device'],
      period_kinds: ['interval'], accepted_publishers: ['supervision'], visibility: 'subscriber',
    },
    'school.day.complete': {
      schema_version: 1,
      value: { type: 'boolean' },
      subject_kinds: ['learner'],
      period_kinds: ['interval'],
      accepted_publishers: ['school'],
      visibility: 'subscriber',
      validity: { must_fit_period: true },
    },
    // Same shape as school.day.complete, but true only when the day's work was
    // actually done (a no-work day is false here, true there).
    'school.work.complete': {
      schema_version: 1,
      value: { type: 'boolean' },
      subject_kinds: ['learner'],
      period_kinds: ['interval'],
      accepted_publishers: ['school'],
      visibility: 'subscriber',
      validity: { must_fit_period: true },
    },
    'fitness.weekly.rings': {
      schema_version: 1,
      value: { type: 'number', min: 0, unit: 'rings' },
      subject_kinds: ['learner'],
      period_kinds: ['interval'],
      accepted_publishers: ['fitness'],
      visibility: 'subscriber',
      validity: { must_fit_period: true },
    },
    // Parent-locked kiosk areas, unlocked for whoever is selected on one kiosk
    // (period `parent-unlock:<deviceId>`, open-ended; validUntil ends it) by the
    // household parent code or a parent's phone. `games`: a parent profile's
    // Games (a child's stay on schoolwork). `curfew`: the evening curfew, for anyone.
    'parent-unlock.games': {
      schema_version: 1,
      value: { type: 'boolean' },
      subject_kinds: ['learner'],
      period_kinds: ['interval'],
      accepted_publishers: ['parent-code', 'parent-phone'],
      visibility: 'subscriber',
    },
    // Karaoke without the everyone-finished-schoolwork gate: a parent's own
    // profile, by code or phone (the escape hatch for a holiday or a stuck count).
    'parent-unlock.karaoke': {
      schema_version: 1,
      value: { type: 'boolean' },
      subject_kinds: ['learner'],
      period_kinds: ['interval'],
      accepted_publishers: ['parent-code', 'parent-phone'],
      visibility: 'subscriber',
    },
    // Starting a recording of the room, whoever is selected. Asked for by itself:
    // a yes to this opens nothing else.
    'parent-unlock.recorder': {
      schema_version: 1,
      value: { type: 'boolean' },
      subject_kinds: ['learner'],
      period_kinds: ['interval'],
      accepted_publishers: ['parent-code', 'parent-phone'],
      visibility: 'subscriber',
    },
    'parent-unlock.curfew': {
      schema_version: 1,
      value: { type: 'boolean' },
      subject_kinds: ['learner'],
      period_kinds: ['interval'],
      accepted_publishers: ['parent-code', 'parent-phone'],
      visibility: 'subscriber',
    },
    // True while at least one configured supervisor is home; unknown presence is
    // published as false. One open-ended assertion for the household, republished
    // only when the value changes, so it carries no max_age: a keepalive would
    // move every dependent decision's validUntil and close an open activity.
    // A household gate reads it with subject `$household` and the period
    // {kind: interval, id: supervisor-presence, startsAt: 0, endsAt: null}.
    'household.supervisor-home': {
      schema_version: 1,
      value: { type: 'boolean' },
      subject_kinds: ['household'],
      period_kinds: ['interval'],
      accepted_publishers: ['supervisor-presence'],
      visibility: 'subscriber',
    },
    'kiosk.friction-score': {
      schema_version: 1,
      value: { type: 'number', min: 0 },
      subject_kinds: ['device'],
      period_kinds: ['interval'],
      accepted_publishers: ['kiosk-friction-tracker'],
      visibility: 'administrative',
    },
  },
  gates: {
    'supervision.normal-activity-allowed': {"schema_version": 1, "subject_kinds": ["device"], "period_kinds": ["interval"], "expression": {"all": [{"comparison": {"claim": {"type": "supervision.stop-active", "publisher": "supervision", "subject": "$subject", "period": {"kind": "interval", "id": "supervision-current", "startsAt": 0, "endsAt": null}}, "op": "eq", "value": false}}, {"comparison": {"claim": {"type": "supervision.approval-required", "publisher": "household-presence", "subject": "$household", "period": {"kind": "interval", "id": "supervision-current", "startsAt": 0, "endsAt": null}}, "op": "eq", "value": false}}]}},
    'supervision.activity-allowed': {"schema_version": 1, "subject_kinds": ["device"], "period_kinds": ["occurrence"], "expression": {"all": [{"comparison": {"claim": {"type": "supervision.stop-active", "publisher": "supervision", "subject": "$subject", "period": {"kind": "interval", "id": "supervision-current", "startsAt": 0, "endsAt": null}}, "op": "eq", "value": false}}, {"any": [{"comparison": {"claim": {"type": "supervision.approval-required", "publisher": "household-presence", "subject": "$household", "period": {"kind": "interval", "id": "supervision-current", "startsAt": 0, "endsAt": null}}, "op": "eq", "value": true}}, {"comparison": {"claim": {"type": "supervision.approval-required", "publisher": "household-presence", "subject": "$household", "period": {"kind": "interval", "id": "supervision-current", "startsAt": 0, "endsAt": null}}, "op": "eq", "value": false}}]}, {"any": [{"comparison": {"claim": {"type": "supervision.approval-required", "publisher": "household-presence", "subject": "$household", "period": {"kind": "interval", "id": "supervision-current", "startsAt": 0, "endsAt": null}}, "op": "eq", "value": false}}, {"comparison": {"claim": {"type": "supervision.grant-valid", "publisher": "supervision", "subject": "$subject", "period": "$period"}, "op": "eq", "value": true}}]}]}},
    'supervision.stop-inactive': {
      schema_version: 1, subject_kinds: ['device'], period_kinds: ['interval'],
      expression: { comparison: { claim: { type: 'supervision.stop-active', publisher: 'supervision' }, op: 'eq', value: false } },
      reason_labels: { CLAIM_MISSING: 'Parent access state is unavailable.', THRESHOLD_NOT_MET: 'Stopped by a parent.' },
    },
    'fitness.games-outside-sunday': {
      schema_version: 1,
      subject_kinds: ['household'],
      period_kinds: ['local_day'],
      // A direct allowed schedule retains OUTSIDE_SCHEDULE on Sunday denial.
      // Negating a Sunday schedule would lose that reason in the evaluator.
      expression: { schedule: { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'], start: '00:00', end: '24:00' } },
      reason_labels: { OUTSIDE_SCHEDULE: 'Admin unlock required for Fitness games on Sundays.' },
    },
    'school.day-complete': {
      schema_version: 1,
      subject_kinds: ['learner'],
      period_kinds: ['interval'],
      expression: {
        claim: {
          type: 'school.day.complete', publisher: 'school',
          subject: '$subject', period: '$period',
        },
      },
      reason_labels: {
        CLAIM_FALSE: 'School work remains for this study day.',
        CLAIM_MISSING: 'School has not reported this study day yet.',
      },
    },
    'school.work-complete': {
      schema_version: 1,
      subject_kinds: ['learner'],
      period_kinds: ['interval'],
      expression: {
        claim: {
          type: 'school.work.complete', publisher: 'school',
          subject: '$subject', period: '$period',
        },
      },
      reason_labels: {
        CLAIM_FALSE: 'Schoolwork was not finished for this study day.',
        CLAIM_MISSING: 'School has not reported this study day yet.',
      },
    },
    'fitness.weekly-rings': {
      schema_version: 1,
      subject_kinds: ['learner'],
      period_kinds: ['interval'],
      expression: {
        comparison: {
          claim: {
            type: 'fitness.weekly.rings', publisher: 'fitness',
            subject: '$subject', period: '$period',
          },
          op: 'gte',
          value: { amount: 1, unit: 'rings' },
        },
      },
      progress: { basis_node_id: 'fitness.weekly-rings/expression' },
      reason_labels: {
        CLAIM_MISSING: 'Fitness has not reported this week yet.',
        THRESHOLD_NOT_MET: 'No fitness rings have been recorded this week.',
      },
    },
    // A parent area is open when either method unlocked it for this user on this kiosk.
    'parent.games-unlocked': {
      schema_version: 1,
      subject_kinds: ['learner'],
      period_kinds: ['interval'],
      expression: {
        any: [
          { claim: { type: 'parent-unlock.games', publisher: 'parent-code', subject: '$subject', period: '$period' } },
          { claim: { type: 'parent-unlock.games', publisher: 'parent-phone', subject: '$subject', period: '$period' } },
        ],
      },
      reason_labels: {
        CLAIM_FALSE: 'Games are locked. Enter the parent code or approve on a phone.',
        CLAIM_MISSING: 'Games are locked. Enter the parent code or approve on a phone.',
        CLAIM_STALE: 'The unlock ran out. Enter the parent code again.',
      },
    },
    'parent.karaoke-unlocked': {
      schema_version: 1,
      subject_kinds: ['learner'],
      period_kinds: ['interval'],
      expression: {
        any: [
          { claim: { type: 'parent-unlock.karaoke', publisher: 'parent-code', subject: '$subject', period: '$period' } },
          { claim: { type: 'parent-unlock.karaoke', publisher: 'parent-phone', subject: '$subject', period: '$period' } },
        ],
      },
      reason_labels: {
        CLAIM_FALSE: 'Karaoke is closed. A parent can open it with the parent code.',
        CLAIM_MISSING: 'Karaoke is closed. A parent can open it with the parent code.',
        CLAIM_STALE: 'The karaoke unlock ran out. Enter the parent code again.',
      },
    },
    'parent.recorder-unlocked': {
      schema_version: 1,
      subject_kinds: ['learner'],
      period_kinds: ['interval'],
      expression: {
        any: [
          { claim: { type: 'parent-unlock.recorder', publisher: 'parent-code', subject: '$subject', period: '$period' } },
          { claim: { type: 'parent-unlock.recorder', publisher: 'parent-phone', subject: '$subject', period: '$period' } },
        ],
      },
      reason_labels: {
        CLAIM_FALSE: 'Only a parent can start a recording.',
        CLAIM_MISSING: 'Only a parent can start a recording.',
        CLAIM_STALE: 'The recording permission ran out. Ask a parent again.',
      },
    },
    'parent.curfew-lifted': {
      schema_version: 1,
      subject_kinds: ['learner'],
      period_kinds: ['interval'],
      expression: {
        any: [
          { claim: { type: 'parent-unlock.curfew', publisher: 'parent-code', subject: '$subject', period: '$period' } },
          { claim: { type: 'parent-unlock.curfew', publisher: 'parent-phone', subject: '$subject', period: '$period' } },
        ],
      },
      reason_labels: {
        CLAIM_FALSE: 'Curfew. A parent can unlock it.',
        CLAIM_MISSING: 'Curfew. A parent can unlock it.',
        CLAIM_STALE: 'The curfew unlock ran out.',
      },
    },
    'kiosk.friction-ok': {
      schema_version: 1,
      subject_kinds: ['device'],
      period_kinds: ['interval'],
      // A bare `comparison` (not `not(comparison(gte)))`) on purpose: the
      // GateEvaluator's `not` node only inverts `state` and passes the
      // child's `reasons` through unchanged. `comparison` only ever emits a
      // reason when ITS OWN raw comparison is unsatisfied, so under
      // not(comparison(gte 6)) the denial case (friction >= 6) has the raw
      // comparison SATISFIED (reasons: []) and `not` forwards that empty
      // array — no reason code, ever, regardless of which key reason_labels
      // uses below. Expressing the gate directly as `friction < threshold`
      // (matching the bare-comparison shape fitness.weekly-rings already
      // uses) makes THRESHOLD_NOT_MET fire on the actual denial.
      expression: {
        comparison: {
          claim: {
            type: 'kiosk.friction-score', publisher: 'kiosk-friction-tracker',
            subject: '$subject', period: '$period',
          },
          op: 'lt',
          // 6 friction pings within the tracker's 5-minute window. Tuned
          // against a real burst (2026-12-17); keep in step with the
          // tracker's `denialThreshold` and `windowMs` in app.mjs.
          value: 6,
        },
      },
      reason_labels: {
        CLAIM_MISSING: 'No friction has been reported for this device yet.',
        THRESHOLD_NOT_MET: 'This device is in a cooldown.',
      },
    },
  },
  entitlements: {
    'supervision.activity-normal': {gate:'supervision.normal-activity-allowed',failure_posture:'fail_closed'},
    'supervision.activity': {gate:'supervision.activity-allowed',failure_posture:'fail_closed'},
    'supervision.interactive': { gate: 'supervision.stop-inactive', failure_posture: 'fail_closed' },
    'fitness.games-unsupervised': { gate: 'fitness.games-outside-sunday', failure_posture: 'fail_closed' },
    'piano.games': { gate: 'school.day-complete', failure_posture: 'fail_closed' },
    'fitness.skyline-glider': { gate: 'school.day-complete', failure_posture: 'fail_closed' },
    'fitness.skyline-invaders': { gate: 'school.day-complete', failure_posture: 'fail_closed' },
    'fitness.reflex-ball': { gate: 'school.day-complete', failure_posture: 'fail_closed' },
    'fitness.reward-episode': { gate: 'school.work-complete', failure_posture: 'fail_closed' },
    'fitness.reward-episode.any-day': { gate: 'school.day-complete', failure_posture: 'fail_closed' },
    'kiosk.access': { gate: 'kiosk.friction-ok', failure_posture: 'fail_open' },
    // Parent-locked areas of the shared piano kiosk. A parent profile's Games,
    // and the evening curfew lifted for whoever is selected. Neither touches a
    // child's schoolwork gate (piano.games, school.day-complete).
    'piano.parent-games': { gate: 'parent.games-unlocked', failure_posture: 'fail_closed' },
    'piano.curfew-lift': { gate: 'parent.curfew-lifted', failure_posture: 'fail_closed' },
    'piano.parent-karaoke': { gate: 'parent.karaoke-unlocked', failure_posture: 'fail_closed' },
    'piano.parent-recorder': { gate: 'parent.recorder-unlocked', failure_posture: 'fail_closed' },
  },
});

export default INSTALLED_STATE_GATES_POLICY;
