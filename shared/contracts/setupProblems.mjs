export class SetupProblem extends Error {
  constructor(status, code, message, field) {
    super(message);
    Object.assign(this, { status, code, field, retryable: status === 409 || status === 503 });
  }
}
export function invalid(field, message = 'Check the value for this field.') {
  throw new SetupProblem(400, 'invalid_input', message, field);
}
export function conflict(field = 'revision') {
  throw new SetupProblem(409, 'stale_revision', 'The draft or installed files changed. Reload and preview again.', field);
}
export function forbidden() { throw new SetupProblem(403, 'forbidden', 'A current authorized account is required.'); }
export function unavailable() { throw new SetupProblem(503, 'store_unreadable', 'Setup data needs operator review.'); }
