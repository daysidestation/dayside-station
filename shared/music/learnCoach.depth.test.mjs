import { describe, expect, it } from 'vitest';
import { applyCoachEvent as applyCoachEventRaw, createCoachPlan, MAX_DRILL_DEPTH, projectCoach } from './learnCoach.mjs';
import { withNoteLog } from './__fixtures__/withNoteLog.mjs';
const applyCoachEvent = withNoteLog(applyCoachEventRaw);

// Every drill the coach can hand out must be one the server will take back: PianoLearnCoachService
// walks the task's parent chain and answers 400 past MAX_DRILL_DEPTH + 1 entries (the client then
// quarantines the take).
const DAY = '2026-12-04';
const segments = [0, 1, 2, 3].map((i) => ({ id: `p${i + 1}`, inMeasure: i * 4, outMeasure: i * 4 + 3, playableParts: ['rh', 'lh'] }));
const plan = createCoachPlan({ scoreId: 'files:d.mxl', fingerprint: 'd', segments, tempoMap: [{ onsetQuarter: 0, bpm: 90 }] });

const chainOf = (task) => { const chain = []; for (let cur = task; cur; cur = cur.parent) chain.push(cur); return chain; };
// A mirror of PianoLearnCoachService.#task.
const serverAccepts = (task) => {
  const chain = chainOf(task);
  return chain.length <= MAX_DRILL_DEPTH + 1 && chain.every((current) => {
    const segment = plan.segments.find((item) => item.id === current.passageId);
    return Boolean(segment) && current.scoreId === plan.scoreId && current.fingerprint === plan.fingerprint
      && Number.isInteger(current.range?.start) && Number.isInteger(current.range?.end)
      && current.range.start >= segment.inMeasure && current.range.end <= segment.outMeasure && current.range.end >= current.range.start
      && current.parts?.length > 0 && current.parts.every((part) => segment.playableParts.includes(part))
      && ['free', 'metronome', 'cued'].includes(current.mode) && (current.assist == null || current.assist === 'none')
      && (current.mode === 'free' || (current.tempoPercent > 0 && current.tempoPercent <= 100))
      && Object.values(current.criteria).every((n) => n >= 0 && n <= 1)
      && (current.stepDown == null || plan.segments.some((item) => item.id === current.stepDown
        && item.inMeasure === current.range.start && item.outMeasure === current.range.end));
  });
};

// One result per recovery reason: where the misses sit (bars, hands) and what they are (notes, timing).
const resultsFor = (task) => {
  const bars = Array.from({ length: task.range.end - task.range.start + 1 }, (_, i) => task.range.start + i);
  const take = ({ completeness = 1, cleanliness = 1, placement = 1, bad = () => 0, hands = {} }) => ({
    status: 'completed', inputContractVersion: 'onsets-v1', criteria: { completeness, cleanliness, placement },
    diagnostics: { expected_notes: 8 * bars.length, matched_notes: 4, wrong_notes: 0, missed_notes: 0 },
    parts: Object.fromEntries(task.parts.map((part) => [part, { diagnostics: { expected_notes: 8, missed_notes: hands[part] ?? 0, wrong_notes: 0 } }])),
    spans: Object.fromEntries(bars.map((bar, index) => [`measure:${bar}`, { diagnostics: { expected_notes: 8, missed_notes: bad(bar, index), wrong_notes: 0 } }])),
  });
  const half = Math.floor(bars.length / 2);
  return {
    good: take({}),
    lost: take({ completeness: 0.3, cleanliness: 0.4, placement: 0.3, bad: () => 4 }),
    dirty: take({ completeness: 0.8, cleanliness: 0.5, placement: 0.5, bad: () => 2 }),
    late: take({ placement: 0.3 }),
    oneHand: take({ completeness: 0.8, cleanliness: 0.5, hands: { lh: 6 } }),
    firstHalf: take({ completeness: 0.8, cleanliness: 0.5, bad: (_, i) => (i < half - 1 ? 5 : 0) }),
    secondHalf: take({ completeness: 0.8, cleanliness: 0.5, bad: (_, i) => (i > half ? 5 : 0) }),
    seam: take({ completeness: 0.8, cleanliness: 0.5, bad: (_, i) => (i === half || i === half - 1 ? 5 : 0) }),
    lastBar: take({ completeness: 0.8, cleanliness: 0.5, bad: (_, i) => (i === bars.length - 1 ? 5 : 0) }),
  };
};

let n = 0;
const twice = (state, task, result) => [1, 2].reduce((next) => applyCoachEvent(next,
  { id: `d${n += 1}`, type: 'outcome', task, result }, { plan, now: `${DAY}T12:00:00Z`, dayKey: DAY }), state);
const slotsOf = (state) => [state?.resume, state?.goldResume].filter(Boolean);
const idOf = (task) => JSON.stringify(chainOf(task).map((t) => [t.key, t.depth, t.reason ?? null]));

/** Every task reachable from the plan's own steps by missing and passing takes. */
function explore() {
  const seen = new Map(plan.tasks.map((task) => [idOf(task), task]));
  const queue = [...seen.values()];
  const add = (task) => { const id = idOf(task); if (!seen.has(id)) { seen.set(id, task); queue.push(task); } };
  while (queue.length && seen.size < 20000) {
    const task = queue.shift();
    for (const result of Object.values(resultsFor(task))) slotsOf(twice(undefined, task, result)).forEach(add);
  }
  expect(queue).toHaveLength(0);
  return [...seen.values()];
}

describe('the drill chain stays within what the server accepts', () => {
  const tasks = explore();

  it('reaches every recovery path at every depth', () => {
    expect(new Set(tasks.map((task) => task.reason).filter(Boolean))).toEqual(new Set(['no-beat', 'find-notes', 'slower-beat',
      'rhythm', 'smaller-join', 'one-hand', 'focus-bars', 'seam', 'back-chain']));
    expect(new Set(tasks.map((task) => task.depth))).toEqual(new Set([0, 1, 2, 3]));
  });

  it('never produces a task the server would refuse', () => {
    const refused = tasks.filter((task) => !serverAccepts(task))
      .map((task) => ({ reason: task.reason, depth: task.depth, chain: chainOf(task).map((t) => t.reason ?? t.skill) }));
    expect(refused.slice(0, 3)).toEqual([]);
  });

  it('returns from a deepest-level find-notes pass to a valid task', () => {
    const floors = tasks.filter((task) => task.reason === 'find-notes' && task.depth === MAX_DRILL_DEPTH);
    expect(floors.length).toBeGreaterThan(0);
    for (const floor of floors) {
      const back = slotsOf(twice(undefined, floor, resultsFor(floor).good));
      expect(back).toHaveLength(1);
      expect(back[0].key).toBe(floor.parent.key);
      expect(serverAccepts(back[0])).toBe(true);
    }
  });
});

describe('a find-notes drill saved with the over-long chain', () => {
  // Before 2026-12-04 the server itself saved this shape, and then refused every take of it.
  it('is resumed with a chain the server accepts', () => {
    const step = plan.tasks.find((task) => task.mode === 'cued' && !task.rhythm && task.passageId === 'p1');
    const drill = [1, 2, 3].reduce((parent, depth) => ({ ...step, reason: 'focus-bars', depth, parent }), step);
    const saved = { ...drill, mode: 'metronome', reason: 'find-notes', parent: drill };
    const state = applyCoachEvent(undefined, { id: 'saved', type: 'selection', task: saved }, { plan, now: `${DAY}T12:00:00Z`, dayKey: DAY });
    const resumed = projectCoach({ plan, state, dayKey: DAY }).goldResume;
    expect(resumed.reason).toBe('find-notes');
    expect(serverAccepts(resumed)).toBe(true);
    expect(chainOf(resumed)).toHaveLength(MAX_DRILL_DEPTH + 1);
  });
});
