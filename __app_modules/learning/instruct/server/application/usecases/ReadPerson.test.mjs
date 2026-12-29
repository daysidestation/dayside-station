import { expect, it, vi } from 'vitest';
import { studyWeek } from '../../domain/studyWeek.mjs';
import { ReadPerson } from './ReadPerson.mjs';

it('validates Monday through Sunday across daylight saving without skipping a date', () => {
  expect(studyWeek('2026-11-01')).toEqual(['2026-10-26', '2026-10-27', '2026-10-28',
    '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01']);
  for (const day of ['2026-02-29', '2026-11-31', null, ['2026-11-01']]) expect(() => studyWeek(day)).toThrow();
});

it('denies forged identity before checking the requested day or reading School', async () => {
  const person = vi.fn();
  const read = new ReadPerson({ householdId: 'home', school: { person }, clock: () => 1 });
  await expect(read.execute({ householdId: 'home', identity: { teacherId: 'admin' } }))
    .rejects.toMatchObject({ code: 'instruct_denied' });
  expect(person).not.toHaveBeenCalled();
});
