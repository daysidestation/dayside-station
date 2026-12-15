import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';

/** Request an idempotent earned-time credit after AskSession reports a pass. */
export function creditPianoChallengeGameTime(learnerId, result) {
  return DaysideAPI(`api/v1/piano/users/${encodeURIComponent(learnerId)}/game-budget/credits`, {
    assessmentId: result.assessmentId,
    score: result.score,
    status: result.status,
    passed: true,
  }, 'POST');
}
