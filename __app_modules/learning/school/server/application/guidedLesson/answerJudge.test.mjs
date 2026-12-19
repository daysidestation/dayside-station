import { it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { load, JSON_SCHEMA } from 'js-yaml';
import { judgeAnswer as judgeWith, factsOf, sentenceOf } from './answerJudge.mjs';
import { validateJudgeProfile, validateTopicText } from '../../domain/guidedLesson/judgeProfile.mjs';
import { korean as koreanCode } from '../../domain/guidedLesson/korean.mjs';
import { seedConfig } from '../../../cli/guidedLesson.mjs';

// The Korean adapter with its words from config (seeds/guided-topics/korean.yml).
const korean = { ...koreanCode, ...validateTopicText(seedConfig.topic('korean'), 'korean@1') };

// The shipped seed profiles (config), with the Korean topic adapter.
const seed = (id) =>
  validateJudgeProfile(
    load(readFileSync(new URL(`../../../seeds/judge-profiles/${id}.yml`, import.meta.url), 'utf8'), { schema: JSON_SCHEMA }),
    id,
  );
const closedProfile = seed('language-closed');
const openProfile = seed('language-open');
const judgeAnswer = (context, input, options) =>
  judgeWith(context, { profile: input.item?.open ? openProfile : closedProfile, topic: korean, ...input }, options);
const MIN_CONFIDENCE = 0.4;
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
  expect(facts.answerSpelling).toContain('ㅆㅓ');
  // The language and its notes come from the topic adapter, as data.
  expect(facts).toMatchObject({ language: 'Korean', languageNotes: korean.notes });
  expect(questions.correct.type).toBe('score');
  expect(questions.slip.type).toBe('choice');
  // The attempt is data, never part of the instructions.
  expect(JSON.stringify(questions)).not.toContain('이 지우개를');
  expect(sentenceOf(['안', { field: 'v' }, '돼요'])).toBe('안 ___ 돼요');
  expect(factsOf({ item: { prompt: 'x', answer: 'y' } })).toMatchObject({ point: null, accepted: [], language: null });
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

// A fake model for open items: each attempt maps to [answers, pattern, grammar] probabilities.
const openGateway = (table) => ({
  isConfigured: () => true,
  evaluate: vi.fn(async (facts) => {
    const [answers, pattern, grammar, effort] = table[facts.attempt];
    return {
      model: 'fake',
      answers: {
        answers: { type: 'yesNo', probability: answers },
        pattern: { type: 'yesNo', probability: pattern },
        grammar: { type: 'yesNo', probability: grammar },
        ...(effort === undefined ? {} : { effort: { type: 'yesNo', probability: effort } }),
      },
    };
  }),
});
const judgeOpen = (row, logger) => {
  const [typed] = row;
  const decision = openGateway({ [typed]: row.slice(1) });
  return judgeAnswer(
    { decision },
    { item: openItem, step: guessStep, value: typed, rules: grade(openItem, typed) },
    { logger },
  ).then((v) => ({ v, decision }));
};

it('asks the model three yes/no questions about an open answer, with the examples and rule as data', async () => {
  const typed = '노란 동그라미가 더 커 보이는 것 같아요';
  const logger = { info: vi.fn(), warn: vi.fn() };
  const { decision } = await judgeOpen([typed, 0.83, 0.97, 0.43], logger);
  const [facts, questions] = decision.evaluate.mock.calls[0];
  expect(facts).toMatchObject({
    open: true,
    examples: ['왼쪽이 더 큰 것 같아요', '오른쪽이 더 큰 것 같아요'],
    instruction: openItem.ask,
    point: 'Guessing: ' + guessStep.rule,
    rule: guessStep.rule,
    attempt: typed,
  });
  for (const key of ['answer', 'accepted', 'answerSpelling']) expect(facts).not.toHaveProperty(key);
  expect(facts.language).toBe('Korean');
  expect(Object.keys(questions)).toEqual(['answers', 'pattern', 'grammar', 'effort']);
  for (const q of Object.values(questions)) expect(q.type).toBe('yesNo');
  // No data in the instructions.
  const text = JSON.stringify(questions);
  for (const data of ['노란', '왼쪽이', '것 같아요', 'Guessing']) expect(text).not.toContain(data);
  // All three probabilities are logged.
  expect(logger.info).toHaveBeenCalledWith(
    'school.guided-lesson.judge',
    expect.objectContaining({ open: true, answers: 0.83, pattern: 0.97, grammar: 0.43, correct: false, close: true }),
  );
});

// The live probe's rows (2026-12-18), plus the edges of each band. The judge
// reports; the engine's worksheet rule turns `close` into credit for trying.
it.each([
  // all three strong: right, his own sentence
  ['왼쪽이 더 큰거 같아요', 0.95, 0.98, 0.71, { correct: true, mistake: null }],
  ['딱 맞는 답', 0.6, 0.6, 0.6, { correct: true, mistake: null }],
  // on the question, with the pattern, but the word before it doubtful: close
  ['노란 동그라미가 더 커 보이는 것 같아요', 0.83, 0.97, 0.43, { correct: false, close: true }],
  ['왼쪽이 더 크는 것 같아요', 0.9, 0.98, 0.04, { correct: false, close: true }],
  ['반쯤 답', 0.5, 0.9, 0.9, { correct: false, close: true }],
  ['패턴 반쯤', 0.9, 0.45, 0.9, { correct: false, close: true }],
  // off the question, or no pattern: clearly wrong
  ['커요', 0.07, 0.04, 0.07, { correct: false, mistake: 'shape' }],
  ['오른쪽이 더 커요', 0.87, 0.03, 0.17, { correct: false, mistake: 'shape' }],
  ['토끼인 것 같아요', 0.07, 0.97, 0.34, { correct: false, mistake: 'shape' }],
  // not a real try at all
  ['갸댜먀갸댜', 0.1, 0.1, 0.1, 0.05, { correct: false, mistake: 'effort' }],
])('judges the open answer %s', async (...row) => {
  const expected = row.pop();
  const { v } = await judgeOpen(row);
  expect(v).toMatchObject({ by: 'model', ...expected });
  if (!expected.close) expect(v.close).toBeUndefined();
});

it('falls back, neutrally, when the model leaves out an open question', async () => {
  const decision = {
    isConfigured: () => true,
    evaluate: vi.fn(async () => ({ answers: { answers: { probability: 0.9 }, pattern: { probability: 0.9 } } })),
  };
  const typed = '왼쪽이 더 큰거 같아요';
  const v = await judgeAnswer({ decision }, { item: openItem, step: guessStep, value: typed, rules: grade(openItem, typed) });
  expect(v).toMatchObject({ correct: false, mistake: 'unsure', neutral: true, by: 'fallback' });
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
  for (const key of ['open', 'examples', 'rule']) expect(facts).not.toHaveProperty(key);
  expect(Object.keys(questions)).toEqual(['correct', 'slip', 'effort']);
});

it('counts the answer plus the printed words as right, and never as a counted miss', async () => {
  const typed = '이 지우개 써도 돼요요';
  const right = await judgeIt(gateway({ [typed]: [3, 'printed-suffix'] }), typed);
  expect(right).toMatchObject({ correct: true, slip: 'printed-suffix', by: 'model' });
  // A failing score with that slip contradicts itself: neutral, not a miss.
  const torn = await judgeIt(gateway({ [typed]: [0, 'printed-suffix'] }), typed);
  expect(torn).toMatchObject({ correct: false, mistake: 'unsure', neutral: true });
});

it('marks a partly right closed attempt as close, and junk as no real try', async () => {
  const partly = await judgeIt(gateway({ '써서 돼요': [1, 'form'] }), '써서 돼요');
  expect(partly).toMatchObject({ correct: false, mistake: 'form', close: true, by: 'model' });
  const wrong = await judgeIt(gateway({ '먹어요': [0, 'different'] }), '먹어요');
  expect(wrong).toMatchObject({ correct: false, mistake: 'form', by: 'model' });
  expect(wrong.close).toBeUndefined();
  // An effort answer below the floor outweighs a failing score.
  const junkGateway = {
    isConfigured: () => true,
    evaluate: vi.fn(async () => ({
      answers: {
        correct: { type: 'score', score: 0, confidence: 0.9 },
        slip: { type: 'choice', choice: 'different', confidence: 0.9 },
        effort: { type: 'yesNo', probability: 0.1 },
      },
    })),
  };
  expect(await judgeIt(junkGateway, '갸댜먀갸')).toMatchObject({ correct: false, mistake: 'effort', by: 'model' });
});

it('judges a topic that is not a language with its own profile, and nothing Korean reaches the model', async () => {
  const topic = { use: 'arithmetic@1' };
  const profile = validateJudgeProfile(
    {
      schema: 'school.judge-profile/v1',
      id: 'arithmetic',
      adapter: 'arithmetic@1',
      facts: ['instruction', 'answer', 'attempt'],
      questions: [
        { id: 'same', type: 'yesNo', instructions: 'Is `attempt` the same quantity as `answer`?' },
        { id: 'tried', type: 'yesNo', required: false, instructions: 'Is `attempt` a real try at a number?' },
      ],
      verdict: {
        rules: [
          { when: { tried: { below: 0.2 } }, then: { outcome: 'effort' } },
          { when: { same: { atLeast: 0.7 } }, then: { outcome: 'right' } },
          { when: { same: { atLeast: 0.4 } }, then: { outcome: 'close', mistake: 'form' } },
          { then: { outcome: 'miss', mistake: 'form' } },
        ],
      },
    },
    'arithmetic',
  );
  const decision = {
    isConfigured: () => true,
    evaluate: vi.fn(async (facts) => ({
      answers: { same: { probability: facts.attempt === 'one half' ? 0.95 : 0.1 }, tried: { probability: 0.9 } },
    })),
  };
  const item = { answer: '1/2', ask: 'Write the fraction.', prompt: [{ field: 'v' }] };
  const rules = { correct: false, mistake: 'form', provisional: true };
  const right = await judgeWith({ decision }, { item, value: 'one half', rules, profile, topic });
  expect(right).toMatchObject({ correct: true, by: 'model' });
  const wrong = await judgeWith({ decision }, { item, value: '3/4', rules, profile, topic });
  expect(wrong).toMatchObject({ correct: false, mistake: 'form', by: 'model' });
  const [facts, questions] = decision.evaluate.mock.calls[0];
  expect(facts).toEqual({ instruction: 'Write the fraction.', answer: '1/2', attempt: 'one half' });
  expect(JSON.stringify([facts, questions])).not.toMatch(/[가-힣ㄱ-ㅎ]|Korean|Hangul|받침|jamo/i);
});
