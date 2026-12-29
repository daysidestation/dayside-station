import { it, expect, vi } from 'vitest';
import { SyllabusManagementService } from './SyllabusManagementService.mjs';

it('updates a native syllabus without rewriting its calendar, ID, or unknown fields', async () => {
  const original = { syllabusId: 'drawing', courseId: 'art', title: 'Sketching',
    planner: { id: 'native' }, schedule: { daysOfWeek: [2], except: ['2026-11-03'] },
    timingTemplate: { defaultAnchorId: 'term', opensBeforeDays: 2 }, futureOptions: { enabled: true } };
  const store = { get: vi.fn(async () => original), put: vi.fn(async row => row) };
  const service = new SyllabusManagementService({ store, teacherGate: { assert: vi.fn() },
    curriculum: { listWorks: async () => [] }, clock: () => new Date(0) });
  const saved = await service.save({ raw: { ...original, title: 'Sketching II', archivedBy: 'forged' }, editedBy: 'teacher' });
  expect(saved).toMatchObject({ ...original, title: 'Sketching II', editedBy: 'teacher' });
  expect(saved.schedule).toEqual(original.schedule);
  expect(saved.timingTemplate).toEqual(original.timingTemplate);
  expect(saved).not.toHaveProperty('archivedBy');
  expect(store.get).toHaveBeenCalledWith('drawing');
  expect(store.put).toHaveBeenCalledTimes(1);
});
