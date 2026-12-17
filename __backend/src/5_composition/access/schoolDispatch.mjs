// CardLadderSittingService reads the learner's day before indexing a sitting.
// FlashcardStudyService likewise resolves sessions inside that learner's store.
// Keep the field identical to the handler's, including raw audio uploads.
const queryUser = req => req.query.userId;
const queryLearner = req => req.query.learnerId;
const bodyUser = req => req.body?.userId;
const bodyLearner = req => req.body?.learnerId;
const pathLearner = req => req.params.learnerId;
const reportUser = req => req.query.audience === 'learner' && req.query.userId;
const insightScope = req => req.query.scopeType === 'learner' && req.query.scopeId;
const learnerCertificate = req => req.query.issuedBy === undefined && req.query.learnerId;
const activeAttestations = req => req.query.includeRetracted === undefined && req.query.learnerId;

// The app admission preview can only check the account's own grant. At
// dispatch the quiz router has installed the live session owner lookup.
// Never take a session owner from an answer payload.
const quizOwner = (req, preview) => preview
  ? req.authIdentity.membership?.storageKey
  : req.schoolSessionLearner?.(req.params.sessionId);

const flagOwner = (req, preview) => {
  const id = req.body?.sessionId;
  if (id != null && !preview && req.schoolSessionLearner?.(id) !== req.body.userId) return null;
  return bodyUser(req);
};

const learnerRecords = new Set([
  'continuation-code', 'progress', 'report-card', 'report-card/frozen', 'report-card/frozen/versions',
  'attempt-days', 'attempts-summary', 'progress-report', 'transcript', 'milestones', 'remediation',
  'remediation/:sessionId',
]);
const learnerRequests = new Set([
  'sessions', 'flashcards/open', 'flashcards/:deckId/assessment', 'flashcards/:sessionId/review',
  'flashcards/:sessionId/preview', 'flashcards/:sessionId/heartbeat', 'quiz-requests', 'retake-requests',
  'print/request',
]);

export function schoolBinding(route, policy) {
  if (policy.id !== 'school.participant.read' && policy.id !== 'school.participant.write') return false;
  const ladder = /^(?:card|word)-ladder\/(?:test\/)?(.+)$/.exec(route)?.[1];
  if (policy.kind === 'data') {
    if (['intro', 'words', 'sittings/:sittingId'].includes(ladder)) return queryUser;
    if (['print/quota', 'print/requests', 'flashcards/report', 'flashcards/:deckId/summary'].includes(route)) return queryUser;
    if (learnerRecords.has(route)) return queryLearner;
    if (['learner/:learnerId/record', 'review/learner/:learnerId'].includes(route)) return pathLearner;
    if (route === 'report') return reportUser;
    if (route === 'progress/insights') return insightScope;
    if (route === 'certificate') return learnerCertificate;
    if (route === 'attestations') return activeAttestations;
  } else {
    if (ladder === 'sittings/:sittingId/recordings/:itemId') return queryUser;
    if (ladder === 'open' || /^sittings\/:sittingId\/(practice|dictation|menu|learn-more|items\/:itemId|close)$/.test(ladder)) return bodyUser;
    if (learnerRequests.has(route)) return bodyUser;
    if (route === 'flags') return flagOwner;
    if (route === 'progress/reflections' || route === 'learning-probes/interactions') return bodyLearner;
    if (route === 'sessions/:sessionId/answer') return quizOwner;
    if (route === 'remediation/:sessionId/actions' || route === 'sessions/:sessionId/remediation-offer') return bodyLearner;
  }
  return false;
}
