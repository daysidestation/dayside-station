/**
 * The piano kiosk's side of a parent approval: "Ask a parent" on the games
 * lock raises a request, and the kiosk shows the answer. The approvals service
 * owns the request, the phone card and the grant
 * (`__docs/reference/state-gates/approvals.md`); the grant itself arrives as a
 * State Gates change, which the access hook already follows, so this file only
 * says what happened.
 *
 * Every call goes through `DaysideAPI`, which throws on a non-2xx with
 * `error.status` and, for a JSON body, `error.body`.
 */
import { DaysideAPI } from '../../../../../../../frontend/src/lib/api.mjs';
import { errorBody } from '../../earlyPass.js';

/** The household's request type for extra piano game time (state-gates/approvals.yml). */
export const PIANO_APPROVAL_TYPE = 'piano.extra-game-time';
/** How often a waiting kiosk reads its request. */
export const ASK_POLL_MS = 4_000;

export const ASK_COPY = Object.freeze({
  button: 'Ask a parent',
  asking: 'Asking…',
  waiting: 'Asked a parent. Waiting for an answer…',
  denied: 'Not now.',
  expired: 'No answer this time. Try again later.',
  limit: 'No more asks today.',
  failed: 'Couldn’t ask right now. Try again later.',
});

/** Codes that mean this piano cannot ask at all: the button goes away. */
const UNAVAILABLE = new Set(['UNKNOWN_TYPE', 'TYPE_NOT_WIRED', 'REQUESTER_NOT_ALLOWED', 'SUBJECT_NOT_ALLOWED']);

const requestsPath = 'api/v1/approvals/requests';

export const raiseApproval = (learnerId, deviceId) => DaysideAPI(requestsPath, {
  type: PIANO_APPROVAL_TYPE, subjectId: learnerId, ...(deviceId ? { deviceId } : {}),
}, 'POST');

export const readApproval = (requestId) => DaysideAPI(`${requestsPath}/${encodeURIComponent(requestId)}`);

function clock(iso) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** What the child reads for a request the server answered. Null while it waits. */
export function answerCopy(request) {
  if (!request || request.status === 'pending') return null;
  if (request.status === 'granted') {
    const minutes = request.terms?.minutes;
    if (Number.isInteger(minutes)) return { tone: 'ok', text: `Approved: ${minutes} min` };
    const until = request.validUntil ? clock(request.validUntil) : null;
    return { tone: 'ok', text: until ? `Approved until ${until}` : 'Approved' };
  }
  if (request.status === 'denied') {
    const message = typeof request.message === 'string' && request.message.trim() ? request.message.trim() : null;
    return { tone: 'warn', text: message ? `Not now: ${message}` : ASK_COPY.denied };
  }
  return { tone: 'warn', text: ASK_COPY.expired };
}

/**
 * A refused raise, as {unavailable, text}: `unavailable` hides the button
 * (this piano or learner is not set up to ask); otherwise the text says why.
 */
export function refusalCopy(error) {
  const code = errorBody(error)?.code ?? null;
  if (UNAVAILABLE.has(code)) return { unavailable: true, text: '' };
  if (code === 'ALREADY_OPEN') return { unavailable: false, text: ASK_COPY.waiting };
  if (code === 'LIMIT_REACHED') return { unavailable: false, text: ASK_COPY.limit };
  return { unavailable: false, text: ASK_COPY.failed };
}
