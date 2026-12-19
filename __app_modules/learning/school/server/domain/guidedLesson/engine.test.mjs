import { it, expect } from 'vitest';
import { planDay, reduce, currentItem as itemOf, allowedActions } from './engine.mjs';
const currentItem = (s) => itemOf(learn(s));
const day = '2026-12-17',
  tomorrow = '2026-12-18';
const target = (id, exercise = 1, extra = {}) => ({
  id,
  skill: 's',
  location: { book: 'Book', page: 1, exercise, part: 1 },
  prompt: ['Try', { field: 'phrase' }],
  answer: 'yes',
  opensOn: day,
  transfer: { with: { action: 'write' } },
  analogue: { prompt: 'Other', answer: 'ok' },
  release: { any: [{ event: 'correct' }, { all: [{ event: 'taught' }, { event: 'guidedSuccess' }] }] },
  ...extra,
});
const course = {
  journey: [target('a'), target('b'), target('c', 2)],
  steps: [{ id: 's', checkpoint: { prompt: 'Which?', answer: 'worry', decoys: ['busy'] } }],
};
const start = (journey = course.journey) => planDay({ ...course, journey }, {}, { day });
// Older cases start past the teaching card; the teach tests below exercise it directly.
const learn = (s) => (s.current?.stage === 'teach' ? reduce(s, { type: 'continue' }) : s);
const act = (s, type, value) => reduce(type === 'continue' ? s : learn(s), { type, value });
const none = (s) => act(s, 'inventory', []);
const guide = (s) => answer(act(s, 'teach'), 'worry');
const answer = (s, v = 'yes') => act(s, 'answer', v);
it('checks one representative, reopens only a mismatch (spotCheck: require)', () => {
  const s = act(policyStart('require'), 'inventory', ['a', 'b']);
  expect(s.current.stage).toBe('check');
  const retry = answer(s, 'oops');
  expect(retry.current).toMatchObject({ stage: 'target', targetId: 'a' });
  expect(retry.targets.b.status).toBe('reported');
  expect(answer(s).current.targetId).toBe('c');
  expect(answer(act(policyStart('require'), 'inventory', ['a'])).current.targetId).toBe('b');
});
it('never unlocks from hints and persists assisted evidence across days', () => {
  let s = none(start());
  for (let i = 0; i < 3; i++) s = act(s, 'hint');
  expect(() => act(s, 'confirm')).toThrow();
  expect(answer(act(s, 'teach'), 'ok').current.stage).toBe('checkpoint');
  expect(answer(guide(s), 'bad').current.stage).toBe('guided');
  s = answer(guide(s), 'ok');
  expect(s.current).toMatchObject({ stage: 'transfer', assisted: true });
  const resumed = planDay(course, s, { day: tomorrow });
  expect(act(resumed, 'confirm').targets.a).toMatchObject({ assisted: true, status: 'written' });
  expect(resumed.skills).toEqual({});
});
it('reserves mission before deadline, after transfer, respecting release and time', () => {
  const mission = target('m', 3, { mission: 'teacher', opensOn: tomorrow });
  const c = { ...course, journey: [...course.journey, mission], policy: { missionBefore: '2026-12-19' } };
  const s = answer(none(planDay(c, {}, { day })));
  expect(s.current.assisted).toBe(false);
  const capped = reduce(planDay(c, s, { day, activeCapMs: 10 }), { type: 'tick', activeMs: 10 });
  expect(capped.current).toBeNull();
  const next = planDay(c, capped, { day: tomorrow });
  expect(next.current.stage).toBe('transfer');
  expect(act(next, 'confirm').current.targetId).toBe('m');
  expect(planDay(c, {}, { day: '2026-12-19' }).current.targetId).toBe('a');
});
it('holds unavailable media until supplied and carries help (missingMedia: hold)', () => {
  const journey = [target('x', 1, { media: 'track' }), target('y', 2)];
  const held = { ...course, journey, policy: { missingMedia: 'hold' } };
  const s = act(none(planDay(held, {}, { day })), 'help');
  expect(s.current).toBeNull();
  expect(s.targets.x.status).toBe('pending');
  expect(planDay(held, s, { day: tomorrow }).current.targetId).toBe('y');
  expect(planDay(held, s, { day: tomorrow, media: ['track'] }).current.targetId).toBe('x');
});
// Owner ruling 2026-12-18: missing audio never hides work. The default plans
// a target whose track is missing like any other: answered, reported, or
// jumped to.
it('plans a target whose audio is missing like any other (missingMedia: open, the default)', () => {
  const journey = [target('x', 1, { media: 'track' }), target('y', 1, { media: 'track', location: { book: 'Book', page: 1, exercise: 1, part: 2 } }), target('z', 2)];
  const s = learn(start(journey));
  expect(s.targets.x.status).not.toBe('pending');
  expect(s.current).toMatchObject({ stage: 'inventory', targetId: 'x' });
  expect(s.current.group).toEqual(['x', 'y']);
  // Answered like any other blank.
  const answered = answer(none(s));
  expect(answered.current).toMatchObject({ stage: 'transfer', targetId: 'x' });
  // Reported at the inventory, or with "I already did this page".
  expect(act(s, 'inventory', ['x', 'y']).targets.x.status).toBe('reported');
  const page = act(none(s), 'pageDone');
  expect([page.targets.x.status, page.targets.y.status]).toEqual(['reported', 'reported']);
  // Jumped to from another page.
  const elsewhere = act(none(learn(start([target('z', 2, { location: { book: 'Book', page: 2, exercise: 1, part: 1 } }), ...journey.slice(0, 2)]))), 'goto', { book: 'Book', page: 1 });
  expect(elsewhere.current.targetId).toBe('x');
});
it('deferred transfers return once after another exercise', () => {
  const journey = [target('a'), target('c', 2), target('d', 3)];
  const s = act(answer(none(start(journey))), 'defer');
  expect(s.current.targetId).toBe('c');
  const back = act(answer(none(s)), 'confirm');
  expect(back.current).toMatchObject({ stage: 'transfer', targetId: 'a' });
  const later = act(back, 'defer');
  expect(later.current.targetId).toBe('d');
  expect(planDay({ ...course, journey }, later, { day: tomorrow }).current.targetId).toBe('a');
});
it('uses only learner text after a meaning check', () => {
  const s = answer(
    none(start([target('p', 1, { answer: undefined, transfer: { with: { action: 'personal' } } })])),
    '우리 집이에요',
  );
  expect(s.current.stage).toBe('meaning');
  expect(act(s, 'confirm').current.text).toBe('우리 집이에요');
});
const practice = {
  journey: [],
  steps: [
    {
      id: 's',
      items: ['one', 'two', 'three', 'four'].map((id) => ({
        id,
        prompt: id,
        answer: id,
        decoys: ['no'],
      })),
    },
  ],
};
const pass = (s) => answer(s, currentItem(s).answer);
it('climbs from fresh unhinted evidence only, spaces and demotes a missed review', () => {
  const s = planDay(practice, {}, { day });
  expect(pass(act(s, 'hint')).skills.s.rung).toBe('learn');
  const learned = pass(s);
  expect(learned.skills.s.rung).toBe('recognize');
  const recognized = pass(pass(learned));
  expect(recognized.skills.s.rung).toBe('produce');
  expect(recognized.current).toBeNull();
  const produced = pass(pass(planDay(practice, recognized, { day: tomorrow })));
  expect(produced.skills.s.rung).toBe('mixed');
  const mastered = pass(planDay(practice, produced, { day: '2026-12-19' }));
  expect(mastered.skills.s).toMatchObject({ rung: 'mastered', dueDay: '2026-12-20' });
  const due = planDay(practice, mastered, { day: '2026-12-20' });
  expect(answer(due, 'no').skills.s.rung).toBe('produce');
  expect(pass(due).skills.s.dueDay).toBe('2026-12-23');
});
it('resets evidence on a miss and recycles once', () => {
  const s = pass(pass(planDay(practice, {}, { day })));
  const miss = answer(s, 'no');
  expect(miss.skills.s.passes).toEqual([]);
  expect(answer(miss, 'no').current).toBeNull();
});
it('reserves unreleased answers from practice', () => {
  const s = act(
    none(planDay({ ...practice, journey: [target('a', 1, { answer: 'one' })] }, {}, { day })),
    'help',
  );
  expect(currentItem(s).answer).not.toBe('one');
});
it('requires the reading and honors nested cross-skill gates and new skill caps', () => {
  const reading = target('read', 1, { mission: 'teacher', transfer: { with: { action: 'oral' } } });
  const gated = target('draw', 2, {
    mission: 'teacher',
    requires: {
      all: [
        { completedTarget: 'read' },
        { any: [{ taught: 's' }, { independentPasses: { skill: 's', count: 2 } }] },
      ],
    },
  });
  const course = { ...practice, journey: [gated, reading] };
  const s = act(none(planDay(course, {}, { day, newPerDay: 0 })), 'confirm');
  expect(s.current).toBeNull();
  const next = planDay(course, s, { day: tomorrow, newPerDay: 1 });
  expect(pass(next).current.targetId).toBe('draw');
});
it('never repeats the same prompt by changing ID', () => {
  const st = practice.steps[0];
  const s = pass(
    planDay(
      { journey: [], steps: [{ ...st, items: [st.items[0], { ...st.items[0], id: 'other' }] }] },
      {},
      { day },
    ),
  );
  expect(s.current).toBeNull();
});
it('keeps spacing evidence separate and counts only after a recount', () => {
  const count = target('count', 1, {
    transfer: { with: { action: 'count' } },
    answer: '3',
    tally: [1, 2],
  });
  let s = answer(none(start([count])), '2');
  expect(s.current.mistake).toBe('recount');
  expect(answer(s, '3').current.stage).toBe('transfer');
  // Only the spacing off is right with a slip: it moves on and the book gets the printed spacing.
  const spacing = answer(none(start([target('a', 1, { answer: '가 나' })])), '가나');
  expect(spacing.current).toMatchObject({ stage: 'transfer', text: '가 나', slip: 'spacing' });
  expect(spacing.evidence.at(-1)).toMatchObject({ correct: true, slip: 'spacing' });
});
it('keeps a checked group from releasing prerequisite work if deferred', () => {
  const s = act(policyStart('require'), 'inventory', ['a', 'b']);
  const next = act(s, 'defer');
  expect(next.current.targetId).toBe('c');
  expect(next.targets.a.status).toBe('checking');
});
it('prevents immediate recall credit for a transferred answer', () => {
  const s = act(
    answer(
      none(planDay({ ...practice, journey: [target('a', 1, { answer: 'one' })] }, {}, { day })),
      'one',
    ),
    'confirm',
  );
  expect(currentItem(s).answer).not.toBe('one');
});
it('does not count a correct reported answer as an independent pass', () => {
  for (const spotCheck of ['require', 'offer']) {
    const reported = act(policyStart(spotCheck), 'inventory', ['a']);
    const s = answer(spotCheck === 'offer' ? act(reported, 'prove') : reported);
    expect(s.evidence.at(-1).independent).toBe(false);
  }
});
it('returns from a personal analogue to the learner’s own draft', () => {
  const s = none(start([target('p', 1, { answer: undefined, transfer: { with: { action: 'personal' } } })]));
  const draft = answer(guide(s), 'ok');
  expect(draft.current.stage).toBe('target');
  expect(answer(draft, '우리 집이에요').current.stage).toBe('meaning');
});
it('revalidates assisted transfers from disk by target across course revisions', () => {
  const original = { ...course, revision: 'v1' };
  const { course: _, ...saved } = answer(guide(none(planDay(original, {}, { day }))), 'ok');
  const revised = {
    ...course,
    revision: 'v2',
    journey: [target('a'), target('b', 1, { answer: 'changed' })],
  };
  const resumed = planDay(revised, saved, { day });
  expect(resumed.current).toEqual(saved.current);
  expect(act(resumed, 'confirm').targets.a.assisted).toBe(true);
  const changed = planDay({ ...revised, journey: [target('a', 1, { answer: 'changed' })] }, saved, {
    day,
  });
  expect(changed.current.stage).toBe('target');
  const capped = reduce({ ...saved, course: original, activeCapMs: 5 }, { type: 'tick', activeMs: 5 });
  expect(planDay(revised, capped, { day: tomorrow }).current).toEqual(saved.current);
  const deferred = act({ ...saved, course: original }, 'help');
  expect(planDay(revised, deferred, { day }).targets.a.resume).toEqual(saved.current);
});
it('reserves the only climbing slot for a previously missed production skill', () => {
  const c = { journey: [], steps: [{ ...practice.steps[0], id: 'other' }, ...practice.steps] };
  const production = { rung: 'produce', passes: [], used: {}, independentPasses: 0 };
  const s = planDay(
    c,
    { skills: { s: { ...production, missed: true }, other: production } },
    { day, workingSet: 1 },
  );
  expect(s.climbing).toEqual(['s']);
  expect(pass(s).current.skill).toBe('s');
  expect(pass(pass(s)).current).toBeNull();
  // Each plan is given the assignment's settings; the saved copy is not merged in.
  expect(planDay(c, { ...s, current: null, climbing: ['other'] }, { day, workingSet: 1 }).current.skill).toBe(
    'other',
  );
});
it('allows one due review recycle outside a full climbing set', () => {
  const s = planDay(
    practice,
    { skills: { s: { rung: 'mastered', dueDay: day, passes: [], used: {}, independentPasses: 0 } } },
    { day, workingSet: 0 },
  );
  const retry = answer(s, 'no');
  expect(retry.current.rung).toBe('produce');
  expect(pass(retry).current).toBeNull();
  expect(pass(act(retry, 'hint')).current).toBeNull();
});
it('puts teacher pages first only while the course says so', () => {
  const journey = [target('a'), target('t', 3, { mission: 'teacher' })];
  const order = (policy) => planDay({ ...course, journey, policy }, {}, { day }).queue;
  expect(order(undefined)).toEqual(['a', 't']);
  expect(order({ missionBefore: tomorrow })).toEqual(['t', 'a']);
  expect(order({ missionBefore: day })).toEqual(['a', 't']);
});
it('teaches a new skill on its own card before its first practice item', () => {
  const s = planDay(practice, {}, { day });
  expect(s.current).toEqual({ stage: 'teach', skill: 's' });
  expect(allowedActions(s)).toEqual(['continue', 'goto']);
  expect(() => reduce(s, { type: 'answer', value: 'one' })).toThrow();
  const next = reduce(s, { type: 'continue' });
  expect(next.current).toMatchObject({ stage: 'practice', skill: 's', rung: 'learn' });
  expect(next.introduced).toEqual(['s']);
  expect(next.evidence).toEqual([]);
});
it('shows the teaching card once, not again the next day', () => {
  const shown = reduce(planDay(practice, {}, { day }), { type: 'continue' });
  expect(planDay(practice, shown, { day: tomorrow }).current.stage).toBe('practice');
  const legacy = { skills: { s: { rung: 'recognize', passes: [], used: {}, independentPasses: 0 } } };
  expect(planDay(practice, legacy, { day }).current.stage).toBe('practice');
});
it('teaches the skill of the next workbook target before that target', () => {
  let s = start();
  expect(s.current).toEqual({ stage: 'teach', skill: 's', targetId: 'a' });
  expect(s.evidence).toEqual([]);
  s = reduce(s, { type: 'continue' });
  expect(s.current).toMatchObject({ stage: 'inventory', targetId: 'a' });
  s = reduce(reduce(s, { type: 'inventory', value: [] }), { type: 'answer', value: 'yes' });
  s = reduce(s, { type: 'confirm' });
  expect(s.current).toMatchObject({ targetId: 'b', stage: 'target' });
  expect(planDay(course, s, { day: tomorrow }).current.stage).not.toBe('teach');
});
it('opens a gated workbook target through teach, then practice', () => {
  const c = { ...practice, journey: [target('g', 1, { requires: ['s'] })] };
  let s = planDay(c, {}, { day });
  expect(s.current).toEqual({ stage: 'teach', skill: 's' });
  s = reduce(s, { type: 'continue' });
  expect(s.current.stage).toBe('practice');
  s = reduce(s, { type: 'answer', value: itemOf(s).answer });
  expect(s.skills.s.rung).toBe('recognize');
  expect(s.current).toMatchObject({ targetId: 'g' });
});
it('loads progress saved before teaching cards and resumes it unchanged', () => {
  const saved = {
    day,
    queue: ['a', 'b', 'c'],
    targets: { a: { status: 'written', day }, b: {}, c: {} },
    skills: {},
    evidence: [{ stage: 'target', targetId: 'a', correct: true }],
    inventory: { a: { reported: false, day }, b: { reported: false, day } },
    current: { stage: 'target', targetId: 'b', skill: 's' },
  };
  const resumed = planDay(course, saved, { day });
  expect(resumed.current).toEqual(saved.current);
  expect(resumed.targets.a.status).toBe('written');
  expect(resumed.evidence).toEqual(saved.evidence);
  const tomorrowPlan = planDay(course, { ...saved, current: null }, { day: tomorrow });
  expect(tomorrowPlan.current.stage).not.toBe('teach');
  const practiced = { skills: { s: { rung: 'learn', passes: ['one'], used: {}, independentPasses: 0 } } };
  expect(planDay(practice, practiced, { day }).current.stage).toBe('practice');
});
it('offers skip only after an attempt, gives no credit and brings the step back', () => {
  const s = none(start());
  expect(s.current).toMatchObject({ stage: 'target', targetId: 'a' });
  expect(allowedActions(s)).not.toContain('skip');
  expect(() => act(s, 'skip')).toThrow();
  const tried = answer(s, 'oops');
  expect(allowedActions(tried)).toContain('skip');
  const skipped = act(tried, 'skip');
  expect(skipped.targets.a).toMatchObject({ skipped: 1, status: 'open' });
  expect(skipped.current.targetId).not.toBe('a');
  expect(skipped.evidence.at(-1)).toMatchObject({ type: 'skip', targetId: 'a' });
  expect(skipped.queue).toContain('a');
  let later = skipped;
  for (let n = 0; later.current?.targetId !== 'a' && n < 10; n++)
    later = { transfer: () => act(later, 'confirm'), inventory: () => none(later) }[
      later.current.stage
    ]?.() ?? answer(later);
  expect(later.current).toMatchObject({ targetId: 'a', stage: 'target', attempted: true });
  expect(later.targets.a.status).toBe('open');
});
it('marks a whole workbook page done in one tap, across its exercises', () => {
  const page = (id, pg, exercise) => target(id, exercise, { location: { book: 'Book', page: pg, exercise, part: 1 } });
  const journey = [page('p1', 1, 1), page('p2', 1, 2), page('q1', 2, 1)];
  const s = start(journey);
  expect(s.current).toMatchObject({ stage: 'teach', targetId: 'p1' });
  expect(allowedActions(s)).toContain('pageDone');
  const done = reduce(s, { type: 'pageDone' });
  expect(done.targets.p1.status).toBe('reported');
  expect(done.targets.p2.status).toBe('reported');
  expect(done.targets.q1.status).not.toBe('reported');
  expect(done.current.targetId).toBe('q1');
  expect(done.evidence.at(-1)).toMatchObject({ type: 'pageDone' });
  const fromTarget = act(none(start(journey)), 'pageDone');
  expect(fromTarget.current.targetId).toBe('q1');
});
it('marks only the questions he already did, then stays on the page for the rest', () => {
  const at = (id, pg, exercise) => target(id, exercise, { location: { book: 'Book', page: pg, exercise, part: 1 } });
  // Page 1: top half (exercise 1) done on paper, bottom half (exercise 2) not.
  const journey = [at('top', 1, 1), at('bottom', 1, 2), at('next', 2, 1)];
  const s = none(start(journey));
  expect(s.current.targetId).toBe('top');
  expect(() => act(s, 'pageDone', { ids: [] })).toThrow();
  expect(() => act(s, 'pageDone', { ids: ['next'] })).toThrow();
  const half = act(s, 'pageDone', { ids: ['top'] });
  expect(half.targets.top.status).toBe('reported');
  expect(half.targets.bottom.status).not.toBe('reported');
  expect(half.current.targetId).toBe('bottom');
  expect(half.evidence.at(-1)).toMatchObject({ type: 'pageDone', ids: ['top'] });
});
it('jumps straight to an exercise on the page, then to the rest of the page', () => {
  const at = (id, pg, exercise) => target(id, exercise, { location: { book: 'Book', page: pg, exercise, part: 1 } });
  const journey = [at('e1', 1, 1), at('e2', 1, 2), at('e3', 1, 3), at('n', 2, 1)];
  let s = none(start(journey));
  expect(s.current.targetId).toBe('e1');
  s = act(s, 'goto', { book: 'Book', page: 1, exercise: 3 });
  expect(s.current.targetId).toBe('e3');
  s = act(answer(none(s)), 'confirm');
  // Exercise 3 finished: back to what is left on page 1 before page 2.
  expect(s.current.targetId).toBe('e1');
});
it('jumps to any page, works through it, then returns to the usual order', () => {
  const at = (id, pg, exercise) =>
    target(id, exercise, { location: { book: 'Book', page: pg, exercise, part: 1 } });
  const journey = [at('p1', 1, 1), at('p2', 1, 2), at('q1', 2, 1), at('q2', 2, 2)];
  let s = none(start(journey));
  expect(s.current).toMatchObject({ stage: 'target', targetId: 'p1' });
  const tried = answer(s, 'oops');
  expect(() => act(tried, 'goto', { book: 'Book', page: 9 })).toThrow();
  s = act(tried, 'goto', { book: 'Book', page: 2 });
  expect(s.current).toMatchObject({ targetId: 'q1', stage: 'inventory' });
  expect(s.targets.p1).toMatchObject({ resume: { targetId: 'p1', mistake: 'retry' } });
  expect(Object.values(s.targets).some((t) => t.status === 'written')).toBe(false);
  s = none(s);
  s = act(answer(s), 'confirm');
  expect(s.current.targetId).toBe('q2');
  s = act(answer(none(s)), 'confirm');
  expect(s.focus).toBeUndefined();
  expect(s.current).toMatchObject({ targetId: 'p1', mistake: 'retry' });
  // Leaving and coming back resumes on the jumped page.
  const jumped = act(tried, 'goto', { book: 'Book', page: 2 });
  const { course: _c, ...saved } = jumped;
  expect(planDay({ ...course, journey }, saved, { day }).current).toEqual(jumped.current);
  expect(act(jumped, 'goto', { book: 'Book', page: 1 }).current.targetId).toBe('p1');
});
it('lets printed labels through while bare answer marks stay hidden', async () => {
  const { answerFilter } = await import('./engine.mjs');
  const safe = answerFilter(['1', '3', 'O', '풀렸어요']);
  for (const text of ['Look at (1) and (3).', 'Exercise 3, question 1', 'Workbook p.17', 'Question 1 of 3', '③ 다음 문장'])
    expect(safe(text), text).toBe(true);
  for (const text of ['1', 'The answer is 3', 'o', 'Pick O', '화가 풀렸어요.']) expect(safe(text), text).toBe(false);
});
it('asks once per page which questions are already written, when the course says so', () => {
  const at = (id, pg, exercise) => target(id, exercise, { location: { book: 'Book', page: pg, exercise, part: 1 } });
  // A half-done page: exercise 1 written in the book, exercise 2 not.
  const journey = [at('e1', 1, 1), at('e2', 1, 2), at('n', 2, 1)];
  const paged = { ...course, journey, policy: { inventoryBy: 'page' } };
  let s = planDay(paged, {}, { day });
  while (s.current.stage === 'teach') s = act(s, 'continue');
  expect(s.current).toMatchObject({ stage: 'inventory', group: ['e1', 'e2'] });
  s = act(s, 'inventory', ['e1']);
  expect(s.targets.e1.status).not.toBe('open');
  expect(s.targets.e2.status).toBe('open');
  // At most a spot check of what he reported, then straight to what he has not done.
  const step = (x) =>
    ({ teach: () => act(x, 'continue'), offerCheck: () => act(x, 'decline'), transfer: () => act(x, 'confirm'), meaning: () => act(x, 'confirm') })[
      x.current.stage
    ]?.() ?? answer(x);
  for (let n = 0; s.current?.targetId === 'e1' && n < 6; n++) s = step(s);
  while (s.current?.stage === 'teach') s = act(s, 'continue');
  expect(s.current.targetId).toBe('e2');
  expect(s.current.stage).not.toBe('inventory');
});
it('keeps exactly what was typed with each answer, so a verdict can be checked later', () => {
  const s = answer(none(start()), '  이 지우개를 써도 돼요? ');
  expect(s.evidence.at(-1).value).toBe('이 지우개를 써도 돼요?');
});

it('lets a model verdict overrule the rules, keeping the slip, its source and confidence', () => {
  const s = none(start([target('a', 1, { answer: '앉아도 돼요' })]));
  const slipped = reduce(learn(s), {
    type: 'answer',
    value: '안자도 돼요',
    judgment: { correct: true, slip: 'batchim', by: 'model', confidence: 0.9 },
  });
  expect(slipped.current).toMatchObject({ stage: 'transfer', text: '앉아도 돼요', slip: 'batchim' });
  expect(slipped.evidence.at(-1)).toMatchObject({ correct: true, slip: 'batchim', by: 'model', confidence: 0.9 });
  const sentence = reduce(learn(s), {
    type: 'answer',
    value: '여기 앉아도 돼요?',
    judgment: { correct: true, by: 'model', confidence: 0.8 },
  });
  expect(sentence.current.text).toBe('앉아도 돼요');
  const unsure = reduce(learn(s), {
    type: 'answer',
    value: '앉았어요',
    judgment: { correct: false, mistake: 'form', by: 'rules', neutral: true, confidence: 0.3 },
  });
  // A worksheet: an attempt the judge could not settle earns credit for trying.
  expect(unsure.evidence.at(-1)).toMatchObject({ correct: true, credit: 'try', assisted: true, by: 'rules' });
  expect(unsure.targets.a.misses ?? 0).toBe(0);
});

it('treats an old record without a per-stage hint count as zero', () => {
  let s = none(start());
  s = learn(s);
  delete s.current.stageHints;
  s = reduce(s, { type: 'hint' });
  expect(s.current.stageHints).toBe(1);
});

it('writes the printed wording in the book whenever the model accepts, never the typing', () => {
  const s = none(start([target('a', 1, { answer: '앉아도 돼요', accept: ['앉아도 돼'] })]));
  const misspelled = reduce(learn(s), {
    type: 'answer',
    value: '안자도 돼요',
    judgment: { correct: true, slip: 'none', by: 'model', confidence: 0.9 },
  });
  expect(misspelled.current).toMatchObject({ stage: 'transfer', text: '앉아도 돼요', corrected: true });
  const sentence = reduce(learn(s), {
    type: 'answer',
    value: '여기 앉아도 돼?',
    judgment: { correct: true, by: 'model', confidence: 0.9 },
  });
  expect(sentence.current.text).toBe('앉아도 돼');
  expect(answer(s, '앉아도 돼요').current.corrected).toBeUndefined();
});

it('writes the longer accepted wording a whole sentence holds', () => {
  const s = none(start([target('a', 1, { answer: '앉아도 괜찮아요', accept: ['앉아도 돼', '앉아도 돼요'] })]));
  const v = reduce(learn(s), {
    type: 'answer',
    value: '여기 앉아도 돼요?',
    judgment: { correct: true, by: 'model', confidence: 0.9 },
  });
  expect(v.current.text).toBe('앉아도 돼요');
});

it('counts the answer typed with the printed words after it, and shows just the answer to write', () => {
  // Blank first: the whole sentence.
  const first = answer(none(start([target('a', 1, { prompt: [{ field: 'phrase' }, '지 않았어요.'], answer: '지각하' })])), '지각하지 않았어요');
  expect(first.current).toMatchObject({ stage: 'transfer', text: '지각하', slip: 'printed-suffix', corrected: true });
  expect(first.evidence.at(-1).provisional).toBeUndefined();
  // Blank inside the sentence (workbook p.21 ex.2 (1)): no miss, the book gets the answer.
  const inside = answer(
    none(start([target('a', 1, { prompt: ['오늘은', { field: 'phrase' }, '학생이 없어요.'], answer: '결석한' })])),
    '결석한 학생이 없어요',
  );
  expect(inside.current).toMatchObject({ stage: 'transfer', text: '결석한', slip: 'printed-suffix', corrected: true });
  expect(inside.targets.a.misses ?? 0).toBe(0);
  expect(inside.evidence.at(-1)).toMatchObject({ correct: true });
});

it('gives credit for trying when the judge could not check a real attempt, and shows what to write', () => {
  const s = none(start([target('a', 1, { answer: '앉아도 돼요' })]));
  const v = reduce(learn(s), {
    type: 'answer',
    value: '앉았어요',
    judgment: { correct: false, mistake: 'unsure', by: 'fallback', neutral: true, confidence: null },
  });
  expect(v.current).toMatchObject({ stage: 'transfer', text: '앉아도 돼요', credit: 'try', corrected: true, assisted: true });
  expect(v.evidence.at(-1)).toMatchObject({ correct: true, credit: 'try', assisted: true, independent: false, by: 'fallback' });
  expect(v.evidence.at(-1)).toMatchObject({ creditFor: 'unsure' });
  expect(['near', 'form']).toContain(v.evidence.at(-1).ruled);
});

it('writes his own wording in the book for an open question the judge accepts', () => {
  const open = target('a', 1, { open: true, answer: '왼쪽이 더 큰 것 같아요', accept: ['오른쪽이 더 큰 것 같아요'] });
  const s = none(start([open]));
  const typed = '노란 동그라미가 더 커 보이는 것 같아요';
  const v = reduce(learn(s), {
    type: 'answer',
    value: `  ${typed} `,
    judgment: { correct: true, by: 'model', confidence: 0.9 },
  });
  expect(v.current).toMatchObject({ stage: 'transfer', text: typed, open: true });
  expect(v.current.corrected).toBeUndefined();
  // A slip keeps his wording (there is nothing printed to copy) and flags it.
  const slipped = reduce(learn(s), {
    type: 'answer',
    value: '노란 동그라미가 더 커 보이는 거 가타요',
    judgment: { correct: true, slip: 'spelling', by: 'model', confidence: 0.9 },
  });
  expect(slipped.current).toMatchObject({ text: '노란 동그라미가 더 커 보이는 거 가타요', slip: 'spelling', open: true });
  expect(slipped.current.corrected).toBeUndefined();
  // An example typed as printed is written as printed.
  expect(answer(s, '오른쪽이 더 큰 것 같아요').current).toMatchObject({ text: '오른쪽이 더 큰 것 같아요' });
});

it('writes the printed example when his open answer only had the spacing off', () => {
  const open = target('a', 1, { open: true, answer: '왼쪽이 더 큰 것 같아요', accept: ['오른쪽이 더 큰 것 같아요'] });
  const v = answer(none(start([open])), '오른쪽이 더 큰것 같아요');
  expect(v.current).toMatchObject({ stage: 'transfer', text: '오른쪽이 더 큰 것 같아요', slip: 'spacing', corrected: true });
});

it('counts no miss when the judge was unsure of an open answer, and gives credit for trying', () => {
  const open = target('a', 1, { open: true, answer: '왼쪽이 더 큰 것 같아요' });
  const v = reduce(learn(none(start([open]))), {
    type: 'answer',
    value: '노란 동그라미가 더 커 보이는 것 같아요',
    judgment: { correct: false, mistake: 'unsure', by: 'fallback', neutral: true, confidence: null },
  });
  // Credit for trying, and the printed example closest to his guess to write.
  expect(v.current).toMatchObject({ stage: 'transfer', text: '왼쪽이 더 큰 것 같아요', credit: 'try', corrected: true });
  expect(v.targets.a.misses ?? 0).toBe(0);
});

// The help ladder: why, a worked example, the answer, then move on. On a
// worksheet only non-attempts (junk, no Korean) climb to the set-aside path;
// target a is a Korean blank, so typing 'wrong' is not an attempt.
const korean = (journey = course.journey) => start(journey.map((t) => (t.id === 'a' ? { ...t, answer: '네' } : t)));
const unsure = (s) =>
  reduce(learn(s), {
    type: 'answer',
    value: 'nope',
    judgment: { correct: false, mistake: 'unsure', by: 'fallback', neutral: true, confidence: null },
  });
it('never takes more than four counted tries on one blank, then saves it for later', () => {
  let s = learn(none(korean()));
  for (let i = 0; i < 3; i++) {
    s = answer(s, 'wrong');
    expect(s.current).toMatchObject({ stage: 'target', targetId: 'a' });
    expect(s.notice).toBeUndefined();
  }
  s = answer(s, 'wrong');
  expect(s.current?.targetId).not.toBe('a');
  expect(s.notice).toBe('later');
  expect(s.targets.a.misses).toBe(4);
  expect(s.targets.a.status).toBe('open');
  // His place is kept, with a fresh ladder for when it comes back.
  expect(s.targets.a.resume).toMatchObject({ stage: 'target', targetId: 'a' });
  expect(s.targets.a.resume.stageHints ?? 0).toBe(0);
  expect(s.targets.a.resume.stageMisses ?? 0).toBe(0);
  expect(s.targets.a.resume.tries ?? 0).toBe(0);
  expect(s.queue).toContain('a');
  expect(s.evidence.at(-1)).toMatchObject({ type: 'later', targetId: 'a' });
  // The notice is gone after the next action.
  expect(act(s, 'hint').notice).toBeUndefined();
});
it('moves on after one more miss once the answer was shown', () => {
  let s = learn(none(korean()));
  for (let i = 0; i < 3; i++) s = act(s, 'hint');
  expect(allowedActions(s)).not.toContain('hint');
  expect(s.current.assisted).toBe(true);
  s = answer(s, 'wrong');
  expect(s.current?.targetId).not.toBe('a');
  expect(s.notice).toBe('later');
});
it('counts a hint and a miss on the same ladder', () => {
  let s = learn(none(korean()));
  s = act(s, 'hint');
  s = answer(s, 'wrong');
  s = act(s, 'hint');
  expect(allowedActions(s)).not.toContain('hint');
  expect(answer(s, 'wrong').notice).toBe('later');
});
it('does not count an answer the judge was unsure of as a miss: it earns credit for trying', () => {
  const s = unsure(learn(none(start())));
  expect(s.current).toMatchObject({ stage: 'transfer', targetId: 'a', text: 'yes', credit: 'try', corrected: true });
  expect(s.targets.a.misses ?? 0).toBe(0);
  expect(s.notice).toBeUndefined();
});
it('never starts teaching from hints or misses; only an explicit teach does', () => {
  let s = learn(none(start()));
  s = act(s, 'hint');
  s = answer(s, 'wrong');
  s = act(s, 'hint');
  expect(s.current.stage).toBe('target');
  s = answer(s, 'wrong');
  expect(['checkpoint', 'guided'].includes(s.current?.stage)).toBe(false);
  let t = learn(none(start()));
  t = act(t, 'hint');
  t = act(t, 'teach');
  expect(t.current.stage).toBe('checkpoint');
  expect(answer(t, 'worry').current.stage).toBe('guided');
});
it('loads an old record without ladder counters', () => {
  let s = learn(none(start()));
  delete s.current.stageMisses;
  delete s.current.realMisses;
  delete s.current.tries;
  s = answer(s, 'wrong');
  expect(s.current).toMatchObject({ stage: 'target', stageMisses: 1, realMisses: 1, mistake: 'retry' });
  expect(s.current.tries ?? 0).toBe(0);
});
it('brings a set-aside blank back tonight, at the end of the day', () => {
  let s = learn(none(korean()));
  for (let i = 0; i < 4; i++) s = answer(s, 'wrong');
  expect(s.notice).toBe('later');
  expect(s.targets.a.waitUntil).toBeUndefined();
  expect(s.queue.at(-1)).toBe('a');
  // Once the rest is done, it is next, the same day.
  const order = [];
  for (let n = 0; n < 10 && s.current && s.current.targetId !== 'a'; n++) {
    order.push(s.current.targetId);
    s = s.current.stage === 'inventory' ? none(s) : s.current.stage === 'transfer' ? act(s, 'confirm') : answer(s);
  }
  expect(new Set(order)).toEqual(new Set(['b', 'c']));
  expect(s.current).toMatchObject({ stage: 'target', targetId: 'a' });
});
it('gives the only blank left straight back with a fresh ladder', () => {
  let s = learn(none(korean([target('a')])));
  for (let i = 0; i < 3; i++) s = act(s, 'hint');
  s = answer(s, 'wrong');
  expect(s.notice).toBe('again');
  expect(s.current).toMatchObject({ stage: 'target', targetId: 'a' });
  expect(s.current.stageHints ?? 0).toBe(0);
  expect(s.current.tries ?? 0).toBe(0);
  expect(s.targets.a.waitUntil).toBeUndefined();
  // Not a trap: the answer is still reachable, and Skip and Come back later work.
  expect(allowedActions(s)).toEqual(expect.arrayContaining(['hint', 'skip', 'defer']));
  expect(act(s, 'skip').current?.targetId).not.toBe('a');
});
it('keeps Skip and Come back later open after a clue', () => {
  let s = learn(none(start()));
  for (let i = 0; i < 3; i++) s = act(s, 'hint');
  s = answer(s, 'wrong');
  expect(s.current).toMatchObject({ stage: 'target', targetId: 'a', mistake: 'retry' });
  expect(allowedActions(s)).toEqual(expect.arrayContaining(['skip', 'defer']));
  expect(act(s, 'defer').current?.targetId).not.toBe('a');
});

// A worksheet, not a quiz: a real try gets a clue once, then credit.
it('gives a clue on the first clearly wrong real try, and credit for trying on the second', () => {
  let s = learn(none(start([target('a', 1, { answer: '앉아도 돼요' })])));
  const miss = { correct: false, mistake: 'form', by: 'model', confidence: 0.9 };
  s = reduce(s, { type: 'answer', value: '먹어요', judgment: miss });
  // The why rung, "Not quite…", one more try; it is a recorded miss.
  expect(s.current).toMatchObject({ stage: 'target', mistake: 'retry', stageMisses: 1, realMisses: 1 });
  expect(s.targets.a.misses).toBe(1);
  expect(s.evidence.at(-1)).toMatchObject({ correct: false, mistake: 'form' });
  s = reduce(s, { type: 'answer', value: '자요', judgment: miss });
  expect(s.current).toMatchObject({ stage: 'transfer', text: '앉아도 돼요', credit: 'try', corrected: true, assisted: true });
  expect(s.evidence.at(-1)).toMatchObject({ correct: true, credit: 'try', creditFor: 'second', assisted: true, independent: false, ruled: 'form' });
  s = act(s, 'confirm');
  expect(s.targets.a).toMatchObject({ status: 'written', assisted: true, credit: 'try' });
});
it('gives credit at once for a close or partly right real try', () => {
  const s = learn(none(start([target('a', 1, { answer: '앉아도 돼요' })])));
  const partly = reduce(s, {
    type: 'answer',
    value: '앉어도 돼요',
    judgment: { correct: false, mistake: 'form', close: true, by: 'model', confidence: 0.8 },
  });
  expect(partly.current).toMatchObject({ stage: 'transfer', text: '앉아도 돼요', credit: 'try', corrected: true });
  // A near miss by the rules alone (no judge) is close too.
  const near = answer(learn(none(start([target('a', 1, { answer: '앉아도 돼요' })]))), '앉아도 대요');
  expect(near.current).toMatchObject({ stage: 'transfer', text: '앉아도 돼요', credit: 'try' });
});
it('gives nothing for junk or no Korean, and asks for a try first', () => {
  let s = learn(none(start([target('a', 1, { answer: '앉아도 돼요' })])));
  for (const junk of ['asdf', 'ㅋㅋㅋㅋ', '하하하하']) {
    s = answer(s, junk);
    expect(s.current).toMatchObject({ stage: 'target', mistake: 'effort' });
    expect(s.current.realMisses ?? 0).toBe(0);
  }
  // A real try after junk is the first real try: a clue, not credit.
  s = reduce(s, { type: 'answer', value: '먹어요', judgment: { correct: false, mistake: 'form', by: 'model', confidence: 0.9 } });
  expect(s.current).toMatchObject({ stage: 'target', mistake: 'retry' });
});

it('counts a question to the tutor as help without climbing the ladder', () => {
  let s = learn(none(start()));
  s = act(s, 'ask');
  s = act(s, 'ask');
  expect(s.current).toMatchObject({ hinted: true, hints: 2 });
  expect(s.current.stageHints ?? 0).toBe(0);
  for (let i = 0; i < 3; i++) s = act(s, 'hint');
  expect(() => act(s, 'ask')).toThrow();
});
// A self-report is trusted. Proving one is optional and earns a star.
const policyStart = (spotCheck) =>
  planDay({ ...course, policy: spotCheck ? { spotCheck } : undefined }, {}, { day });
it('spotCheck off: reported work is done and the lesson goes straight to the first unreported item', () => {
  const s = act(policyStart('off'), 'inventory', ['a', 'b']);
  expect(s.targets.a.status).toBe('reported');
  expect(s.targets.b.status).toBe('reported');
  expect(s.current).toMatchObject({ targetId: 'c' });
  expect(s.current.stage).not.toBe('check');
});
it('spotCheck offer is the default: one card offers a star, and No thanks moves on', () => {
  let s = act(policyStart(), 'inventory', ['a', 'b']);
  expect(s.current).toMatchObject({ stage: 'offerCheck', targetId: 'a' });
  expect(s.targets.a.status).toBe('reported');
  expect(allowedActions(s)).toEqual(expect.arrayContaining(['prove', 'decline']));
  expect(allowedActions(s)).not.toContain('answer');
  s = act(s, 'decline');
  expect(s.current).toMatchObject({ targetId: 'c' });
  expect(s.targets.a.status).toBe('reported');
  expect(s.targets.b.status).toBe('reported');
  expect(s.evidence.at(-1)).toMatchObject({ type: 'decline', targetId: 'a' });
});
it('spotCheck offer: proving it right earns a star and moves on', () => {
  let s = act(act(policyStart('offer'), 'inventory', ['a', 'b']), 'prove');
  expect(s.current).toMatchObject({ stage: 'check', targetId: 'a', offered: true });
  expect(s.targets.a.status).toBe('reported');
  // A proof is his own: no hints, defer or help that would reopen it.
  expect(allowedActions(s)).not.toEqual(expect.arrayContaining(['hint']));
  expect(allowedActions(s)).not.toContain('help');
  s = answer(s);
  expect(s.targets.a).toMatchObject({ status: 'reported', star: true });
  expect(s.evidence.at(-1)).toMatchObject({ correct: true, star: true });
  expect(s.current).toMatchObject({ targetId: 'c' });
  expect(s.notice).toBe('star');
});
it('spotCheck offer: a missed proof reopens nothing, only withholds the star', () => {
  for (const miss of [(x) => answer(x, 'oops'), unsure]) {
    let s = act(act(policyStart(), 'inventory', ['a', 'b']), 'prove');
    s = miss(s);
    expect(s.targets.a.status).toBe('reported');
    expect(s.targets.a.star).toBeUndefined();
    expect(s.targets.a.misses ?? 0).toBe(0);
    expect(s.current).toMatchObject({ targetId: 'c' });
    expect(s.current.stage).not.toBe('check');
    expect(s.notice).toBe('proveMiss');
  }
});
it('spotCheck offer: offers once per report, not once per item', () => {
  let s = act(policyStart(), 'inventory', ['a', 'b']);
  s = act(s, 'decline');
  expect(s.current).toMatchObject({ stage: 'inventory', targetId: 'c' });
  // A report with nothing ticked offers nothing, and neither does the work after it.
  s = none(s);
  expect(s.current).toMatchObject({ stage: 'target', targetId: 'c' });
  expect(answer(s).current?.stage).not.toBe('offerCheck');
});
it('spotCheck require keeps the old spot check: a miss reopens the item', () => {
  const s = act(policyStart('require'), 'inventory', ['a', 'b']);
  expect(s.current).toMatchObject({ stage: 'check', targetId: 'a' });
  expect(s.current.offered).toBeUndefined();
  expect(s.targets.a.status).toBe('checking');
  expect(answer(s, 'oops').current).toMatchObject({ stage: 'target', targetId: 'a' });
  expect(answer(s).targets.a.status).toBe('reported');
});
it('keeps a saved check from before the policy on the old rules', () => {
  const s = act(policyStart('require'), 'inventory', ['a', 'b']);
  // A status.yml written before spotCheck: no policy, a check without `offered`.
  const { policy: _p, ...saved } = s;
  const resumed = planDay(course, saved, { day });
  expect(resumed.current).toMatchObject({ stage: 'check', targetId: 'a' });
  expect(answer(resumed, 'oops').current).toMatchObject({ stage: 'target', targetId: 'a' });
});
it('drops a stale star offer at the day boundary; the reports stay', () => {
  const s = act(policyStart(), 'inventory', ['a', 'b']);
  const next = planDay(course, s, { day: tomorrow });
  expect(next.current?.stage).not.toBe('offerCheck');
  expect(next.targets.a.status).toBe('reported');
});
it("takes the assignment's limits fresh each plan: a removed override falls back to the default", () => {
  const raised = learn(planDay(course, {}, { day, activeMinutes: 240 }));
  expect(raised.activeCapMs).toBe(240 * 60000);
  const replanned = planDay(course, raised, { day });
  expect(replanned.activeCapMs).toBe(20 * 60000);
  expect(replanned.policy.activeMinutes).toBeUndefined();
});
it('stops at a cap lowered mid-day, keeping the place', () => {
  let s = none(start());
  s = reduce(s, { type: 'hint', activeMs: 5 * 60000 });
  const place = s.current;
  const lowered = planDay(course, s, { day, activeMinutes: 5 });
  expect(lowered.current).toBeNull();
  expect(lowered.paused).toMatchObject({ targetId: place.targetId, hints: 1 });
  expect(lowered.closedBy).toBe('cap');
  const raised = planDay(course, lowered, { day, activeMinutes: 20 });
  expect(raised.current).toMatchObject({ targetId: place.targetId, hints: 1 });
  expect(raised.activeMs).toBe(5 * 60000);
});

it('keeps practice strict: a close or unchecked try there is never credit', () => {
  const s = learn(planDay(practice, {}, { day }));
  expect(s.current.stage).toBe('practice');
  const close = reduce(s, {
    type: 'answer',
    value: 'onee',
    judgment: { correct: false, mistake: 'form', close: true, by: 'model', confidence: 0.8 },
  });
  expect(close.evidence.at(-1)).toMatchObject({ correct: false, mistake: 'form' });
  expect(close.evidence.at(-1).credit).toBeUndefined();
});

// policy.grading: worksheet is the default; quiz keeps strict verdicts.
const graded = (grading, journey = [target('a', 1, { answer: '앉아도 돼요' }), target('b')]) =>
  learn(none(planDay({ ...course, journey, policy: { grading } }, {}, { day })));
const missWith = (s, value, judgment = { correct: false, mistake: 'form', by: 'model', confidence: 0.9 }) =>
  reduce(s, { type: 'answer', value, judgment });
it('quiz mode keeps strict verdicts: every miss counts, no credit for trying, and the ladder caps apply', () => {
  let s = graded({ mode: 'quiz' });
  for (let i = 0; i < 3; i++) {
    s = missWith(s, '먹어요');
    expect(s.current).toMatchObject({ stage: 'target', targetId: 'a', mistake: 'form' });
    expect(s.current.credit).toBeUndefined();
  }
  s = missWith(s, '먹어요');
  expect(s.notice).toBe('later');
  expect(s.targets.a.misses).toBe(4);
  // Close and unchecked are not credit either.
  const close = missWith(graded({ mode: 'quiz' }), '앉어도 돼요', { correct: false, mistake: 'form', close: true, by: 'model', confidence: 0.8 });
  expect(close.current).toMatchObject({ stage: 'target', mistake: 'form' });
  const unsure = missWith(graded({ mode: 'quiz' }), '앉었어요', { correct: false, mistake: 'unsure', by: 'fallback', neutral: true, confidence: null });
  expect(unsure.current).toMatchObject({ stage: 'target', mistake: 'unsure' });
  expect(unsure.targets.a.misses ?? 0).toBe(0);
});
it('reads the worksheet knobs from the policy', () => {
  // Credit on the first real try.
  expect(missWith(graded({ realTriesBeforeCredit: 1 }), '먹어요').current).toMatchObject({ stage: 'transfer', credit: 'try' });
  // Three real tries before credit.
  let s = graded({ realTriesBeforeCredit: 3 });
  s = missWith(missWith(s, '먹어요'), '자요');
  expect(s.current).toMatchObject({ stage: 'target', mistake: 'retry', realMisses: 2 });
  expect(missWith(s, '가요').current).toMatchObject({ stage: 'transfer', credit: 'try' });
  // No credit for close or unchecked: they are a real miss (a clue) or neutral.
  const close = missWith(graded({ creditClose: false }), '앉어도 돼요', { correct: false, mistake: 'form', close: true, by: 'model', confidence: 0.8 });
  expect(close.current).toMatchObject({ stage: 'target', mistake: 'retry' });
  const unsure = missWith(graded({ creditWhenUnsure: false }), '앉었어요', { correct: false, mistake: 'unsure', by: 'fallback', neutral: true, confidence: null });
  expect(unsure.current).toMatchObject({ stage: 'target', mistake: 'unsure' });
});
it("merges the assignment's grading over the course's, setting by setting", () => {
  const journey = [target('a', 1, { answer: '앉아도 돼요' })];
  const s = planDay({ ...course, journey, policy: { grading: { mode: 'quiz', creditClose: false } } }, {}, {
    day,
    grading: { mode: 'worksheet' },
  });
  expect(s.policy.grading).toEqual({ mode: 'worksheet', creditClose: false });
});

// A topic that is not Korean (or not a language) plugs in through the registry.
it('grades through the lesson\'s own topic adapter', async () => {
  const { registerTopic } = await import('./topics.mjs');
  const text = await import('./text.mjs');
  registerTopic({
    ...text,
    use: 'spelling@1',
    grade: (item, value) =>
      text.normalize(value) === text.normalize(item.answer)
        ? { correct: true }
        : { correct: false, mistake: value.length < 2 ? 'effort' : 'form' },
  });
  const journey = [target('a', 1, { answer: 'necessary', lessonId: 'w' })];
  const lessons = [{ id: 'w', adapter: { use: 'spelling@1' } }];
  let s = learn(none(planDay({ ...course, lessons, journey }, {}, { day })));
  expect(answer(s, 'Necessary').current).toMatchObject({ stage: 'transfer', text: 'necessary' });
  expect(answer(s, 'x').current).toMatchObject({ stage: 'target', mistake: 'effort' });
  s = answer(answer(s, 'neccesary'), 'nesesary');
  expect(s.current).toMatchObject({ stage: 'transfer', text: 'necessary', credit: 'try' });
  const unknown = planDay({ ...course, lessons: [{ id: 'w', adapter: { use: 'nope@1' } }], journey }, {}, { day });
  expect(() => answer(learn(none(unknown)), 'x')).toThrow(/Unsupported topic/);
});
