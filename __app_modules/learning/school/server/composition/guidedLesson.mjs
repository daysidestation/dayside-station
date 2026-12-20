import { lessonMappingStore } from '../adapters/guidedLesson/LessonMappingStore.mjs';
import { lessonAssignment } from '../application/LessonAssignment.mjs';
import { roomEvidence } from '../application/RoomEvidence.mjs';
import { guidedCatalog } from '../adapters/guidedLesson/catalog.mjs';
import { HmacGuidedLessonGrants } from '../adapters/guidedLesson/HmacGuidedLessonGrants.mjs';
import { YamlGuidedLessonStore } from '../adapters/guidedLesson/YamlGuidedLessonStore.mjs';
import { GuidedLessonService } from '../application/GuidedLessonService.mjs';
import { createGuidedLessonRouter } from '../api/guidedLesson.mjs';
import { studyDayForInstant } from '../domain/studyDay.mjs';

export function createGuidedLessonRuntime(deps, now = Date.now) {
  const { configService, mountReceiptKey, schoolTeacherGate, schoolFullConfig, getSpokenClip } = deps;
  const config = schoolFullConfig?.guided_lesson;
  const scope = { app: 'school', feature: 'guided-lesson' };
  const guidedLessonGrants =
    mountReceiptKey?.length >= 32
      ? new HmacGuidedLessonGrants({ key: mountReceiptKey, clock: now })
      : null;
  const guidedLessonService = new GuidedLessonService({
    ...guidedCatalog(deps.dataDir ?? configService.getDataDir()),
    store: new YamlGuidedLessonStore({ configService }),
    now,
    today: () => studyDayForInstant(now(), { timezone: configService.getTimezone?.() ?? null }),
    async assignment({ learnerId, courseId }) {
      const result = await deps.schoolLifecycle?.stores?.assignments?.get(learnerId);
      return result?.programs?.find(
        (entry) =>
          entry?.programId === 'guided-lesson' &&
          entry.courseId === courseId &&
          entry.enabled !== false &&
          entry.active !== false,
      );
    },
    ai: deps.scopedGateway?.(deps.sharedAiGateway, scope),
    decision: deps.scopedGateway?.(deps.decisionGateway, scope),
    getSpokenClip,
    logger: deps.logger ?? deps.schoolLifecycleLogger,
    freeMs: config?.freeMs,
    progressionMs: config?.progressionMs,
  });
  const router = createGuidedLessonRouter({
    householdId: deps.householdId,
    exchange:
      deps.learning &&
      lessonAssignment({
        learning: deps.learning,
        assignment: (scope) => guidedLessonService.assignment(scope),
        readCourse: (id) => guidedLessonService.readCourse(id),
        store: lessonMappingStore(configService),
        evidence: roomEvidence(deps.schoolLearningEvidence),
      }),
    service: guidedLessonService,
    grants: guidedLessonGrants,
    teacherGate: schoolTeacherGate,
  });
  return { guidedLessonService, guidedLessonGrants, router };
}
