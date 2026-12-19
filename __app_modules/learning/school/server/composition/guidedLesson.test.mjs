import { it, expect, vi } from 'vitest';
import { createGuidedLessonRuntime } from './guidedLesson.mjs';

// app.mjs hands the school runtime getters; the guided lesson must read them
// through the same object, so a lifecycle set later is still seen.
it('wires the scoped decision model, the school logger and the lifecycle set after it', async () => {
  const decisionGateway = { isConfigured: () => true, evaluate: vi.fn() };
  const scopedGateway = vi.fn((gateway, tags) => (gateway ? { ...gateway, tags } : gateway));
  let lifecycle;
  const deps = {
    dataDir: '/nonexistent',
    configService: { getUserDir: () => '/nonexistent', getTimezone: () => null },
    scopedGateway,
    get decisionGateway() {
      return decisionGateway;
    },
    get schoolLifecycle() {
      return lifecycle;
    },
    schoolLifecycleLogger: { info: vi.fn() },
  };
  const { guidedLessonService: service } = createGuidedLessonRuntime(deps);
  expect(service.providers.decision).toMatchObject({ tags: { app: 'school', feature: 'guided-lesson' } });
  expect(service.logger).toBe(deps.schoolLifecycleLogger);
  const entry = { programId: 'guided-lesson', courseId: 'c' };
  lifecycle = { stores: { assignments: { get: async () => ({ programs: [entry] }) } } };
  expect(await service.assignment({ learnerId: 'kid', courseId: 'c' })).toBe(entry);
});
