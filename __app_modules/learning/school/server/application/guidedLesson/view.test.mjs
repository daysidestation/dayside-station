import { it, expect } from 'vitest';
import { planDay, reduce } from '../../domain/guidedLesson/engine.mjs';
import { feedbackFor, project } from './view.mjs';
import { DEFAULT_COPY } from './copy.mjs';
import { validateTopicText } from '../../domain/guidedLesson/judgeProfile.mjs';
import { seedConfig } from '../../../cli/guidedLesson.mjs';

const FEEDBACK = DEFAULT_COPY.feedback;
const CORRECTION = DEFAULT_COPY.correction;
const OPEN_UNSURE = DEFAULT_COPY.feedback.openUnsure;

const day = '2026-12-17';
const step = {
  id: 'permission',
  lessonId: 'l',
  title: 'Asking permission',
  rule: 'Verb + 아도/어도 돼요? asks if something is allowed.',
  explain: 'Use this to ask if you may do something.',
  examples: [
    { ko: '여기서 수영해도 돼요?', gloss: 'Can we swim here?' },
    { ko: '풀렸어요 예문', gloss: 'Reveals the printed answer' },
  ],
  items: [
    {
      id: 'help',
      prompt: '내가 도와줄 ___ 같이 하자.',
      gloss: "I'll help you, so let's do it together.",
      answer: '테니까',
      decoys: ['는데'],
    },
  ],
};
const target = {
  id: 'wb17-1-1',
  lessonId: 'l',
  skill: 'permission',
  location: { book: 'Workbook', page: 17, exercise: 1, part: 2 },
  prompt: ['우진이가 준 편지를 읽고 화가', { field: 'phrase' }, '.'],
  response: { use: 'typed@1', with: { field: 'phrase' } },
  transfer: { use: 'paper@1', with: { action: 'write' } },
  release: { event: 'correct' },
  answer: '풀렸어요',
};
const lessons = [{ id: 'l', adapter: { use: 'korean@1' } }];
// The Korean topic's words come from config, as a course read from the catalog has them.
const topicText = { 'korean@1': validateTopicText(seedConfig.topic('korean'), 'korean@1') };
const view = (course, progress) => {
  const safety = {};
  return project(
    { status: { sittingId: 's', revision: 1, target: 't', progress }, safety },
    { topicText, ...course },
    { safety, getSpokenClip: {} },
  );
};

it('teaches on its own screen with only safe examples, each with its own voice clips', () => {
  const course = { lessons, steps: [step], journey: [target] };
  const state = planDay(course, {}, { day });
  const { view: v, segments } = view(course, state);
  expect(v.stage).toBe('teach');
  expect(v.allowed).toEqual(['continue', 'pageDone', 'goto', 'play']);
  expect(v.teach).toEqual({
    skill: 'permission',
    title: 'Asking permission',
    rule: step.rule,
    explain: step.explain,
    examples: [{ ko: '여기서 수영해도 돼요?', gloss: 'Can we swim here?' }],
    next: { book: 'Workbook', page: 17, exercise: 1, part: 2, action: 'write' },
  });
  expect(JSON.stringify(v)).not.toContain('풀렸어요');
  expect(v.audio.filter((a) => a.example === 0).map((a) => a.lang)).toEqual(['en', 'ko']);
  const narrated = v.audio.flatMap((a, i) => (a.narrate ? [segments[i].text] : []));
  expect(narrated).toEqual([
    step.explain,
    '여기서 수영해도 돼요?',
    'Then open your Workbook page 17, exercise 1.',
  ]);
});

it('reads the practice question on screen, never the step example', () => {
  const course = { lessons, steps: [step], journey: [] };
  const state = reduce(planDay(course, {}, { day }), { type: 'continue' });
  const { view: v, segments } = view(course, state);
  expect(v.stage).toBe('practice');
  const texts = segments.map((x) => x.text);
  expect(texts).toEqual(["I'll help you, so let's do it together.", '내가 도와줄 … 같이 하자.']);
  expect(texts.join()).not.toContain('수영');
  expect(v.audio.map((a) => a.label)).toEqual(['Hear it in English', 'Hear the question']);
});

it('tells the learner where in the workbook to write and reads the printed words', () => {
  const course = { lessons, steps: [step], journey: [target] };
  let state = reduce(planDay(course, {}, { day }), { type: 'continue' });
  state = reduce(state, { type: 'inventory', value: [] });
  const { view: v, segments } = view(course, state);
  expect(v.stage).toBe('target');
  expect(v.location).toEqual({ book: 'Workbook', page: 17, exercise: 1, part: 2 });
  expect(segments.map((x) => x.text)).toEqual([
    'Workbook page 17, exercise 1, question (2). Fill in the blank.',
    '우진이가 준 편지를 읽고 화가 … .',
  ]);
});

it('reads the place, the ask and the clip names from the copy, so a course can change them', () => {
  const course = {
    lessons,
    steps: [step],
    journey: [target],
    copy: {
      labels: { place: '{book}, p. {page}, ex. {exercise}', placePart: ' ({part})' },
      asks: { write: 'Write the missing words.' },
      audio: { where: 'Where to write', question: 'Read it to me' },
    },
  };
  let state = reduce(planDay(course, {}, { day }), { type: 'continue' });
  state = reduce(state, { type: 'inventory', value: [] });
  const { view: v, segments } = view(course, state);
  expect(segments[0].text).toBe('Workbook, p. 17, ex. 1 (2). Write the missing words.');
  expect(v.audio.map((a) => a.label)).toEqual(['Where to write', 'Read it to me']);
});

it('walks a passage line by line before the question and says what inventory asks', () => {
  const passage = {
    ...target,
    context: [
      { ko: '우진이가 편지를 줬어요.', en: 'Woojin gave me a letter.', vocab: [{ ko: '편지', en: 'letter' }] },
      { ko: '화가 풀렸어요.', en: 'My anger went away.' },
    ],
  };
  const course = { lessons, steps: [step], journey: [passage, { ...target, id: 'two', location: { ...target.location, part: 3 } }] };
  let state = reduce(planDay(course, {}, { day }), { type: 'continue' });
  const inv = view(course, state).view;
  expect(inv.question).toBe('Which questions on Workbook p.17 have you already written in your book?');
  expect(inv.pages).toEqual([
    { lessonId: 'l', lesson: '', book: 'Workbook', page: 17, done: 0, total: 2, current: true },
  ]);
  state = reduce(state, { type: 'inventory', value: [] });
  const { view: v, segments } = view(course, state);
  // Printed lines are on the page in front of him: every one shows, even one
  // that holds an answer (owner ruling 2026-12-18).
  expect(v.context).toEqual([
    { ko: '우진이가 편지를 줬어요.', en: 'Woojin gave me a letter.', vocab: [{ ko: '편지', en: 'letter' }] },
    { ko: '화가 풀렸어요.', en: 'My anger went away.' },
  ]);
  const narrated = v.audio.flatMap((a, i) => (a.narrate ? [segments[i].lang + ':' + segments[i].text] : []));
  expect(narrated).toEqual([
    'en:Workbook page 17, exercise 1, question (2). Fill in the blank.',
    'ko:우진이가 편지를 줬어요.',
    'en:Woojin gave me a letter.',
    'ko:화가 풀렸어요.',
    'en:My anger went away.',
    'ko:우진이가 준 편지를 읽고 화가 … .',
  ]);
  expect(v.audio.filter((a) => a.line === 0).map((a) => a.lang)).toEqual(['ko', 'en']);
});

it('shows every printed line, word boxes and choice lists included, with their printed labels', () => {
  const other = { ...target, id: 'wb17-1-3', location: { ...target.location, part: 3 }, answer: '놀아도 돼요' };
  const box = {
    ...target,
    context: [
      { ko: '풀렸어요, 났어요, 들었어요', en: 'Word box: three choices', options: true },
      { ko: '풀렸어요', en: 'Only the answer', options: true },
      { ko: '화가 풀렸어요.', en: 'Gives it away' },
      // A choice that is another open blank's answer, numbered as printed.
      { ko: '놀아도 돼요', en: 'May I play?', label: '①', vocab: [{ ko: '놀아도 돼요', en: 'leaks the other answer' }, { ko: '놀다', en: 'to play' }] },
      { ko: '맞으면 O, 틀리면 X 하세요.', en: 'Mark O if right, X if wrong.' },
    ],
  };
  const course = { lessons, steps: [step], journey: [box, other] };
  let state = reduce(planDay(course, {}, { day }), { type: 'continue' });
  state = reduce(state, { type: 'inventory', value: [] });
  const { context } = view(course, state).view;
  expect(context.map((l) => l.en)).toEqual([
    'Word box: three choices',
    'Only the answer',
    'Gives it away',
    'May I play?',
    'Mark O if right, X if wrong.',
  ]);
  expect(context[3].label).toBe('①');
  // The tutor's own word list is not printed: it still never gives an answer away.
  expect(context[3].vocab).toEqual([{ ko: '놀다', en: 'to play' }]);
});

it('says the audio is missing, and where to write, instead of a play button', () => {
  const heard = { ...target, media: 'track-9' };
  const course = { lessons, steps: [step], journey: [heard] };
  let state = reduce(planDay(course, {}, { day }), { type: 'continue' });
  state = reduce(state, { type: 'inventory', value: [] });
  const { view: v } = view(course, state);
  expect(v.location).toEqual(target.location);
  expect(v.audioMissing).toEqual({ track: '9', note: DEFAULT_COPY.media.missing.replace('{track}', '9') });
  expect(v.audio.some((a) => a.lang === 'source')).toBe(false);
  expect(v.allowed).toEqual(expect.arrayContaining(['answer', 'pageDone']));
  // With the track on the tablet, the recording plays and no note shows.
  const { view: w } = view(course, { ...state, media: ['track-9'] });
  expect(w.audioMissing).toBeUndefined();
  expect(w.audio.some((a) => a.lang === 'source')).toBe(true);
});

it('gives the English for the text to write in the book', () => {
  const glossed = {
    ...target,
    gloss: 'I read the letter, and my anger ___ (went away).',
    context: [
      { ko: '어제 화가 났어요.', en: 'Yesterday I got angry.' },
      { ko: '우진이가 준 편지를 읽고 화가 ___.', en: 'I read the letter Woojin gave me, and my anger went away.' },
    ],
  };
  const course = { lessons, steps: [step], journey: [glossed] };
  let state = reduce(planDay(course, {}, { day }), { type: 'continue' });
  state = reduce(reduce(state, { type: 'inventory', value: [] }), { type: 'answer', value: '풀렸어요' });
  const { view: v } = view(course, state);
  expect(v.text).toBe('풀렸어요');
  expect(v.textEnglish).toEqual([
    'I read the letter Woojin gave me, and my anger went away.',
    'I read the letter, and my anger ___ (went away).',
  ]);
});

it('lists every printed question on the page for the "already filled in" checklist, without answers', () => {
  const other = { ...target, id: 'wb17-1-3', location: { ...target.location, part: 3 }, ask: 'Write it in the orange note.' };
  const course = { lessons, steps: [step], journey: [target, other] };
  const state = planDay(course, {}, { day });
  const { view: v } = view(course, state);
  expect(v.pageItems.map((i) => i.label)).toEqual(['Exercise 1 · Question (2)', 'Exercise 1 · Question (3)']);
  expect(v.pageItems[1]).toMatchObject({ id: 'wb17-1-3', about: 'Write it in the orange note.', done: false });
  expect(JSON.stringify(v.pageItems)).not.toContain('풀렸어요');
});

it('letters the blanks of one printed question so the page grid never repeats a number', () => {
  const at = (id, part) => ({ ...target, id, location: { ...target.location, part } });
  const course = { lessons, steps: [step], journey: [at('a', 1), at('b1', 2), at('b2', 2), at('b3', 2), at('c', 3)] };
  const state = reduce(planDay(course, {}, { day }), { type: 'continue' });
  const inv = view(course, state).view;
  expect(inv.items.map((i) => i.part)).toEqual(['1', '2a', '2b', '2c', '3']);
  expect(inv.pageItems.map((i) => i.part)).toEqual(['1', '2a', '2b', '2c', '3']);
});

it('ends the hints with the printed answer on the third ask', () => {
  const course = { lessons, steps: [step], journey: [target] };
  let s = reduce(planDay(course, {}, { day }), { type: 'continue' });
  if (s.current.stage === 'inventory') s = reduce(s, { type: 'inventory', value: [] });
  s = reduce(s, { type: 'hint' });
  s = reduce(s, { type: 'hint' });
  expect(view(course, s).view.reveal).toBeUndefined();
  s = reduce(s, { type: 'hint' });
  expect(view(course, s).view.reveal).toBe('풀렸어요');
});

it('counts hints per stage, so hints spent before teaching never reveal a later answer', () => {
  const withCheck = { ...step, checkpoint: { prompt: 'Which?', answer: 'worry', decoys: ['busy'] } };
  const t = { ...target, analogue: { prompt: 'Other', answer: '괜찮아요' } };
  const course = { lessons, steps: [withCheck], journey: [t] };
  let s = reduce(planDay(course, {}, { day }), { type: 'continue' });
  if (s.current.stage === 'inventory') s = reduce(s, { type: 'inventory', value: [] });
  s = reduce(s, { type: 'hint' });
  s = reduce(s, { type: 'hint' });
  s = reduce(s, { type: 'teach' });
  expect(s.current.stage).toBe('checkpoint');
  s = reduce(s, { type: 'answer', value: 'worry' });
  expect(s.current.stage).toBe('guided');
  expect(view(course, s).view.reveal).toBeUndefined();
  s = reduce(s, { type: 'answer', value: '괜찮아요' });
  expect(s.current.stage).toBe('target');
  expect(s.current.hints).toBe(3);
  expect(view(course, s).view.reveal).toBeUndefined();
});

const guidedAfterHints = (journey) => {
  const withCheck = { ...step, checkpoint: { prompt: 'Which?', answer: 'worry', decoys: ['busy'] } };
  const course = { lessons, steps: [withCheck], journey };
  let s = reduce(planDay(course, {}, { day }), { type: 'continue' });
  if (s.current.stage === 'inventory') s = reduce(s, { type: 'inventory', value: [] });
  s = reduce(reduce(s, { type: 'teach' }), { type: 'answer', value: 'worry' });
  for (let i = 0; i < 3; i++) s = reduce(s, { type: 'hint' });
  return view(course, s).view;
};
it('reveals the guided example answer only when no open target uses it', () => {
  const t = { ...target, analogue: { prompt: 'Other', answer: '괜찮아요' } };
  const v = guidedAfterHints([t]);
  expect(v.stage).toBe('guided');
  expect(v.reveal).toBe('괜찮아요');
  const other = { ...target, id: 'wb17-1-3', location: { ...target.location, part: 3 }, answer: '괜찮아요' };
  expect(guidedAfterHints([t, other]).reveal).toBeUndefined();
});

it('shows the printed spelling as a correction when he was right with a slip', () => {
  const course = { lessons, steps: [step], journey: [target] };
  let s = reduce(planDay(course, {}, { day }), { type: 'continue' });
  if (s.current.stage === 'inventory') s = reduce(s, { type: 'inventory', value: [] });
  s = reduce(s, {
    type: 'answer',
    value: '풀렷어요',
    judgment: { correct: true, slip: 'batchim', by: 'model', confidence: 0.9 },
  });
  const v = view(course, s).view;
  expect(v.stage).toBe('transfer');
  expect(v.correction).toBe('풀렸어요');
});

it('shows a correction when the model accepts a misspelling with no slip named', () => {
  const course = { lessons, steps: [step], journey: [target] };
  let s = reduce(planDay(course, {}, { day }), { type: 'continue' });
  if (s.current.stage === 'inventory') s = reduce(s, { type: 'inventory', value: [] });
  s = reduce(s, { type: 'answer', value: '풀렷어요', judgment: { correct: true, slip: 'none', by: 'model', confidence: 0.9 } });
  expect(view(course, s).view).toMatchObject({ stage: 'transfer', text: '풀렸어요', correction: '풀렸어요' });
});

it('says why an answer missed, in words a child reads', () => {
  const course = { lessons, steps: [step], journey: [target] };
  let s = reduce(planDay(course, {}, { day }), { type: 'continue' });
  if (s.current.stage === 'inventory') s = reduce(s, { type: 'inventory', value: [] });
  const said = (mistake, extra = {}) =>
    view(course, { ...s, current: { ...s.current, mistake, ...extra } }).view.feedback;
  // Nothing calls answer + printed words a miss any more; an old saved one reads generically.
  expect(said('printed')).toBe('Take another look at the sentence, then try again, or tap Why?');
  expect(said('near')).toBe('Very close. Check the spelling of the word.');
  expect(said('form')).toBe(
    'Not this one. Look at the words right before and after the blank, then try again, or tap Why?',
  );
  expect(said('unsure')).toBe("I couldn't check that one. Type just the words for the blank.");
  expect(said('empty')).toBe('Type your answer first.');
  expect(said('personal')).toBe('Write it in Korean, even a few words.');
  expect(said('recount')).toBe('Count again, then type the number.');
  expect(said('number')).toBe('Type the number you counted.');
  expect(said('shape')).toBe('Use the pattern from the lesson to finish your sentence.');
  expect(said('near', { slip: 'batchim' })).toBe('Very close. Check the bottom letter (받침).');
  expect(said('near', { slip: 'different' })).toBe(said('form'));
  expect(said('form', { slip: 'different' })).toBe(said('form'));
  expect(said(undefined)).toBeUndefined();
  expect(said('near', { stage: 'check' })).toBe(said('near'));
  for (const stage of ['guided', 'practice'])
    expect(feedbackFor({ stage, mistake: 'near' })).toBe(said('near'));
  expect(feedbackFor({ stage: 'transfer', mistake: 'near' })).toBeUndefined();
  // A wrong checkpoint choice still says why.
  expect(feedbackFor({ stage: 'checkpoint', mistake: 'form' })).toBe(said('form'));
});

it('names the judge slip on a miss in the feedback', () => {
  const course = { lessons, steps: [step], journey: [target] };
  let s = reduce(planDay(course, {}, { day }), { type: 'continue' });
  if (s.current.stage === 'inventory') s = reduce(s, { type: 'inventory', value: [] });
  s = reduce(s, {
    type: 'answer',
    value: '나갔어요',
    judgment: { correct: false, mistake: 'form', slip: 'different', by: 'model', confidence: 0.9 },
  });
  // A worksheet: a clearly wrong real try gets a clue and one more try.
  expect(s.current).toMatchObject({ mistake: 'retry', slip: 'different' });
  expect(s.evidence.at(-1)).toMatchObject({ mistake: 'form', slip: 'different' });
  expect(view(course, s).view.feedback).toBe(FEEDBACK.retry);
});

it('keeps no stale slip in the evidence of a later right answer', () => {
  const course = { lessons, steps: [step], journey: [target] };
  let s = reduce(planDay(course, {}, { day }), { type: 'continue' });
  if (s.current.stage === 'inventory') s = reduce(s, { type: 'inventory', value: [] });
  s = reduce(s, {
    type: 'answer',
    value: '나갔어요',
    judgment: { correct: false, mistake: 'form', slip: 'different', by: 'model', confidence: 0.9 },
  });
  s = reduce(s, { type: 'answer', value: '풀렸어요' });
  expect(s.evidence.at(-1).correct).toBe(true);
  expect(s.evidence.at(-1).slip).toBeUndefined();
});

it('falls back to a general message for a mistake it has no words for', () => {
  expect(feedbackFor({ stage: 'target', mistake: 'mystery' })).toBe(
    'Take another look at the sentence, then try again, or tap Why?',
  );
});

it('shows the closest printed example after credit for trying on an open question', () => {
  const open = { ...target, open: true, answer: '문제가 풀린 것 같아요', accept: ['문제가 어려운 것 같아요'] };
  const course = { lessons, steps: [step], journey: [open] };
  let s = reduce(planDay(course, {}, { day }), { type: 'continue' });
  if (s.current.stage === 'inventory') s = reduce(s, { type: 'inventory', value: [] });
  const close = reduce(s, {
    type: 'answer',
    value: '문제가 어려운 거 가타요',
    judgment: { correct: false, mistake: 'form', close: true, by: 'model', confidence: 0.8 },
  });
  expect(view(course, close).view).toMatchObject({
    stage: 'transfer',
    text: '문제가 어려운 것 같아요',
    correction: '문제가 어려운 것 같아요',
    correctionLead: CORRECTION.example,
  });
  // Right as he wrote it: his own sentence, no correction.
  const right = reduce(s, { type: 'answer', value: '문제가 쉬운 것 같아요', judgment: { correct: true, by: 'model', confidence: 0.9 } });
  expect(view(course, right).view).toMatchObject({ text: '문제가 쉬운 것 같아요', correction: null });
});

it('on an open question, a wrong real try gets a clue, and junk asks for a try in Korean', () => {
  const open = { ...target, open: true };
  const course = { lessons, steps: [step], journey: [open] };
  let s = reduce(planDay(course, {}, { day }), { type: 'continue' });
  if (s.current.stage === 'inventory') s = reduce(s, { type: 'inventory', value: [] });
  const wrong = reduce(s, {
    type: 'answer',
    value: '토끼인 것 같아요',
    judgment: { correct: false, mistake: 'shape', by: 'model', confidence: 0.9 },
  });
  expect(view(course, wrong).view.feedback).toBe(FEEDBACK.retry);
  expect(view(course, reduce(s, { type: 'answer', value: 'rabbit' })).view.feedback).toBe(
    'Give it a try in Korean first.',
  );
  // The same misses on a closed item keep their old words.
  expect(feedbackFor({ stage: 'target', mistake: 'unsure' })).toBe(FEEDBACK.unsure);
  expect(feedbackFor({ stage: 'target', mistake: 'form' })).toBe(FEEDBACK.form);
  // An open check (the strict spot check) keeps its own words.
  expect(feedbackFor({ stage: 'check', mistake: 'unsure' }, { open: true })).toBe(OPEN_UNSURE);
});

it('says Right! for a slip and Good try! for credit for trying', () => {
  let { course, s } = onTarget();
  const slip = reduce(s, { type: 'answer', value: '풀렷어요', judgment: { correct: true, slip: 'batchim', by: 'model', confidence: 0.9 } });
  expect(view(course, slip).view).toMatchObject({ correction: '풀렸어요', correctionLead: CORRECTION.right });
  const miss = { correct: false, mistake: 'form', by: 'model', confidence: 0.9 };
  s = reduce(s, { type: 'answer', value: '화났어요', judgment: miss });
  let v = view(course, s).view;
  // The first clearly wrong try: the why rung and a clue.
  expect(v.feedback).toBe(FEEDBACK.retry);
  expect(v.explanation).toContain(step.rule);
  s = reduce(s, { type: 'answer', value: '슬펐어요', judgment: miss });
  v = view(course, s).view;
  expect(v).toMatchObject({ stage: 'transfer', correction: '풀렸어요', correctionLead: CORRECTION.try });
});

it('shows the printed example to write when his open answer was an example with the spacing off', () => {
  const open = { ...target, open: true, answer: '문제가 풀린 것 같아요' };
  const course = { lessons, steps: [step], journey: [open] };
  let s = reduce(planDay(course, {}, { day }), { type: 'continue' });
  if (s.current.stage === 'inventory') s = reduce(s, { type: 'inventory', value: [] });
  const v = view(course, reduce(s, { type: 'answer', value: '문제가 풀린것 같아요' })).view;
  expect(v).toMatchObject({ stage: 'transfer', text: '문제가 풀린 것 같아요', correction: '문제가 풀린 것 같아요' });
  expect(v.feedback).toBeUndefined();
});

// The help ladder, per blank and per stage: why, a worked example, the answer.
const onTarget = (journey = [{ ...target, why: 'The fight is over, so it is past tense.' }]) => {
  const course = { lessons, steps: [step], journey };
  let s = reduce(planDay(course, {}, { day }), { type: 'continue' });
  if (s.current.stage === 'inventory') s = reduce(s, { type: 'inventory', value: [] });
  return { course, s };
};
it('climbs the help ladder: why, then an example, then the answer', () => {
  let { course, s } = onTarget();
  let v = view(course, s).view;
  expect(v.explanation).toBeUndefined();
  expect(v.nextHelp).toBe('why');
  s = reduce(s, { type: 'hint' });
  v = view(course, s).view;
  expect(v.explanation).toBe('The fight is over, so it is past tense. ' + step.rule);
  expect(v.example).toBeUndefined();
  expect(v.reveal).toBeUndefined();
  expect(v.nextHelp).toBe('example');
  s = reduce(s, { type: 'hint' });
  v = view(course, s).view;
  expect(v.example).toEqual({ ko: '여기서 수영해도 돼요?', gloss: 'Can we swim here?' });
  expect(v.reveal).toBeUndefined();
  expect(v.nextHelp).toBe('answer');
  s = reduce(s, { type: 'hint' });
  v = view(course, s).view;
  expect(v.reveal).toBe('풀렸어요');
  expect(v.allowed).not.toContain('hint');
  expect(v.nextHelp).toBeUndefined();
});
it('climbs the same ladder on misses that were not a real try', () => {
  let { course, s } = onTarget();
  s = reduce(s, { type: 'answer', value: 'asdf' });
  let v = view(course, s).view;
  expect(v.explanation).toContain(step.rule);
  expect(v.example).toBeUndefined();
  s = reduce(s, { type: 'answer', value: 'asdf' });
  expect(view(course, s).view.example?.ko).toBe('여기서 수영해도 돼요?');
  s = reduce(s, { type: 'answer', value: 'asdf' });
  expect(view(course, s).view.reveal).toBe('풀렸어요');
});
it('says the blank will come back when the ladder runs out, and clears it on the next action', () => {
  const second = { ...target, id: 'wb17-1-3', location: { ...target.location, part: 3 }, answer: '좋아요' };
  let { course, s } = onTarget([target, second]);
  if (s.current.stage === 'inventory') s = reduce(s, { type: 'inventory', value: [] });
  for (let i = 0; i < 3; i++) s = reduce(s, { type: 'hint' });
  s = reduce(s, { type: 'answer', value: 'asdf' });
  expect(view(course, s).view.notice).toBe("Let's come back to this one. Your place is saved.");
  s = reduce(s, { type: 'hint' });
  expect(view(course, s).view.notice).toBeUndefined();
});
it('labels each guided hint by what the tap gives', () => {
  const withCheck = { ...step, checkpoint: { prompt: 'Which?', answer: 'worry', decoys: ['busy'] } };
  const guided = (journey) => {
    const course = { lessons, steps: [withCheck], journey };
    let s = reduce(planDay(course, {}, { day }), { type: 'continue' });
    if (s.current.stage === 'inventory') s = reduce(s, { type: 'inventory', value: [] });
    s = reduce(reduce(s, { type: 'teach' }), { type: 'answer', value: 'worry' });
    const labels = [];
    for (let i = 0; i < 3; i++) {
      labels.push(view(course, s).view.nextHelp);
      s = reduce(s, { type: 'hint' });
    }
    return { labels, v: view(course, s).view };
  };
  const t = { ...target, analogue: { prompt: 'Other', answer: '괜찮아요' } };
  const safe = guided([t]);
  expect(safe.labels).toEqual(['example', 'example', 'answer']);
  expect(safe.v.reveal).toBe('괜찮아요');
  expect(safe.v.nextHelp).toBeUndefined();
  // The analogue's answer is still needed elsewhere: no tap claims to show it.
  const other = { ...target, id: 'wb17-1-3', location: { ...target.location, part: 3 }, answer: '괜찮아요' };
  const unsafe = guided([t, other]);
  expect(unsafe.labels).toEqual(['example', 'example', 'example']);
  expect(unsafe.v.reveal).toBeUndefined();
});
it('says a lone blank is tried again with fresh eyes', () => {
  let { course, s } = onTarget([target]);
  for (let i = 0; i < 3; i++) s = reduce(s, { type: 'hint' });
  s = reduce(s, { type: 'answer', value: 'asdf' });
  const v = view(course, s).view;
  expect(v.notice).toBe("Let's try this one again with fresh eyes.");
  expect(v.stage).toBe('target');
  expect(v.nextHelp).toBe('why');
});
it('offers one optional proof for a star after a report, with Prove it and No thanks', () => {
  const second = { ...target, id: 'wb17-1-3', location: { ...target.location, part: 3 }, answer: '좋아요' };
  const course = { lessons, steps: [step], journey: [target, second] };
  let s = reduce(planDay(course, {}, { day }), { type: 'continue' });
  s = reduce(s, { type: 'inventory', value: [target.id] });
  const { view: v } = view(course, s);
  expect(v.stage).toBe('offerCheck');
  expect(v.offer).toEqual({ question: 'Want to prove one for a ★? (optional)', optional: true });
  expect(v.allowed).toEqual(expect.arrayContaining(['prove', 'decline']));
  expect(v.location).toMatchObject({ book: 'Workbook', page: 17 });
  // The card itself gives nothing away.
  expect(v.prompt).toBeUndefined();
  expect(v.response).toBeUndefined();
  // A missed proof: a kind note, and on to the next one.
  const proving = reduce(s, { type: 'prove' });
  expect(view(course, proving).view.proof).toBe(true);
  const missed = reduce(proving, { type: 'answer', value: '틀렸어요' });
  expect(view(course, missed).view.notice).toBe("That's OK, it's marked as done. On to the next one.");
  const earned = reduce(proving, { type: 'answer', value: '풀렸어요' });
  expect(view(course, earned).view.notice).toMatch(/★/);
});
it('says how many minutes are left today, never below zero', () => {
  const { course, s } = onTarget();
  expect(view(course, { ...s, activeCapMs: 20 * 60000, activeMs: 0 }).view.timeLeftMin).toBe(20);
  expect(view(course, { ...s, activeCapMs: 20 * 60000, activeMs: 10.5 * 60000 }).view.timeLeftMin).toBe(10);
  expect(view(course, { ...s, activeCapMs: 20 * 60000, activeMs: 25 * 60000 }).view.timeLeftMin).toBe(0);
});
it("says the day's time is up when the cap ends the sitting, and all set only when the work is done", () => {
  const course = { lessons, steps: [step], journey: [target] };
  let s = reduce(planDay(course, {}, { day, activeMinutes: 1 }), { type: 'continue' });
  s = reduce(s, { type: 'hint', activeMs: 60000 });
  const capped = view(course, s).view;
  expect(capped.stage).toBe('done');
  expect(capped.timeUp).toBe("That's today's time. Ask a grown-up if you need more.");
  expect(capped.timeLeftMin).toBe(0);
  // All the work done, with time to spare: no time-up message.
  const done = view(course, { ...s, current: null, paused: undefined, closedBy: undefined, activeMs: 0 }).view;
  expect(done.stage).toBe('done');
  expect(done.timeUp).toBeUndefined();
});
it('shows the last notice on the closed screen too', () => {
  const second = { ...target, id: 'wb17-1-3', location: { ...target.location, part: 3 }, answer: '좋아요' };
  const course = { lessons, steps: [step], journey: [target, second] };
  let s = reduce(planDay(course, {}, { day }), { type: 'continue' });
  s = reduce(reduce(s, { type: 'inventory', value: [target.id] }), { type: 'prove' });
  const earned = reduce(s, { type: 'answer', value: '풀렸어요' });
  const safety = {};
  const closed = project(
    { status: { sittingId: 's', revision: 1, target: 't', closed: true, progress: earned }, safety },
    course,
    { safety },
  ).view;
  expect(closed.stage).toBe('closed');
  expect(closed.notice).toMatch(/★/);
});

it("shows the course's own wording over the defaults and the topic's", () => {
  const custom = {
    lessons,
    steps: [step],
    journey: [target],
    copy: {
      feedback: { retry: 'Almost! One more go.' },
      correction: { try: 'Nice effort! Write this:' },
      time: { left: '{minutes} minutes to go' },
    },
  };
  let s = reduce(planDay(custom, {}, { day }), { type: 'continue' });
  if (s.current.stage === 'inventory') s = reduce(s, { type: 'inventory', value: [] });
  const miss = { correct: false, mistake: 'form', by: 'model', confidence: 0.9 };
  s = reduce(s, { type: 'answer', value: '화났어요', judgment: miss });
  let v = view(custom, s).view;
  expect(v.feedback).toBe('Almost! One more go.');
  expect(v.timeLeft).toBe(`${v.timeLeftMin} minutes to go`);
  s = reduce(s, { type: 'answer', value: '슬펐어요', judgment: miss });
  expect(view(custom, s).view.correctionLead).toBe('Nice effort! Write this:');
  // The topic's lines still apply where the course says nothing.
  const junk = reduce(reduce(reduce(planDay(custom, {}, { day }), { type: 'continue' }), { type: 'inventory', value: [] }), {
    type: 'answer',
    value: 'asdf',
  });
  expect(view(custom, junk).view.feedback).toBe('Give it a try in Korean first.');
});

it("sends the screen's words on a done or closed record too, so the closing screen has its Done button", () => {
  const course = { lessons, steps: [step], journey: [target] };
  const progress = planDay(course, {}, { day });
  for (const status of [
    { sittingId: 's', revision: 1, target: 't', progress: { ...progress, current: null } },
    { sittingId: 's', revision: 1, target: 't', closed: true, progress },
  ]) {
    const { view: v } = project({ status, safety: {} }, course, { safety: {} });
    expect(['done', 'closed']).toContain(v.stage);
    expect(v.ui.screen.done).toBe(DEFAULT_COPY.screen.done);
    expect(v.ui.screen.allSet).toBe(DEFAULT_COPY.screen.allSet);
  }
});
