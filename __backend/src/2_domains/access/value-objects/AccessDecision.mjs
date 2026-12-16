import { accessEffects } from '#shared/contracts/access.mjs';
import { ValidationError } from '#domains/core/errors/index.mjs';

export class AccessDecision {
  constructor({ effect, reason, policyRevision }) {
    if (!accessEffects.includes(effect) || typeof reason !== 'string' || !/^[a-z][a-z_0-9]*$/.test(reason)
        || (policyRevision !== null && (!Number.isSafeInteger(policyRevision) || policyRevision < 0))) {
      throw new ValidationError('Invalid access decision', { code: 'invalid_access_decision' });
    }
    Object.freeze(Object.assign(this, { effect, reason, policyRevision }));
  }
}
