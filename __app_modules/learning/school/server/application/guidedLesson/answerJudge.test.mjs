import { it, expect, vi } from 'vitest';
import { judgeAnswer, contextOf, sentenceOf, MIN_CONFIDENCE } from './answerJudge.mjs';
import { grade } from '../../domain/guidedLesson/korean.mjs';

const step = { id: 'permission', title: 'Asking permission', rule: 'Verb + 아도/어도 돼요? asks if something is allowed.' };
const item = {
  prompt: ['이 지우개', { field: 'phrase' }, '?'],
  answer: '써도 돼요',
  accept: ['써도 돼'],
  gloss: 'May I use this eraser?',
  ask: 'Ask for permission.',
};
// A fake typed-decision model: each attempt maps to a score level, slip and confidence.
const gateway = (table) => ({
  isConfigured: () => true,
  evaluate: vi.fn(async (facts) => {
    const [level, slip, confidence = 0.9] = table[facts.attempt];
    return {
      model: 'fake',
      answers: {
        correct: { type: 'score', score: level, confidence },
        slip: { type: 'choice', choice: slip, confidence },
      },
    };
  }),
});
const judgeIt = (decision, value, logger) =>
  judgeAnswer({ decision }, { item, step, value, rules: grade(item, value) }, { logger });

it('gives the model the lesson context as data, with the blank and both sides of it', async () => {
  const decision = gateway({ '이 지우개를 써도 돼요?': [3, 'none'] });
  await judgeIt(decision, '이 지우개를 써도 돼요?');
  const [facts, questions] = decision.evaluate.mock.calls[0];
  expect(facts).toMatchObject({
    point: 'Asking permission: ' + step.rule,
    instruction: 'Ask for permission.',
    sentence: '이 지우개 ___ ?',
    meaning: 'May I use this eraser?',
    answer: '써도 돼요',
    accepted: ['써도 돼'],
    attempt: '이 지우개를 써도 돼요?',
  });
  expect(facts.answerJamo).toContain('ㅆㅓ');
  expect(questions.correct.type).toBe('score');
  expect(questions.slip.type).toBe('choice');
  // The attempt is data, never part of the instructions.
  expect(JSON.stringify(questions)).not.toContain('이 지우개를');
  expect(sentenceOf(['안', { field: 'v' }, '돼요'])).toBe('안 ___ 돼요');
  expect(contextOf({ item: { prompt: 'x', answer: 'y' } })).toMatchObject({ point: null, accepted: [] });
});

it('accepts a whole sentence that holds the answer', async () => {
  const v = await judgeIt(gateway({ '이 지우개를 써도 돼요?': [3, 'none'] }), '이 지우개를 써도 돼요?');
  expect(v).toMatchObject({ correct: true, by: 'model', confidence: 0.9 });
  expect(v.slip).toBeUndefined();
});

it('marks a negated copy of the answer wrong', async () => {
  const v = await judgeIt(gateway({ '써도 돼요 안 써도 돼요': [0, 'different'] }), '써도 돼요 안 써도 돼요');
  expect(v).toMatchObject({ correct: false, mistake: 'form', by: 'model' });
});

it('counts a 받침 slip as right, keeping the slip for the correction', async () => {
  const v = await judgeIt(gateway({ '써도 돼어요': [2, 'batchim'] }), '써도 돼어요');
  expect(v).toMatchObject({ correct: true, slip: 'batchim', by: 'model' });
});

it('calls the wrong grammar for the point a form mistake', async () => {
  const v = await judgeIt(gateway({ '써서 돼요': [1, 'form'] }), '써서 돼요');
  expect(v).toMatchObject({ correct: false, mistake: 'form', slip: 'form', by: 'model' });
});

it('passes several guesses to the model, which decides', async () => {
  const decision = gateway({ '써도 돼요 써서 돼요 쓰면 돼요': [0, 'different'] });
  const v = await judgeIt(decision, '써도 돼요 써서 돼요 쓰면 돼요');
  expect(decision.evaluate).toHaveBeenCalledOnce();
  expect(v.correct).toBe(false);
});

it('lets the rules decide, neutrally, when the model is unsure or contradicts itself', async () => {
  const low = await judgeIt(gateway({ '써도 되요': [3, 'none', MIN_CONFIDENCE - 0.1] }), '써도 되요');
  expect(low).toMatchObject({ correct: false, mistake: 'unsure', by: 'rules', neutral: true });
  const contra = await judgeIt(gateway({ '써도 되요': [3, 'different'] }), '써도 되요');
  expect(contra).toMatchObject({ correct: false, mistake: 'unsure', by: 'rules', neutral: true });
});

it('falls back to the rules when the model throws, and logs both verdicts', async () => {
  const logger = { info: vi.fn(), warn: vi.fn() };
  const decision = { isConfigured: () => true, evaluate: vi.fn(async () => { throw Error('timeout'); }) };
  const v = await judgeIt(decision, '써도 되요', logger);
  expect(v).toMatchObject({ correct: false, by: 'fallback', neutral: true });
  expect(logger.warn).toHaveBeenCalledWith(
    'school.guided-lesson.judge-fallback',
    expect.objectContaining({ attempt: '써도 되요', error: 'timeout' }),
  );
  const ok = { info: vi.fn() };
  await judgeIt(gateway({ '써도 되요': [2, 'spelling'] }), '써도 되요', ok);
  expect(ok.info).toHaveBeenCalledWith(
    'school.guided-lesson.judge',
    expect.objectContaining({ attempt: '써도 되요', rules: expect.stringMatching(/^(near|form)$/), confidence: 0.9, by: 'model' }),
  );
});

it('uses the rules with no model, and never asks about a certain verdict', async () => {
  expect(await judgeIt(null, '써도 되요')).toMatchObject({ correct: false, by: 'rules' });
  const decision = gateway({});
  expect(await judgeIt(decision, '써도 돼요')).toBeNull();
  expect(await judgeIt(decision, '써도돼요')).toBeNull();
  expect(decision.evaluate).not.toHaveBeenCalled();
});

it('survives a logger that throws', async () => {
  const logger = { info: () => { throw Error('log down'); } };
  const v = await judgeIt(gateway({ '써도 되요': [2, 'spelling'] }), '써도 되요', logger);
  expect(v.correct).toBe(true);
});

it('gives up on a model that never answers and lets the rules decide, neutrally', async () => {
  vi.useFakeTimers();
  try {
    const decision = { isConfigured: () => true, evaluate: vi.fn(() => new Promise(() => {})) };
    const pending = judgeIt(decision, '써도 되요');
    await vi.advanceTimersByTimeAsync(3500);
    expect(await pending).toMatchObject({ correct: false, by: 'fallback', neutral: true });
  } finally {
    vi.useRealTimers();
  }
});

it('accepts a fully right attempt the model tags as the whole sentence or with the printed words', async () => {
  for (const slip of ['sentence', 'printed-suffix']) {
    const v = await judgeIt(gateway({ '이 지우개를 써도 돼요?': [3, slip] }), '이 지우개를 써도 돼요?');
    expect(v).toMatchObject({ correct: true, by: 'model' });
  }
  const failed = await judgeIt(gateway({ '이 지우개를 써도 돼요?': [0, 'sentence'] }), '이 지우개를 써도 돼요?');
  expect(failed).toMatchObject({ correct: false, mistake: 'unsure', neutral: true });
});

it('names a spelling slip when the model says right-with-slips but no slip kind', async () => {
  const v = await judgeIt(gateway({ '써도 되요': [2, 'none'] }), '써도 되요');
  expect(v).toMatchObject({ correct: true, slip: 'spelling', by: 'model' });
});

const openItem = {
  open: true,
  prompt: ['가: 어느 동그라미가 더 커 보여요? 나:', { field: 'phrase' }],
  answer: '왼쪽이 더 큰 것 같아요',
  accept: ['오른쪽이 더 큰 것 같아요'],
  gloss: 'Which circle is bigger? Answer with a guess.',
  ask: 'Which looks bigger to you? Write your guess with 것 같아요.',
};
const guessStep = { id: 'geot-gatda', title: 'Guessing', rule: 'Verb + (으)ㄴ 것 같아요 says what you think.' };

it('judges an open question by the point and the question, with the printed answers only as examples', async () => {
  const typed = '노란 동그라미가 더 커 보이는 것 같아요';
  const decision = gateway({ [typed]: [3, 'none'] });
  const v = await judgeAnswer(
    { decision },
    { item: openItem, step: guessStep, value: typed, rules: grade(openItem, typed) },
  );
  expect(v).toMatchObject({ correct: true, by: 'model', mistake: null });
  const [facts, questions] = decision.evaluate.mock.calls[0];
  expect(facts).toMatchObject({
    open: true,
    examples: ['왼쪽이 더 큰 것 같아요', '오른쪽이 더 큰 것 같아요'],
    instruction: openItem.ask,
    point: 'Guessing: ' + guessStep.rule,
    attempt: typed,
  });
  expect(facts).not.toHaveProperty('answer');
  expect(facts).not.toHaveProperty('accepted');
  expect(facts).not.toHaveProperty('answerJamo');
  // Open instructions, and still no data in them.
  const text = JSON.stringify(questions);
  expect(text).toContain('own words');
  expect(text).not.toContain('노란');
  expect(text).not.toContain('왼쪽이');
  expect(questions.correct.type).toBe('score');
});

it('marks an open answer that skips the point wrong', async () => {
  const typed = '노란 동그라미가 더 커요';
  const v = await judgeAnswer(
    { decision: gateway({ [typed]: [1, 'form'] }) },
    { item: openItem, step: guessStep, value: typed, rules: grade(openItem, typed) },
  );
  expect(v).toMatchObject({ correct: false, mistake: 'form', by: 'model' });
});

it('leaves an open guess neutral when there is no model to judge it', async () => {
  const typed = '노란 동그라미가 더 커 보이는 것 같아요';
  const v = await judgeAnswer({}, { item: openItem, value: typed, rules: grade(openItem, typed) });
  expect(v).toMatchObject({ correct: false, mistake: 'unsure', neutral: true, by: 'rules' });
});

it('keeps a closed item exactly as before: answer and accepted, closed instructions', async () => {
  const decision = gateway({ '써도 되요': [2, 'spelling'] });
  const v = await judgeIt(decision, '써도 되요');
  expect(v).toMatchObject({ correct: true, slip: 'spelling', by: 'model' });
  const [facts, questions] = decision.evaluate.mock.calls[0];
  expect(facts).toMatchObject({ answer: '써도 돼요', accepted: ['써도 돼'] });
  expect(facts).not.toHaveProperty('open');
  expect(facts).not.toHaveProperty('examples');
  expect(JSON.stringify(questions)).not.toContain('own words');
});
