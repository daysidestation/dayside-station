import { accessGrantScopes } from '#shared/contracts/access.mjs';
import { ValidationError } from '#domains/core/errors/index.mjs';
import { isAccessIdentifier } from './Membership.mjs';
import { isResourceId } from './ResourceRef.mjs';

const granteeKinds = ['group', 'age', 'role', 'person', 'account', 'device', 'service', 'anonymous'];

export class Grant {
  constructor({ id, grantee, action, scope, resource = null, effect, mandatory = effect === 'deny' } = {}) {
    if (!isAccessIdentifier(id) || !isAccessIdentifier(action) || !accessGrantScopes.includes(scope)
        || !['allow', 'deny'].includes(effect) || !granteeKinds.includes(grantee?.kind)
        || typeof mandatory !== 'boolean' || (mandatory && effect !== 'deny')
        || (grantee.kind === 'age' && (!mandatory || !['adult', 'teen', 'child', 'unknown'].includes(grantee.id)))
        || !isAccessIdentifier(grantee?.id)
        || (scope === 'resource' && !resource)
        || (resource !== null && (!isAccessIdentifier(resource.type) || !isResourceId(resource.id)))) {
      throw new ValidationError('Invalid access grant', { code: 'invalid_binding' });
    }
    const target = resource === null ? null : Object.freeze({ type: resource.type, id: resource.id });
    Object.freeze(Object.assign(this, {
      id, action, scope, effect, mandatory, resource: target, grantee: Object.freeze({ kind: grantee.kind, id: grantee.id }),
    }));
  }
}
