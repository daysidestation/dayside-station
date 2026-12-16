import { ValidationError } from '#domains/core/errors/index.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { accessActionScopes, accessCallerKinds, accessProofKinds, accessSurfaces } from '#shared/contracts/access.mjs';

function allowedValues(values, options) {
  return Array.isArray(values) && values.length > 0 && values.every(value => options.includes(value));
}

export class ActionCatalog {
  #actions = new Map();
  #projections = new Map();
  #surfaces = new Map();

  constructor(actions = []) {
    for (const action of actions) this.registerAction(action);
  }

  registerAction({
    id, scope, callerKinds, surfaces, proof, authority = null, relationship = null, policyDomain = null,
  }) {
    if (!isAccessIdentifier(id) || this.#actions.has(id) || !accessActionScopes.includes(scope)
        || !allowedValues(callerKinds, accessCallerKinds) || !allowedValues(surfaces, accessSurfaces)
        || !allowedValues(proof, accessProofKinds) || ![null, 'admin', 'owner'].includes(authority)
        || ![null, 'subject'].includes(relationship)
        || (policyDomain !== null && !isAccessIdentifier(policyDomain))
        || (proof.includes('open') && (relationship || authority || scope === 'person' || !callerKinds.includes('anonymous')))) {
      throw new ValidationError('Invalid or duplicate access action', { code: 'invalid_binding' });
    }
    const action = Object.freeze({
      id, scope, authority, relationship, policyDomain,
      callerKinds: Object.freeze([...callerKinds]), surfaces: Object.freeze([...surfaces]), proof: Object.freeze([...proof]),
    });
    this.#actions.set(id, action);
    return action;
  }

  registerProjection({ id, action, audience, permits = null }) {
    if (!isAccessIdentifier(id) || !this.#actions.has(action) || !['actor', 'room', 'participants'].includes(audience)
      || (permits !== null && typeof permits !== 'function') || this.projection(action, id)) {
      throw new ValidationError('Invalid or duplicate access projection', { code: 'invalid_binding' });
    }
    const scoped = this.#projections.get(action) ?? new Map();
    const projection = Object.freeze({ id, action, audience, permits });
    scoped.set(id, projection);
    this.#projections.set(action, scoped);
    return projection;
  }

  action(id) { return this.#actions.get(id) ?? null; }
  projection(action, id) { return this.#projections.get(action)?.get(id) ?? null; }

  inventory() {
    return {
      actions: [...this.#actions.values()],
      projections: [...this.#projections.values()].flatMap(rows => [...rows.values()].map(({ id, action, audience }) => (
        { id, action, audience }
      ))),
      surfaces: this.surfaces().map(({ operationIdFor: _operationIdFor, ...entry }) => entry),
    };
  }

  #key({ surfaceId, channel, operation }) {
    return JSON.stringify([surfaceId, channel, operation]);
  }

  registerSurface({ surfaceId, channel, operation, action, owner, kind, projectionId = null, effectTarget = null, operationIdFor = null }) {
    const selector = { surfaceId, channel, operation };
    const key = this.#key(selector);
    const validOperation = typeof operation === 'string' && operation.length > 0 && operation.length <= 256
      && (channel !== 'http' || /^(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS) \/[^\s?]*$/.test(operation));
    if (this.#surfaces.has(key) || !isAccessIdentifier(surfaceId) || !isAccessIdentifier(owner)
      || !['http', 'spa', 'ws', 'mqtt', 'cli', 'job'].includes(channel) || !validOperation || !this.action(action)
      || !['data', 'command'].includes(kind)
      || (kind === 'data' && (!this.projection(action, projectionId) || effectTarget !== null || operationIdFor !== null))
      || (kind === 'command' && (!isAccessIdentifier(effectTarget) || projectionId !== null))
      || (operationIdFor !== null && typeof operationIdFor !== 'function')) {
      throw new ValidationError('Invalid or duplicate surface operation', { code: 'invalid_binding' });
    }
    const entry = Object.freeze({ ...selector, action, owner, kind, projectionId, effectTarget, operationIdFor });
    this.#surfaces.set(key, entry);
    return entry;
  }

  surface(selector) { return this.#surfaces.get(this.#key(selector)) ?? null; }
  surfaces() { return [...this.#surfaces.values()]; }
}

const browser = { callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] };

export function createFoundationActionCatalog() {
  const catalog = new ActionCatalog([
    { id: 'admin.enter', scope: 'household', authority: 'admin', ...browser },
    { id: 'access.invite.manage', scope: 'household', authority: 'admin', ...browser },
    { id: 'access.sessions.manage', scope: 'household', authority: 'admin', ...browser },
    { id: 'access.sessions.self', scope: 'person', relationship: 'subject', ...browser },
  ]);
  catalog.registerProjection({ id: 'access.sessions.self', action: 'access.sessions.self', audience: 'actor' });
  catalog.registerProjection({ id: 'access.sessions.household', action: 'access.sessions.manage', audience: 'actor' });
  return catalog;
}

export function foundationGrants() {
  return [
    ...['owner', 'admin'].flatMap(role => ['admin.enter', 'access.invite.manage', 'access.sessions.manage'].map(action => ({
      id: `foundation.${role}.${action}`, action, scope: 'household', effect: 'allow', grantee: { kind: 'role', id: role },
    }))),
    ...['owner', 'admin', 'member'].map(role => ({
      id: `foundation.${role}.access.sessions.self`, action: 'access.sessions.self', scope: 'self', effect: 'allow',
      grantee: { kind: 'role', id: role },
    })),
  ];
}
