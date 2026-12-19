import { it, expect } from 'vitest';
import { readCourse } from '../../../cli/guidedLesson.mjs';
import { grade, normalize, narrate } from './korean.mjs';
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
  expect(grade(t, '잊어버릴까봐')).toMatchObject({
    correct: false,
    mistake: 'spacing',
    conceptual: true,
  });
  expect(grade(t, '잊어버릴까봐', { ignoreSpaces: true }).correct).toBe(true);
  const stem = { prompt: [{ field: 'phrase' }, '지 않았어요.'], answer: '지각하' };
  expect(grade(stem, '지각하지 않았어요').mistake).toBe('printed');
  expect(grade(stem, '지각하고').mistake).not.toBe('printed');
  expect(grade({ ...t, accept: ['늦을까 봐'] }, '늦을까 봐?').correct).toBe(true);
  expect(narrate({ ko: '늦을까 봐 뛰었어요.', gloss: 'I ran.' })).toEqual([
    { lang: 'en', text: 'I ran.' },
    { lang: 'ko', text: '늦을까 봐 뛰었어요.' },
  ]);
});
it('requires one count or a personal sentence', () => {
  expect(grade({ answer: '3', transfer: { with: { action: 'count' } } }, '3.').correct).toBe(false);
  expect(grade({ transfer: { with: { action: 'personal' } } }, '!!!').correct).toBe(false);
});

it('counts a whole typed sentence that holds the answer, but not one that negates it', async () => {
  const { grade } = await import('./korean.mjs');
  const item = { answer: '써도 돼요', accept: ['써도 돼'], transfer: { with: { action: 'write' } } };
  expect(grade(item, '이 지우개를 써도 돼요?').correct).toBe(true);
  expect(grade(item, '지우개 안 써도 돼요').correct).toBe(false);
});
