import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';

/** bcrypt reads 72 bytes and ignores the rest, so a longer password is refused rather than cut. */
export function assertUsablePassword(password) {
  if (typeof password !== 'string' || password.length < 8 || !password.trim() || new TextEncoder().encode(password).length > 72) {
    throw new ApplicationError('Choose a password of at least 8 characters (72 bytes at most)', { code: 'invalid_password' });
  }
}
