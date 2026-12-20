import { it, expect } from 'vitest';
import { loadCourse } from './course.mjs';
import { evaluate } from './expressions.mjs';
import { fixture } from './fixture.mjs';

it('retains printed boundaries and accepts skill-only lessons', () => {
  const data = fixture();
  delete data.lessons[1].journey;
  expect(loadCourse(data).journey[0].answer).toBe('잊어버릴까 봐');
});
it('rejects nested cross-lesson cycles', () => {
  const data = fixture();
  data.lessons[0].steps[0].requires = { any: [{ taught: 'later' }] };
  data.lessons[1].steps[0].requires = ['future'];
  expect(() => loadCourse(data)).toThrow(/cycle/);
});
it.each([
  (l) => delete l.journey[0].analogue,
  (l) => (l.adapter.use = 'korean@2'),
  (l) => (l.adapter.with = { ignoreSpaces: 1 }),
  (l) => (l.journey[0].response.with.field = 'other'),
  (l) => (l.journey[0].release = { event: 'taught', scope: 'target' }),
  (l) => (l.id = '../a'),
  (l) => (l.steps[0].requires = { completedTarget: 'missing' }),
])('rejects unsafe course edits %s', (edit) => {
  const data = fixture();
  edit(data.lessons[0]);
  expect(() => loadCourse(data)).toThrow();
});
it('evaluates only bounded exact arithmetic', () => {
  expect(evaluate('simplify(a/3 + 1/6)', { a: 1 })).toBe('1/2');
  for (const expr of ['process.exit()', '1/0', '1+'.repeat(500) + '1', 'constructor(1)'])
    expect(() => evaluate(expr)).toThrow();
});
it('requires nonempty, well-formed prerequisite predicates', () => {
  const data = fixture();
  data.lessons[1].steps[0].requires = { any: [[]] };
  expect(() => loadCourse(data)).toThrow();
});
it('does not allow arbitrary data on assisted gates', () => {
  const data = fixture();
  data.lessons[0].journey[0].release.any[0].script = 'execute()';
  expect(() => loadCourse(data)).toThrow();
});
it('detects invalid generator branches and rejects code in templates', () => {
  const data = fixture();
  const step = data.lessons[0].steps[0];
  step.generate = { vars: { n: '1..3' }, where: ['n < 4'], prompt: '{n}', answer: '1/n' };
  expect(() => loadCourse(data)).not.toThrow();
  for (const prompt of ['{require("fs")}', '{n/0}', '{bad}']) {
    step.generate.prompt = prompt;
    expect(() => loadCourse(data)).toThrow();
  }
});
it('audits required page totals against authored locations', () => {
  const data = fixture();
  data.course.coverage = { Workbook: { 22: 2 } };
  expect(() => loadCourse(data)).toThrow(/coverage/);
});
it.each([
  '잊어버릴까봐!',
  '잊어버릴까 봐。'.normalize('NFD'),
  '기억하지 못할까 봐',
  '기억하지못할까봐?',
])('rejects equivalent guided answers %s', (answer) => {
  const data = fixture();
  const t = data.lessons[0].journey[0];
  t.accept = ['기억하지 못할까 봐'];
  t.analogue.answer = answer;
  expect(() => loadCourse(data)).toThrow(/analogue/);
});
it('rejects a fresh ID replacing another part of the same page', () => {
  const data = fixture();
  const journey = data.lessons[0].journey;
  data.course.coverage = { Workbook: { 22: ['4.1', '4.2'] } };
  journey.push({ ...journey[0], id: 'fresh', location: { ...journey[0].location, part: 1 } });
  expect(() => loadCourse(data)).not.toThrow();
  journey[1].location.part = 2;
  expect(() => loadCourse(data)).toThrow(/coverage/);
});

it('allows a personal writing analogue without a canonical answer', () => {
  const data = fixture();
  const target = data.lessons[0].journey[0];
  target.transfer.with.action = 'personal';
  delete target.answer;
  expect(() => loadCourse(data)).not.toThrow();
  target.accept = [target.analogue.answer];
  expect(() => loadCourse(data)).toThrow(/analogue/);
});
it('accepts a dated mission policy and rejects anything else', () => {
  const ok = fixture();
  ok.course.policy = { missionBefore: '2026-12-19' };
  expect(loadCourse(ok).policy).toEqual({ missionBefore: '2026-12-19' });
  for (const policy of [{ missionBefore: '12/19' }, { missionBefore: '2026-02-30' }, { other: 1 }, 'x']) {
    const bad = fixture();
    bad.course.policy = policy;
    expect(() => loadCourse(bad)).toThrow(/policy/);
  }
});
it('accepts a guided-reader passage on a target and rejects a malformed one', () => {
  const data = fixture();
  const line = { ko: '편지를 읽었어요.', en: 'I read the letter.', vocab: [{ ko: '편지', en: 'letter' }] };
  data.lessons[0].journey[0].context = [line, { ko: '좋아요.', en: 'Good.' }];
  expect(loadCourse(data).journey[0].context).toHaveLength(2);
  data.lessons[0].journey[0].context = [{ ko: '편지를 읽었어요.' }];
  expect(() => loadCourse(data)).toThrow();
  data.lessons[0].journey[0].context = [{ ...line, vocab: [{ ko: '편지' }] }];
  expect(() => loadCourse(data)).toThrow();
});
it('lets a written blank be an open question, judged by meaning with its answers as examples', () => {
  const data = fixture();
  data.lessons[0].journey[0].open = true;
  expect(loadCourse(data).journey[0].open).toBe(true);
  for (const bad of ['yes', 1]) {
    const broken = fixture();
    broken.lessons[0].journey[0].open = bad;
    expect(() => loadCourse(broken)).toThrow(/open/);
  }
  // An open question needs an example answer for the judge.
  const noExample = fixture();
  noExample.lessons[0].journey[0].open = true;
  delete noExample.lessons[0].journey[0].answer;
  expect(() => loadCourse(noExample)).toThrow();
});
it('accepts a printed label on a passage line (a numbered choice) and rejects any other kind', () => {
  const data = fixture();
  data.lessons[0].journey[0].context = [{ ko: '놀아도 돼요', en: 'May I play?', label: '①' }];
  expect(loadCourse(data).journey[0].context[0].label).toBe('①');
  data.lessons[0].journey[0].context = [{ ko: '놀아도 돼요', en: 'May I play?', label: 1 }];
  expect(() => loadCourse(data)).toThrow(/context/);
});
it('accepts a missing-media policy of open or hold, and nothing else', () => {
  for (const missingMedia of ['open', 'hold']) {
    const ok = fixture();
    ok.course.policy = { missingMedia };
    expect(loadCourse(ok).policy).toEqual({ missingMedia });
  }
  const bad = fixture();
  bad.course.policy = { missingMedia: 'skip' };
  expect(() => loadCourse(bad)).toThrow(/policy/);
});
it('accepts a spot-check policy of off, offer or require, and nothing else', () => {
  for (const spotCheck of ['off', 'offer', 'require']) {
    const ok = fixture();
    ok.course.policy = { inventoryBy: 'page', spotCheck };
    expect(loadCourse(ok).policy).toEqual({ inventoryBy: 'page', spotCheck });
  }
  for (const spotCheck of ['always', true, '', null]) {
    const bad = fixture();
    bad.course.policy = { spotCheck };
    expect(() => loadCourse(bad)).toThrow(/policy/);
  }
});

it('validates the grading policy and the course wording: known keys only', () => {
  const ok = fixture();
  ok.course.policy = { grading: { mode: 'quiz', realTriesBeforeCredit: 3, creditWhenUnsure: false, creditClose: true } };
  ok.course.copy = {
    feedback: { retry: 'Almost! Try once more.' },
    correction: { try: 'Nice effort! Write:' },
    nearSlip: { batchim: 'Check the bottom letter.' },
    time: { left: '{minutes} minutes to go' },
  };
  expect(loadCourse(ok).copy.feedback.retry).toBe('Almost! Try once more.');
  for (const [policy, copy] of [
    [{ grading: { mode: 'exam' } }],
    [{ grading: { mode: 'quiz', tries: 2 } }],
    [{ grading: { realTriesBeforeCredit: 0 } }],
    [{ grading: { creditClose: 'yes' } }],
    [undefined, { feedback: { nonsense: 'x' } }],
    [undefined, { headline: { a: 'x' } }],
    [undefined, { feedback: { retry: 3 } }],
    [undefined, { feedback: { retry: '' } }],
    [undefined, { offer: 'Prove one?' }],
  ]) {
    const data = fixture();
    if (policy) data.course.policy = policy;
    if (copy) data.course.copy = copy;
    expect(() => loadCourse(data), JSON.stringify([policy, copy])).toThrow(/policy|copy/);
  }
});
