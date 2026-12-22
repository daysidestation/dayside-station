import { ValidationError } from '#domains/core/errors/index.mjs';
import { isAccessIdentifier } from './Membership.mjs';

export function isResourceId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 512
    && value.trim() === value && !/[\p{Cc}\p{Cf}]/u.test(value);
}

export class ResourceRef {
  constructor({ type, id, householdId, ownerId = null, binding } = {}) {
    if ((binding !== undefined && !isResourceId(binding)) || !isAccessIdentifier(type) || !isResourceId(id)
      || (householdId !== null && !isAccessIdentifier(householdId))
      || (ownerId !== null && (householdId === null || !isAccessIdentifier(ownerId)))) {
      throw new ValidationError('Invalid access resource', { code: 'invalid_access_resource' });
    }
    Object.freeze(Object.assign(this, { type, id, householdId, ownerId, ...(binding !== undefined ? { binding } : {}) }));
  }
}
