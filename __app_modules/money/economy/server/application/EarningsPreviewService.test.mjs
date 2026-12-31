// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { EarningsPreviewService } from "./EarningsPreviewService.mjs";
import { validateRuleset } from "../domain/earnings/index.mjs";

const silent = { info() {}, warn() {}, error() {}, debug() {} };
const TZ = 'America/Los_Angeles';

const RULES = validateRuleset({
  revision: 2,
  rules: [
    { id: 'korean', kind: 'section-day', match: { subject: 'language' }, reward: 2 },
    { id: 'green-week', kind: 'week-met', reward: { silver: 5, gems: 1 } },
    { id: 'contest', kind: 'ring-contest', reward: { silver: 5, gems: 1 } },
  ],
});

function build({ now = '2026-09-26T17:00:00.000Z', school = null, rings = null, learners = null } = {}) {
  const calls = { school: [], rings: [] };
  const service = new EarningsPreviewService({
    rules: { get: async () => RULES },
    schoolEvidence: school ?? {
      async schoolWeek({ learnerId, week }) {
        calls.school.push({ learnerId, week });
        return {
          sectionDays: [{ day: '2026-09-21', subject: 'language', state: 'served', reason: null, timeliness: 'on-time' }],
          days: [0, 1, 2, 3, 4].map((i) => ({ day: new Date(Date.parse(`${week.from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10), state: 'met', reason: null, timeliness: 'on-time' })), week: { weekId: week.from, state: 'met', reason: null, open: false }, units: [],
        };
      },
    },
    ringEvidence: rings ?? {
      async standings(args) { calls.rings.push(args); return [{ learnerId: 'learner-a', rings: 12 }, { learnerId: 'learner-b', rings: 4 }]; },
    },
    learners: async () => learners ?? [{ id: 'learner-a', name: 'Learner A' }, { id: 'learner-b', name: 'Learner B' }],
    clock: () => new Date(now),
    timezone: TZ,
    logger: silent,
  });
  return { service, calls };
}

describe('EarningsPreviewService.preview', () => {
  it('prices one learner\'s week: Monday–Sunday school week, Monday 04:00 → Saturday 12:00 ring week', async () => {
    const { service, calls } = build();
    const out = await service.preview({ learnerId: 'learner-a', week: '2026-09-24' });
    expect(calls.school[0]).toEqual({ learnerId: 'learner-a', week: { from: '2026-09-21', to: '2026-09-27' } });
    // Monday 04:00 PDT = 11:00Z; Saturday 12:00 PDT = 19:00Z.
    expect(calls.rings[0]).toEqual({ learnerIds: ['learner-a', 'learner-b'], fromMs: Date.parse('2026-09-21T11:00:00.000Z'), toMs: Date.parse('2026-09-26T19:00:00.000Z') });
    expect(out.windows).toEqual({ school: { from: '2026-09-21', to: '2026-09-27' }, rings: { from: '2026-09-21T11:00:00.000Z', to: '2026-09-26T19:00:00.000Z' } });
    expect(out.totals).toEqual({ silver: 7, gems: 1, pearls: 0 });
    expect(out.rulesRevision).toBe(2);
    expect(out.learnerName).toBe('Learner A');
    expect(out.evidence).toEqual({ school: 'ok', rings: 'ok' });
  });

  it('currentStudyDay is the study day week: null resolves to (4 am boundary)', () => {
    // 2026-09-28 03:30 PDT is still Sunday's study day under the 4 am boundary.
    expect(build({ now: '2026-09-28T10:30:00.000Z' }).service.currentStudyDay()).toBe('2026-09-27');
    expect(build({ now: '2026-09-28T11:30:00.000Z' }).service.currentStudyDay()).toBe('2026-09-28');
  });

  it('defaults to the current study day\'s week', async () => {
    const { service, calls } = build({ now: '2026-09-26T17:00:00.000Z' });
    await service.preview({ learnerId: 'learner-a' });
    expect(calls.school[0].week).toEqual({ from: '2026-09-21', to: '2026-09-27' });
  });

  it('the contest is pending before Saturday noon and settled after', async () => {
    const before = await build({ now: '2026-09-26T18:59:00.000Z' }).service.preview({ learnerId: 'learner-a' });
    expect(before.lines.find((l) => l.ruleId === 'contest').status).toBe('pending');
    expect(before.contestClosed).toBe(false);
    const after = await build({ now: '2026-09-26T19:00:00.000Z' }).service.preview({ learnerId: 'learner-a' });
    expect(after.lines.find((l) => l.ruleId === 'contest').status).toBe('earned');
    expect(after.contestClosed).toBe(true);
  });

  it('a past week is closed: its contest is settled, its week verdict is whatever School says', async () => {
    const out = await build().service.preview({ learnerId: 'learner-a', week: '2026-09-15' });
    expect(out.windows.school).toEqual({ from: '2026-09-14', to: '2026-09-20' });
    expect(out.contestClosed).toBe(true);
  });

  it('a failing evidence source makes its lines indeterminate and says so — never a silent zero', async () => {
    const { service } = build({
      school: { async schoolWeek() { throw new Error('verdict cache unreadable'); } },
      rings: { async standings() { throw new Error('fitness down'); } },
    });
    const out = await service.preview({ learnerId: 'learner-a' });
    expect(out.evidence).toEqual({ school: 'unavailable', rings: 'unavailable' });
    expect(out.lines.map((l) => [l.ruleId, l.status])).toEqual([['korean', 'indeterminate'], ['green-week', 'indeterminate'], ['contest', 'indeterminate']]);
  });

  it('passes today to the evaluator: on Friday morning, Friday\'s unfinished work is pending, not lost', async () => {
    const { service } = build({
      now: '2026-09-25T15:00:00.000Z', // Friday 08:00 PDT
      school: { async schoolWeek({ week }) {
        const monThu = ['2026-09-21', '2026-09-22', '2026-09-23', '2026-09-24'];
        return {
          sectionDays: [], units: [],
          days: [...monThu.map((day) => ({ day, state: 'met', reason: null })), { day: '2026-09-25', state: 'none', reason: null }],
          week: { weekId: week.from, state: 'exempt', reason: 'no_weekly_work', open: true },
        };
      } },
    });
    const out = await service.preview({ learnerId: 'learner-a' });
    expect(out.lines.find((l) => l.ruleId === 'green-week').status).toBe('pending');
    expect(out.today).toBe('2026-09-25');
  });

  it('a week outside the school term reads "outside the term", not "not on the plan"', async () => {
    const { service } = build({ school: { async schoolWeek() { return { sectionDays: [], days: [], week: null, units: [], coverage: 'outside-term' }; } } });
    const out = await service.preview({ learnerId: 'learner-a', week: '2026-06-10' });
    expect(out.evidence.school).toBe('outside-term');
    expect(out.lines.find((l) => l.ruleId === 'korean')).toMatchObject({ status: 'indeterminate', note: 'Outside the school term' });
  });

  it('refuses an unknown learner and a malformed week', async () => {
    const { service } = build();
    await expect(service.preview({ learnerId: 'nobody' })).rejects.toThrow(/nobody/);
    await expect(service.preview({ learnerId: 'learner-a', week: '26/09' })).rejects.toThrow(/week/);
  });
});

describe('EarningsPreviewService.roster', () => {
  it('prices the learners in parallel, not one after another', async () => {
    let inFlight = 0;
    let peak = 0;
    const { service } = build({ school: { async schoolWeek({ week }) {
      inFlight += 1; peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight -= 1;
      return { sectionDays: [], days: [], week: { weekId: week.from, state: 'exempt', open: false }, units: [] };
    } } });
    await service.roster({ week: '2026-09-24' });
    expect(peak).toBe(2);
  });

  it('prices every learner for the week, reading the rings standings once', async () => {
    const { service, calls } = build();
    const out = await service.roster({ week: '2026-09-24' });
    expect(out.learners.map((l) => [l.learnerId, l.totals.silver])).toEqual([['learner-a', 7], ['learner-b', 7]]);
    expect(calls.rings).toHaveLength(1);
    expect(out.windows.school).toEqual({ from: '2026-09-21', to: '2026-09-27' });
  });
});

describe('EarningsPreviewService.ifDone / quote', () => {
  const RULES_DAY = validateRuleset({
    revision: 3,
    rules: [
      { id: 'korean', kind: 'section-day', match: { subject: 'language' }, reward: 2 },
      { id: 'green-day', kind: 'day-met', reward: 5 },
    ],
  });
  function buildDay({ sectionState = 'obligated', today = '2026-10-20' } = {}) {
    const service = new EarningsPreviewService({
      rules: { get: async () => RULES_DAY },
      schoolEvidence: { async schoolWeek() {
        return {
          sectionDays: [{ day: today, subject: 'language', state: sectionState, reason: null, timeliness: 'on-time' }],
          days: [{ day: today, state: 'none', reason: null, timeliness: 'on-time' }], week: null, units: [], coverage: 'ok',
        };
      } },
      ringEvidence: { async standings() { return []; } },
      learners: async () => [{ id: 'learner-a', name: 'Learner A' }],
      clock: () => new Date('2026-10-20T17:00:00.000Z'), // Tuesday 10:00 PDT
      timezone: TZ, logger: silent,
    });
    return service;
  }

  it('prices the subject alone, and the day bonus separately', async () => {
    const out = await buildDay().ifDone({ learnerId: 'learner-a', subject: 'language', finishesDay: true });
    expect(out.silver).toBe(2);
    expect(out.gems).toBe(0);
    expect(out.dayBonus).toEqual({ silver: 5, gems: 0, pearls: 0 });
    expect(out.lines.map((l) => [l.ruleId, l.silver])).toEqual([['korean', 2], ['green-day', 5]]);
  });

  it('is worth nothing when the subject is already served today', async () => {
    const out = await buildDay({ sectionState: 'served' }).ifDone({ learnerId: 'learner-a', subject: 'language' });
    expect(out.silver).toBe(0);
    expect(out.dayBonus).toEqual({ silver: 0, gems: 0, pearls: 0 });
  });

  it('returns null when School evidence is unavailable', async () => {
    const { service } = build({ school: { async schoolWeek() { throw new Error('down'); } } });
    expect(await service.ifDone({ learnerId: 'learner-a', subject: 'language' })).toBeNull();
  });

  it('counts the pearl a sheet would finish', async () => {
    const service = new EarningsPreviewService({
      rules: { get: async () => validateRuleset({ rules: [{ id: 'korean-week', kind: 'section-week', match: { subject: 'language' }, reward: { pearls: 1 }, effective: { from: '2026-10-19' }, award: { category: 'language' } }], awardsFrom: '2026-10-19' }) },
      schoolEvidence: { async schoolWeek() {
        return { sectionDays: [{ day: '2026-10-24', subject: 'language', state: 'obligated', makeupOpen: true }, { day: '2026-10-25', subject: 'language', state: 'excused' }], days: [], week: null, units: [], coverage: 'ok' };
      } },
      ringEvidence: { async standings() { return []; } },
      learners: async () => [{ id: 'learner-a' }],
      clock: () => new Date('2026-10-24T17:00:00.000Z'), // Saturday
      timezone: TZ, logger: silent,
    });
    const out = await service.ifDone({ learnerId: 'learner-a', subject: 'language' });
    expect(out).toMatchObject({ silver: 0, gems: 0, pearls: 1, dayBonus: { pearls: 0 } });
    expect(out.lines).toEqual([{ ruleId: 'korean-week', label: 'korean-week', silver: 0, gems: 0, pearls: 1 }]);
  });

  it('quote is the current week for one learner', async () => {
    const out = await buildDay({ sectionState: 'served' }).quote({ learnerId: 'learner-a' });
    expect(out.totals).toEqual({ silver: 2, gems: 0, pearls: 0 });
    expect(out.lines.find((l) => l.ruleId === 'korean').amount).toEqual({ silver: 2, gems: 0, pearls: 0 });
  });

  it('quote prices the week a study day names (a late grade prices its own week)', async () => {
    const asked = [];
    const service = new EarningsPreviewService({
      rules: { get: async () => RULES_DAY },
      schoolEvidence: { async schoolWeek({ week }) { asked.push(week); return { sectionDays: [], days: [], week: null, units: [], coverage: 'ok' }; } },
      ringEvidence: { async standings() { return []; } },
      learners: async () => [{ id: 'learner-a', name: 'Learner A' }],
      clock: () => new Date('2026-10-20T17:00:00.000Z'), // Tuesday
      timezone: TZ, logger: silent,
    });
    await service.quote({ learnerId: 'learner-a', week: '2026-10-15' });
    await service.quote({ learnerId: 'learner-a' });
    expect(asked).toEqual([{ from: '2026-10-12', to: '2026-10-18' }, { from: '2026-10-19', to: '2026-10-25' }]);
  });

  it('ifDone lines count earned amounts only', async () => {
    const out = await buildDay().ifDone({ learnerId: 'learner-a', subject: 'language', finishesDay: true });
    expect(out.lines.every((l) => l.silver > 0)).toBe(true);
  });
});

describe('EarningsPreviewService.preview fresh', () => {
  it('reuses the minute-old achievement read unless fresh', async () => {
    let reads = 0;
    const service = new EarningsPreviewService({
      rules: { get: async () => validateRuleset({ revision: 1, rules: [{ id: 'ad', kind: 'activity-days', match: { activity: 'piano-practice' }, reward: 1 }] }) },
      schoolEvidence: { async schoolWeek() { return { sectionDays: [], days: [], week: { weekId: '2026-09-21', state: 'open', open: true }, units: [] }; } },
      ringEvidence: { async standings({ learnerIds }) { return learnerIds.map((learnerId) => ({ learnerId, rings: 0 })); } },
      achievementEvidence: { async week() { reads += 1; return {}; } },
      learners: async () => [{ id: 'learner-a', name: 'Learner A' }],
      clock: () => new Date('2026-09-26T17:00:00.000Z'),
      timezone: TZ,
      logger: silent,
    });
    await service.preview({ learnerId: 'learner-a' });
    await service.preview({ learnerId: 'learner-a' });
    expect(reads).toBe(1);
    await service.preview({ learnerId: 'learner-a', fresh: true });
    expect(reads).toBe(2);
  });

  it('shares pending fresh reads and refreshes completed evidence', async () => {
    let reads = 0;
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const service = new EarningsPreviewService({
      rules: { get: async () => validateRuleset({ revision: 1, rules: [{ id: 'ad', kind: 'activity-days', match: { activity: 'piano-practice' }, reward: 1 }] }) },
      schoolEvidence: { async schoolWeek() { return { sectionDays: [], days: [], week: { weekId: '2026-09-21', state: 'open', open: true }, units: [] }; } },
      ringEvidence: { async standings({ learnerIds }) { return learnerIds.map((learnerId) => ({ learnerId, rings: 0 })); } },
      achievementEvidence: { async week() { reads += 1; return pending; } },
      learners: async () => [{ id: 'learner-a', name: 'Learner A' }],
      clock: () => new Date('2026-09-26T17:00:00.000Z'),
      timezone: TZ,
      logger: silent,
    });
    const preview = () => service.preview({ learnerId: 'learner-a', fresh: true });
    const requests = [preview(), preview(), service.preview({ learnerId: 'learner-a' })];
    await new Promise(resolve => setImmediate(resolve));
    finish({});
    await Promise.all(requests);
    expect(reads).toBe(1);
    await preview();
    expect(reads).toBe(2);
  });
});

describe('EarningsPreviewService: recorded contest winners', () => {
  const AWARDS = validateRuleset({
    awardsFrom: '2026-09-21',
    rules: [
      { id: 'korean', kind: 'section-day', match: { subject: 'language' }, reward: 2 },
      { id: 'contest', kind: 'ring-contest', tie: { gems: 'split' }, reward: { gems: 1 }, award: { category: 'rings' }, effective: { from: '2026-09-21' } },
    ],
  });
  const setup = (week, { now = '2026-09-27T17:00:00.000Z', settled = true, ruleset = AWARDS } = {}) => new EarningsPreviewService({
    rules: { get: async () => ruleset },
    schoolEvidence: { schoolWeek: async () => ({ sectionDays: [{ day: '2026-09-21', subject: 'language', state: 'served' }], days: [], week: null, units: [] }) },
    ringEvidence: { standings: async () => [{ learnerId: 'kid-a', rings: 12, settled }, { learnerId: 'kid-b', rings: 4 }] },
    contestResults: { week },
    learners: async () => [{ id: 'kid-a' }, { id: 'kid-b' }],
    clock: () => new Date(now), timezone: TZ, logger: silent,
  });
  const contest = (w) => w.lines.find((l) => l.ruleId === 'contest');

  it('reads one prior result per cooldown week once for the roster, following the contest across rule IDs', async () => {
    const opts = { now: '2026-10-11T17:00:00.000Z', ruleset: validateRuleset({
      ...AWARDS, gemLimits: [{ from: '2026-10-05', cooldownWeeks: 2 }],
    }) };
    const week = vi.fn(async day => day === '2026-09-21' ? { old: { contest: 'ring-contest', winners: ['kid-a'] } } : {});
    const { learners } = await setup(week, opts).roster();
    expect(week.mock.calls.flat()).toEqual(['2026-10-05', '2026-09-28', '2026-09-21']);
    expect(learners.map(l => contest(l).winners)).toEqual([['kid-b'], ['kid-b']]);
    const failed = setup(async day => { if (day === '2026-09-28') throw Error('missing'); return {}; }, opts);
    expect(contest(await failed.preview({ learnerId: 'kid-a' })).status).toBe('indeterminate');
  });

  it('preview and roster price from the record, read by the week\'s Monday every time', async () => {
    const asked = [];
    let record = {};
    const service = setup(async (monday) => { asked.push(monday); return record; });
    expect(contest(await service.preview({ learnerId: 'kid-a' }))).toMatchObject({ status: 'earned', decided: false });
    record = { contest: { winners: ['kid-b'] } };
    const { learners } = await service.roster({ week: '2026-09-24' });
    expect(learners.map((l) => [l.awardWeek, contest(l).status, contest(l).decided])).toEqual([[true, 'none', true], [true, 'earned', true]]);
    expect(asked).toEqual(['2026-09-21', '2026-09-21']);
  });

  it('a record that cannot be read leaves contests indeterminate, open ones too, and other lines priced (ifDone as well)', async () => {
    for (const now of ['2026-09-27T17:00:00.000Z', '2026-09-23T17:00:00.000Z']) {
      const service = setup(async () => { throw new Error('unreadable'); }, { now });
      const week = await service.preview({ learnerId: 'kid-a' });
      expect(week.lines.map((l) => [l.ruleId, l.status])).toEqual([['korean', 'earned'], ['contest', 'indeterminate']]);
      expect(week.totals).toEqual({ silver: 2, gems: 0, pearls: 0 });
      expect((await service.ifDone({ learnerId: 'kid-a', subject: 'language' })).silver).toBe(2);
    }
  });

  it('a week before awardsFrom never reads the record, and does not wait for a workout', async () => {
    const week = vi.fn(async () => ({}));
    const out = await setup(week, { settled: false }).preview({ learnerId: 'kid-a', week: '2026-09-16' });
    expect(out.awardWeek).toBe(false);
    expect(week).not.toHaveBeenCalled();
  });

  it('a closed contest waits for a running workout, unless its winners are already recorded', async () => {
    expect(contest(await setup(async () => ({}), { settled: false }).preview({ learnerId: 'kid-a' }))).toMatchObject({ status: 'pending', leader: true, note: 'Leading — waiting for a workout to finish' });
    expect(contest(await setup(async () => ({}), { settled: false }).preview({ learnerId: 'kid-b' })).status).toBe('pending');
    expect(contest(await setup(async () => ({ contest: { winners: ['kid-a'] } }), { settled: false }).preview({ learnerId: 'kid-a' })).status).toBe('earned');
  });
});

it('an undecided contest of an award week waits ten minutes past its close for the last results', async () => {
  const gem = (id, over) => ({ id, tie: { gems: 'split' }, reward: { gems: 1 }, award: { category: id }, effective: { from: '2026-09-21' }, ...over });
  const rules = validateRuleset({ awardsFrom: '2026-09-21', rules: [
    gem('rings', { kind: 'ring-contest' }), ...['ring-improved', 'race'].map((activity) => gem(activity, { kind: 'activity-contest', match: { activity } })),
  ] });
  let now;
  let decided = {};
  const past = (iso) => Date.parse(now) >= Date.parse(iso);
  const contest = (closed) => ({ closed, standings: [{ learnerId: 'kid-a', score: 5 }] });
  const service = new EarningsPreviewService({
    rules: { get: async () => rules },
    schoolEvidence: { schoolWeek: async () => ({ sectionDays: [], days: [], week: null, units: [] }) },
    ringEvidence: { standings: async () => [{ learnerId: 'kid-a', rings: 12 }] },
    achievementEvidence: { week: async () => ({ learners: {}, unavailable: [], contests: { 'ring-improved': contest(past('2026-09-26T19:00:00Z')), race: contest(past('2026-09-28T11:00:00Z')) } }) },
    contestResults: { week: async () => decided }, learners: async () => [{ id: 'kid-a' }], clock: () => new Date(now), timezone: TZ, logger: silent,
  });
  const at = async (iso) => {
    now = iso;
    const week = await service.preview({ learnerId: 'kid-a', week: '2026-09-21', fresh: true });
    return { closed: week.contestClosed, lines: Object.fromEntries(week.lines.map((l) => [l.ruleId, l.status === 'pending' ? l.note : l.status])) };
  };
  const WAIT = 'Waiting for the last results';
  expect(await at('2026-09-26T19:09:59Z')).toEqual({ closed: true, lines: { rings: WAIT, 'ring-improved': WAIT, race: 'Leading' } });
  expect((await at('2026-09-26T19:10:00Z')).lines).toEqual({ rings: 'earned', 'ring-improved': 'earned', race: 'Leading' });
  expect((await at('2026-09-28T11:09:59Z')).lines.race).toBe(WAIT);
  expect((await at('2026-09-28T11:10:00Z')).lines.race).toBe('earned');
  decided = Object.fromEntries(['rings', 'ring-improved', 'race'].map((id) => [id, { winners: ['kid-a'] }]));
  expect((await at('2026-09-26T19:00:00Z')).lines).toEqual({ rings: 'earned', 'ring-improved': 'earned', race: 'Leading' });
  expect((await at('2026-09-28T11:00:00Z')).lines.race).toBe('earned');
});

it('an older week settles its ring contest at noon whatever is still running, as before', async () => {
  const { service } = build({ rings: { async standings() { return [{ learnerId: 'learner-a', rings: 12, settled: false }, { learnerId: 'learner-b', rings: 4 }]; } } , now: '2026-09-26T19:00:00.000Z' });
  expect((await service.preview({ learnerId: 'learner-a' })).lines.find((l) => l.ruleId === 'contest').status).toBe('earned');
});

it('reviews a Saturday ring result through Sunday and pays only approved evidence after close', async () => {
  const week = '2026-09-21';
  const rules = validateRuleset({ awardsFrom: week, rules: [{
    id: 'rings', kind: 'ring-contest', requiresApproval: true, tie: { gems: 'split' },
    reward: { gems: 1 }, award: { category: 'rings' }, effective: { from: week },
  }] });
  let now = Date.parse('2026-09-27T17:00:00Z');
  const cutoff = Date.parse('2026-09-28T06:30:00Z');
  const reviews = {};
  const preview = new EarningsPreviewService({
    rules: { get: async () => rules }, reviewDecisions: () => reviews,
    weekTerms: { earningsFor: async () => ({ rules }), closeMs: () => cutoff },
    schoolEvidence: { schoolWeek: async () => ({ sectionDays: [], days: [], week: null, units: [] }) },
    ringEvidence: { standings: async () => [{ learnerId: 'kid-a', rings: 12 }, { learnerId: 'kid-b', rings: 16 }, { learnerId: 'kid-c', rings: 9 }] },
    learners: async () => [{ id: 'kid-a' }, { id: 'kid-b' }, { id: 'kid-c' }], clock: () => new Date(now), timezone: TZ, logger: silent,
  });
  const read = async () => (await preview.roster({ week, fresh: true })).learners.map(row => row.lines[0]);
  const [held, disputed, runnerUp] = await read();
  expect(held.review.state).toBe('pending');
  expect(JSON.stringify(held)).not.toContain(held.review.key);
  reviews[held.review.key] = { state: 'approved' };
  expect((await read())[0]).toMatchObject({ leader: true, status: 'pending' });
  reviews[runnerUp.review.key] = { state: 'approved' };
  reviews[disputed.review.key] = { state: 'disputed', reviewer: 'kid-a' };
  now = cutoff;
  const [won, expired] = await read();
  expect(won).toMatchObject({ status: 'earned', amount: { gems: 1 } });
  expect(expired.review.state).toBe('expired');
  expect(expired.amount.gems).toBe(0);
  reviews[disputed.review.key] = { ...disputed.review, state: 'disqualified', participants: ['kid-b', 'kid-a'] };
  const after = await read();
  expect(after.map(line => line.amount.gems)).toEqual([0, 0, 1]);
});
