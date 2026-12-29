import { expect, it, vi } from 'vitest';
import { SchoolRecordsQueryService } from './SchoolRecordsQueryService.mjs';

it('reads only the selected learner’s notes and enrollment, excluding synthetic holds and internal audit text', async () => {
  const history = vi.fn(async () => [{ assignedBy: 'adult', recordedAt: '2026-12-28T11:00Z', courses: ['math'] }]);
  const listForLearner = vi.fn(async () => [
    { reason: 'key-alignment-suspected', verdict: 'incorrect', note: 'Synthetic' },
    { reason: 'ambiguous', verdict: 'correct', note: 'Good work', gradedBy: 'adult', internalNote: 'Private' },
  ]);
  const service = new SchoolRecordsQueryService({
    reviewQueue: { listForLearner }, assignmentsStore: { history },
    teacherNotesStore: { list: ({ learnerId }) => learnerId === 'a' ? [{ from: 'adult', note: 'Read chapter two' }] : [] },
  });
  const result = await service.learnerOversight('a');
  expect(result.learnerId).toBe('a');
  expect(listForLearner).toHaveBeenCalledWith('a', { limit: 20 });
  expect(history).toHaveBeenCalledWith('a');
  expect(result.feedback.map(item => item.note)).toEqual(['Good work', 'Read chapter two']);
  expect(JSON.stringify(result)).not.toContain('Private');
  expect(result.assignments).toEqual([{ at: '2026-12-28T11:00Z', by: 'adult', count: 1 }]);
});
