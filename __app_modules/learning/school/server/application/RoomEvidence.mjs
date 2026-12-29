import { canonical } from '#system/utils/canonicalJson.mjs';
import { LEARNING_EVIDENCE_SCHEMA, validateLearningEvidence } from '../domain/progress/index.mjs';

// Only the assigned runner has a policy. A directory match alone is insufficient.
export function roomEvidence(repository, awaitEvidence) {
  return async ({ attemptId, policy, roster, poll, beat, lesson, closedAt }) => {
    if (!policy || !poll.attributed || !beat.graded) return;
    const { learners, courseId, revision, lessonId, rules } = policy;
    const rule = rules.find((r) => r.beatId === beat.id);
    if (!rule || !learners || revision !== lesson.revision || lesson.id !== lessonId) return;
    for (const learnerId of learners) {
      const user = roster.participants.find(
        (p) => p.identity.kind === 'user' && p.identity.id === learnerId,
      );
      if (!user) continue;
      const result = poll.results.find((r) => r.participantId === user.participant_id);
      if (!result) continue;
      const row = {
        schema: LEARNING_EVIDENCE_SCHEMA,
        evidenceId: JSON.stringify(['live-lesson', learnerId, attemptId, beat.id]),
        learnerId,
        occurredAt: new Date(closedAt).toISOString(),
        verification: 'verified',
        activity: {
          id: lessonId,
          kind: 'live-lesson',
          sessionId: attemptId,
          itemId: beat.id,
          assessmentId: lessonId + '@' + revision,
          graded: true,
        },
        learning: { courseId, lessonId, conceptIds: [rule.skill] },
        measures: { responses: 1, correct: Number(result.choice === beat.answerKey) },
        source: { surface: 'school', transport: 'teacher' },
      };
      if (awaitEvidence) {
        // The assigned room holds its lock through evidence delivery. Bound
        // both waits so a lost acknowledgement cannot block its receipt.
        const records = await awaitEvidence(repository.listEvidence({ learnerIds: [learnerId] }));
        const prior = records.find(entry => entry.evidenceId === row.evidenceId);
        if (prior && canonical(prior) === canonical(validateLearningEvidence(row).evidence)) continue;
        await awaitEvidence(repository.appendEvidence(row));
      } else await repository.appendEvidence(row);
    }
  };
}
