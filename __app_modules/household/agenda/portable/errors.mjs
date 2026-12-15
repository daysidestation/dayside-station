/**
 * The agenda kernel's validation error. It has the same shape as the backend's
 * `ValidationError` (`#domains/core/errors`: `name`, `code`, `field`, `value`,
 * `context`), and the API maps it to 422 by its name. It is defined here rather
 * than re-exported because this module is shared with the browser, whose build
 * does not resolve `#domains`.
 */
export class ValidationError extends Error {
  constructor(message, context = {}) {
    const { code, field, value, details } = context;
    super(message);
    this.name = 'ValidationError';
    this.context = context;
    this.code = code;
    this.field = field;
    this.value = value;
    this.details = details;
  }
}

/** True for a ValidationError from this kernel or the backend's, matched by name. */
export function isValidationError(error) {
  return error?.name === 'ValidationError';
}
