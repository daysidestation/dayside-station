import { it, expect } from 'vitest';
import { readCourse } from '../../../cli/guidedLesson.mjs';
import { grade, normalize, narrate, isRealAttempt, closest } from './korean.mjs';
it.runIf(process.env.GUIDED_TEST_ROOT)(
  'accepts all original practice answers and journey variants',
  () => {
    const course = readCourse(process.env.GUIDED_TEST_ROOT, 'korean-3-2-review');
    const items = course.steps.flatMap((s) => s.items);
    expect(items.length).toBeGreaterThanOrEqual(31);
    for (const item of [...items, ...course.journey.filter((t) => t.answer)])
      for (const value of [item.answer, ...(item.accept ?? [])])
        expect(grade(item, value).correct, item.id).toBe(true);
  },
);
it('normalizes Korean, identifies printed text and preserves spacing evidence', () => {
  const t = { answer: '잊어버릴까 봐', prompt: [{ field: 'phrase' }, '수첩에도 적어 놨어.'] };
  expect(normalize(' 봐!'.normalize('NFD'))).toBe('봐');
  expect(grade(t, '잊어버릴까봐')).toEqual({ correct: true, slip: 'spacing' });
  expect(grade(t, '잊어버릴까봐', { ignoreSpaces: true }).correct).toBe(true);
  // The answer with the printed words after the blank is right, wherever the blank sits.
  const stem = { prompt: [{ field: 'phrase' }, '지 않았어요.'], answer: '지각하' };
  expect(grade(stem, '지각하지 않았어요')).toEqual({ correct: true, slip: 'printed-suffix' });
  expect(grade({ ...stem, prompt: ['어제', ...stem.prompt] }, '지각하지 않았어요')).toEqual({
    correct: true,
    slip: 'printed-suffix',
  });
  expect(grade(stem, '지각하고')).toMatchObject({ correct: false, provisional: true });
  expect(grade({ ...t, accept: ['늦을까 봐'] }, '늦을까 봐?').correct).toBe(true);
  expect(narrate({ ko: '늦을까 봐 뛰었어요.', gloss: 'I ran.' })).toEqual([
    { lang: 'en', text: 'I ran.' },
    { lang: 'ko', text: '늦을까 봐 뛰었어요.' },
  ]);
});
it('requires one count or a personal sentence', () => {
  expect(grade({ answer: '3', transfer: { with: { action: 'count' } } }, '3.').correct).toBe(false);
  // A count is a number: words or symbols are not a try yet (`number`), a wrong number is a recount.
  const counting = { answer: '3', transfer: { with: { action: 'count' } } };
  expect(grade(counting, 'three').mistake).toBe('number');
  expect(grade(counting, '3.').mistake).toBe('number');
  expect(grade(counting, '4').mistake).toBe('recount');
  expect(grade(counting, ' 3 ').correct).toBe(true);
  expect(grade({ transfer: { with: { action: 'personal' } } }, '!!!').correct).toBe(false);
});

it('decides only the certain cases and leaves everything else provisional for the judge', () => {
  const item = { answer: '써도 돼요', accept: ['써도 돼'], prompt: ['이 지우개', { field: 'v' }, '요?'] };
  expect(grade(item, '써도 돼요')).toEqual({ correct: true });
  expect(grade(item, '써도 돼')).toEqual({ correct: true });
  expect(grade(item, '써도돼요')).toEqual({ correct: true, slip: 'spacing' });
  expect(grade(item, '써도 돼요요')).toEqual({ correct: true, slip: 'printed-suffix' });
  expect(grade(item, '   ')).toEqual({ correct: false, mistake: 'empty' });
  // A whole sentence, a negation or a spelling slip is not the rules' to settle.
  for (const typed of ['이 지우개를 써도 돼요?', '써도 돼요 안 써도 돼요', '써도 되요']) {
    expect(grade(item, typed)).toMatchObject({ correct: false, provisional: true });
    expect(['near', 'form']).toContain(grade(item, typed).mistake);
  }
});

it('leaves an open question to the judge: any Korean guess is provisional, never certainly wrong', () => {
  const open = {
    open: true,
    answer: '왼쪽이 더 큰 것 같아요',
    accept: ['오른쪽이 더 큰 것 같아요'],
    prompt: ['가: 어느 동그라미가 더 커 보여요? 나:', { field: 'phrase' }],
  };
  // The examples still count outright.
  expect(grade(open, '왼쪽이 더 큰 것 같아요')).toEqual({ correct: true });
  expect(grade(open, '오른쪽이 더 큰 것 같아요')).toEqual({ correct: true });
  // His own wording, however far from the examples, is for the judge.
  for (const typed of ['노란 동그라미가 더 커 보이는 것 같아요', '몰라요', '큰거같아요'])
    expect(grade(open, typed)).toMatchObject({ correct: false, provisional: true });
  // Not Korean at all is not a real attempt: give it a try first.
  expect(grade(open, 'the left one')).toEqual({ correct: false, mistake: 'effort' });
  expect(grade(open, '  ')).toEqual({ correct: false, mistake: 'empty' });
  // The same item, not open, keeps its letter-distance verdicts.
  const closed = { ...open, open: undefined };
  expect(['near', 'form']).toContain(grade(closed, '노란 동그라미가 더 커 보이는 것 같아요').mistake);
});

it('counts the answer typed with the printed words after it as right, not a miss', () => {
  // Workbook p.21 ex.2 (1): the blank, then 학생이 없어요 is printed.
  const item = { prompt: ['오늘은', { field: 'phrase' }, '학생이 없어요.'], answer: '결석한' };
  expect(grade(item, '결석한 학생이 없어요')).toEqual({ correct: true, slip: 'printed-suffix' });
  expect(grade(item, '결석한 학생이 없어요.')).toEqual({ correct: true, slip: 'printed-suffix' });
  expect(grade(item, '출석한 학생이 없어요')).toMatchObject({ correct: false, provisional: true });
});

it('screens out what is not a real attempt on a Korean blank', () => {
  const item = { answer: '앉아도 돼요', prompt: ['여기', { field: 'phrase' }, '?'], ask: 'Ask if you may sit.' };
  for (const junk of ['sit', 'ㅁㄴㅇㄹ', '하하하하', '여기', '?'])
    expect(grade(item, junk).mistake, junk).toBe(effortOr(junk));
  expect(isRealAttempt('먹어요', item)).toBe(true);
  expect(isRealAttempt('새', item)).toBe(true);
  expect(isRealAttempt('여기', item)).toBe(false);
  // A blank whose answer is not Korean (a mark, a number) has no such gate.
  expect(grade({ answer: 'O', prompt: [{ field: 'v' }] }, 'X')).toMatchObject({ provisional: true });
  // The printed example closest to a guess keeps its left/right choice.
  expect(closest(['왼쪽이 더 큰 것 같아요', '오른쪽이 더 큰 것 같아요'], '오른쪽 동그라미가 커요')).toBe('오른쪽이 더 큰 것 같아요');
  expect(closest(['왼쪽이 더 큰 것 같아요', '오른쪽이 더 큰 것 같아요'], '왼쪽 동그라미')).toBe('왼쪽이 더 큰 것 같아요');
});
// '?' alone normalizes to nothing: empty, not effort.
const effortOr = (junk) => (junk === '?' ? 'empty' : 'effort');
