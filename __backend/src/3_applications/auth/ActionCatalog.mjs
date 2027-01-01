import { ValidationError } from '#domains/core/errors/index.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { accessActionScopes, accessCallerKinds, accessProofKinds, accessSurfaces } from '#shared/contracts/access.mjs';

function allowedValues(values, options) {
  return Array.isArray(values) && values.length > 0 && values.every(value => options.includes(value));
}

// The station commands are dispatched by the existing checked-handler authority.
// Distinct descriptors bind each proof step to its sole HTTP selector.
const stationBootstrapPolicies = Object.freeze({
  'POST /api/v1/device/station/challenge': 'station-bootstrap-challenge',
  'POST /api/v1/device/station/pair': 'station-bootstrap-pairing',
  'POST /api/v1/device/station/redeem': 'station-bootstrap-claim',
  'POST /api/v1/device/station/session': 'station-bootstrap-signature',
  // Not a bootstrap step: it presents the session the step above gave.
  'POST /api/v1/device/station/report': 'station-report-session',
  'POST /api/v1/device/station/package': 'station-report-session',
});

export function stationBootstrapPolicy(operation) {
  return Object.hasOwn(stationBootstrapPolicies, operation) ? stationBootstrapPolicies[operation] : null;
}

export class ActionCatalog {
  #actions = new Map();
  #projections = new Map();
  #surfaces = new Map();
  #contractActions = new Map();
  #contracts = null;
  #contractParents = new Map();
  #permissions = Object.freeze([]);
  #rolePermissions = new Map();
  #openApi = null;
  #resolvers = new Map();
  #legacyKeys = null;
  #joinedKeys = new Set();

  constructor(actions = []) {
    for (const action of actions) this.registerAction(action);
  }

  registerAction({
    id, scope, callerKinds, surfaces, proof, authority = null, relationship = null, policyDomain = null, checks = [],
  }) {
    if (!isAccessIdentifier(id) || this.action(id) || !accessActionScopes.includes(scope)
        || !allowedValues(callerKinds, accessCallerKinds) || !allowedValues(surfaces, accessSurfaces)
        || !allowedValues(proof, accessProofKinds) || ![null, 'admin', 'owner'].includes(authority)
        || ![null, 'subject', 'device-owner'].includes(relationship)
        || (relationship === 'device-owner' && (scope !== 'household' || !callerKinds.includes('device')))
        || !Array.isArray(checks) || !checks.every(isAccessIdentifier)
        || (policyDomain !== null && !isAccessIdentifier(policyDomain))
        || (proof.includes('open') && (relationship || authority || scope === 'person' || !callerKinds.includes('anonymous')))) {
      throw new ValidationError('Invalid or duplicate access action', { code: 'invalid_binding' });
    }
    const action = Object.freeze({
      id, scope, authority, relationship, policyDomain,
      checks: Object.freeze([...new Set(policyDomain ? [policyDomain, ...checks] : checks)]),
      callerKinds: Object.freeze([...callerKinds]), surfaces: Object.freeze([...surfaces]), proof: Object.freeze([...proof]),
    });
    this.#actions.set(id, action);
    return action;
  }

  registerProjection({ id, action, audience, permits = null }) {
    if (!isAccessIdentifier(id) || !this.action(action) || !['actor', 'room', 'participants'].includes(audience)
      || (permits !== null && typeof permits !== 'function') || this.projection(action, id)) {
      throw new ValidationError('Invalid or duplicate access projection', { code: 'invalid_binding' });
    }
    const scoped = this.#projections.get(action) ?? new Map();
    const projection = Object.freeze({ id, action, audience, permits });
    scoped.set(id, projection);
    this.#projections.set(action, scoped);
    return projection;
  }

  action(id) { return this.#actions.get(id) ?? this.#contractActions.get(id) ?? null; }
  projection(action, id) { return this.#projections.get(action)?.get(id) ?? null; }

  inventory() {
    return {
      actions: [...this.#actions.values(), ...this.#contractActions.values()],
      projections: [...this.#projections.values()].flatMap(rows => [...rows.values()].map(({ id, action, audience }) => (
        { id, action, audience }
      ))),
      surfaces: this.surfaces().map(({ operationIdFor: _operationIdFor, ...entry }) => entry),
      ...(this.#contracts ? { contracts: [...this.#contracts.values()] } : {}),
    };
  }

  #key({ surfaceId, channel, operation, variant = '' }) {
    return JSON.stringify([surfaceId, channel, operation, variant]);
  }

  registerSurface({ surfaceId, channel, operation, action, owner, kind, projectionId = null, effectTarget = null, operationIdFor = null, conditionalPolicy = null }) {
    const selector = { surfaceId, channel, operation };
    const key = this.#key(selector);
    const unavailable = kind === 'unavailable' && channel === 'http' && action == null && !projectionId && !effectTarget && !operationIdFor;
    const edge = action === 'platform.read' && ['* /healthz', '* /api/v1/health/live'].includes(operation);
    const validOperation = typeof operation === 'string' && operation.length > 0 && operation.length <= 256
      && (channel !== 'http' || edge || (unavailable && /^(?:\*|[A-Z][A-Z0-9-]*) \/[^\s?]*$/.test(operation)) || /^(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS) \/[^\s?]*$/.test(operation));
    const stationBootstrap = kind === 'command' && channel === 'http' && owner === 'device'
      && surfaceId === 'http.device' && action === 'device.enrollment.write' && effectTarget === action
      && operationIdFor === null && conditionalPolicy === stationBootstrapPolicy(operation);
    if (this.#surfaces.has(key) || !isAccessIdentifier(surfaceId) || !isAccessIdentifier(owner)
      || !['http', 'spa', 'ws', 'mqtt', 'cli', 'job'].includes(channel) || !validOperation || (!unavailable && !this.action(action))
      || (!unavailable && !['data', 'command'].includes(kind))
      || (kind === 'data' && (!this.projection(action, projectionId) || effectTarget !== null || operationIdFor !== null))
      || (kind === 'command' && (!isAccessIdentifier(effectTarget) || projectionId !== null))
      || (operationIdFor !== null && typeof operationIdFor !== 'function')
      || (conditionalPolicy !== null && !stationBootstrap && (channel !== 'http' || kind !== 'data' || !isAccessIdentifier(conditionalPolicy)))) {
      throw new ValidationError('Invalid or duplicate surface operation', { code: 'invalid_binding' });
    }
    const entry = Object.freeze({ ...selector, action, owner, kind, projectionId, effectTarget, operationIdFor, ...(conditionalPolicy ? { conditionalPolicy } : {}) });
    this.#surfaces.set(key, entry);
    return entry;
  }

  // The inherited authorization pipeline may use only the retained legacy bindings.
  surface(selector) {
    const key = this.#key(selector);
    return (this.#legacyKeys && !this.#legacyKeys.has(key) && !this.#joinedKeys.has(key) ? null : this.#surfaces.get(key)) ?? null;
  }
  surfaces() {
    return [...this.#surfaces.values()].filter(row => this.surface(row) === row);
  }

  registeredDispatchSurface(selector) {
    const key = this.#key(selector);
    return this.#joinedKeys.has(key) ? this.#surfaces.get(key) ?? null : null;
  }

  legacySurface(selector) { return this.#surfaces.get(this.#key(selector)) ?? null; }
  permissions() { return this.#permissions; }

  // Some operations enforce IAM in the handler even without compiled dispatch.
  // Include their reviewed metadata in role expansion without publishing an
  // unmounted operation or replacing any compiled permission.
  registerRolePermission(permission) {
    if (!this.action(permission.id)) throw new ValidationError('Unknown role permission', { code: 'invalid_binding' });
    this.#rolePermissions.set(permission.id, Object.freeze(permission));
  }

  rolePermissions() {
    const permissions = this.permissions();
    const extra = [...this.#rolePermissions.values()].filter(p => !permissions.some(row => row.id === p.id));
    return extra.length ? [...permissions, ...extra] : permissions;
  }
  openApi() { return this.#openApi; }
  contractOperation(selector) { return this.#contracts?.get(this.#key(selector)) ?? null; }
  contractVariants(selector) {
    return this.#contractParents.get(this.#key({ ...selector, variant: '' })) ?? Object.freeze([]);
  }
  contractResolver(name) { return this.#resolvers.get(name) ?? null; }

  // Contract compilation validates against an isolated catalog before publishing
  // this snapshot. Keep original registrations for exact legacy joins.
  installContracts({ actions, operations, permissions, openApi, resolvers, legacy, joined = [] }) {
    const staged = new ActionCatalog([...this.#actions.values()]);
    for (const action of actions) {
      if (!staged.action(action.id)) staged.registerAction(action);
    }
    const contractActions = new Map(staged.inventory().actions
      .filter(action => !this.#actions.has(action.id)).map(action => [action.id, action]));
    const contracts = new Map(operations.map(operation => [this.#key(operation), operation]));
    const parents = new Map();
    for (const operation of operations) {
      const parent = this.#key({ ...operation, variant: '' });
      const variants = parents.get(parent) ?? [];
      variants.push(operation);
      parents.set(parent, variants);
    }
    for (const variants of parents.values()) Object.freeze(variants);
    const legacyKeys = new Set(legacy.map(row => this.#key(row)));
    const joinedKeys = new Set(joined.map(row => {
      const key = this.#key(row);
      if (this.#surfaces.get(key) !== row || !contracts.get(key)?.registeredDispatch && !contracts.get(key)?.browserEntry?.retainRegistration) {
        throw new ValidationError('Invalid registered dispatch', { code: 'invalid_binding' });
      }
      return key;
    }));
    const installedResolvers = new Map(resolvers);
    this.#contractActions = contractActions;
    this.#contracts = contracts;
    this.#contractParents = parents;
    this.#legacyKeys = legacyKeys;
    this.#joinedKeys = joinedKeys;
    this.#permissions = permissions;
    this.#openApi = openApi;
    this.#resolvers = installedResolvers;
  }
}

// What every member may do for themselves without a grant from an administrator.
const personalActions = [...['health', 'nutrition', 'life', 'journalist', 'feed', 'triage']
  .flatMap(domain => [domain + '.history', domain + '.write']), 'emulator.players.read'];

const browser = { callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] };

export function createFoundationActionCatalog() {
  const catalog = new ActionCatalog([
    ...personalActions.map(id => ({ id, scope: 'person', relationship: 'subject', ...browser,
      surfaces: id === 'nutrition.write' ? ['browser', 'service'] : browser.surfaces })),
    // Reviews require explicit grants. Do not include them in foundationGrants.
    ...['life.reviews.read', 'life.reviews.write'].map(id => ({ id, scope: 'person', relationship: 'subject', ...browser })),
    ...['camera', 'home', 'screens', 'piano'].flatMap(domain => ['read', 'control'].map(operation => ({
      id: domain + '.' + operation, scope: 'household', ...browser,
    }))),
    { id: 'integration.ceiling', scope: 'system', ...browser },
    { id: 'integration.provision', scope: 'system', ...browser },
    { id: 'integration.configure', scope: 'household', ...browser },
    { id: 'participation.share', scope: 'household', ...browser },
    { id: 'installation.assign', scope: 'system', ...browser },
    { id: 'household.assign', scope: 'household', ...browser },
    { id: 'finance.enter', scope: 'household', ...browser },
    { id: 'finance.read', scope: 'household', ...browser },
    { id: 'finance.full.read', scope: 'household', ...browser },
    { id: 'finance.accounts.read', scope: 'household', ...browser },
    { id: 'finance.account.read', scope: 'household', ...browser },
    { id: 'finance.mortgage.read', scope: 'household', ...browser },
    { id: 'finance.budgets.read', scope: 'household', ...browser },
    { id: 'finance.budget.read', scope: 'household', ...browser },
    { id: 'finance.transactions.read', scope: 'household', ...browser },
    { id: 'finance.transaction.write', scope: 'household', ...browser },
    { id: 'finance.overview.read', scope: 'household', ...browser },
    { id: 'finance.daytoday.read', scope: 'household', ...browser },
    { id: 'finance.metrics.read', scope: 'household', ...browser },
    { id: 'finance.compile', scope: 'household', ...browser },
    { id: 'finance.memos.read', scope: 'household', ...browser },
    { id: 'finance.memo.write', scope: 'household', ...browser },
    { id: 'finance.pairs.read', scope: 'household', ...browser },
    { id: 'finance.pairs.write', scope: 'household', ...browser },
    { id: 'finance.categorize.preview', scope: 'household', ...browser },
    { id: 'finance.categorize.apply', scope: 'household', ...browser },
    { id: 'finance.payroll.sync', scope: 'household', ...browser },
    { id: 'finance.payroll.upload', scope: 'household', ...browser },
    { id: 'finance.provider.read', scope: 'household', ...browser },
    { id: 'finance.refresh', scope: 'household', ...browser },
    { id: 'grants.change', scope: 'household', authority: 'admin', ...browser },
    { id: 'instruct.enter', scope: 'household', ...browser },
    { id: 'admin.enter', scope: 'household', authority: 'admin', ...browser },
    { id: 'access.invite.manage', scope: 'household', authority: 'admin', ...browser },
    { id: 'access.sessions.manage', scope: 'household', authority: 'admin', ...browser },
    { id: 'access.sessions.self', scope: 'person', relationship: 'subject', ...browser },
  ]);
  // These actions describe entry views only. Setup mutations, invitation
  // redemption and application data require their own operation checks.
  const anonymousView = { scope: 'system', callerKinds: ['anonymous'], surfaces: ['browser'], proof: ['open'] };
  const personalView = { ...browser, scope: 'person', relationship: 'subject' };
  const sharedView = { scope: 'household', callerKinds: ['account', 'device'], surfaces: ['browser'], proof: ['session', 'device'] };
  for (const [surfaceId, policy] of [
    ['redirect', anonymousView], ['setup-only', anonymousView], ['public', anonymousView],
    ['unavailable', anonymousView], ['development-only', anonymousView],
    ['personal', personalView], ['shared', sharedView],
  ]) {
    const blank = ['development-only', 'unavailable'].includes(surfaceId);
    const action = 'browser.' + surfaceId + (blank ? '.blank' : '.view');
    catalog.registerAction({ id: action, ...policy });
    catalog.registerProjection({ id: action + '.entry', action, audience: policy === sharedView ? 'room' : 'actor' });
  }
  // These registrations are used by the existing admin HTTP guard and finance
  // grant editor. Other browser entries are loaded
  // from their owner declaration by composition.
  for (const [surfaceId, action, operations] of [
    ['finance-household', 'finance.enter', ['/budget', '/finances']],
    ['instruct', 'instruct.enter', []],
    ['personal-settings', 'access.sessions.self', []],
    ['admin', 'admin.enter', ['/admin/*']],
  ]) {
    const projectionId = action + '.browser';
    catalog.registerProjection({ id: projectionId, action, audience: 'actor' });
    for (const operation of operations) {
      catalog.registerSurface({ surfaceId, channel: 'spa', operation, action, owner: surfaceId, kind: 'data', projectionId });
    }
  }
  catalog.registerProjection({ id: 'access.sessions.self', action: 'access.sessions.self', audience: 'actor' });
  catalog.registerProjection({ id: 'access.sessions.household', action: 'access.sessions.manage', audience: 'actor' });
  for (const [path, action, projectionId] of [
    ['/api/v1/finance/dashboard-layout', 'finance.full.read', 'finance.dashboard-layout'],
    ['/api/v1/finance/data', 'finance.full.read', 'finance.compiled'],
    ['/api/v1/finance/accounts', 'finance.accounts.read', 'finance.accounts'],
    ['/api/v1/finance/mortgage', 'finance.mortgage.read', 'finance.mortgage'],
    ['/api/v1/finance/budgets', 'finance.budgets.read', 'finance.budgets'],
    ['/api/v1/finance/budgets/:budgetId', 'finance.budget.read', 'finance.budget'],
    ['/api/v1/finance/transactions', 'finance.transactions.read', 'finance.transactions'],
    ['/api/v1/finance', 'finance.overview.read', 'finance.overview'],
    ['/api/v1/finance/data/daytoday', 'finance.daytoday.read', 'finance.daytoday'],
    ['/api/v1/finance/metrics', 'finance.metrics.read', 'finance.metrics'],
    ['/api/v1/finance/memos', 'finance.memos.read', 'finance.memos'],
    ['/api/v1/finance/pairs', 'finance.pairs.read', 'finance.pairs'],
    ['/api/v1/cost/dashboard', 'finance.full.read', 'finance.cost.dashboard'],
    ['/api/v1/cost/spend/category', 'finance.full.read', 'finance.cost.category'],
    ['/api/v1/cost/spend/user', 'finance.full.read', 'finance.cost.user'],
    ['/api/v1/cost/spend/resource', 'finance.full.read', 'finance.cost.resource'],
    ['/api/v1/cost/entries', 'finance.full.read', 'finance.cost.entries'],
    ['/api/v1/cost/budgets', 'finance.full.read', 'finance.cost.budgets'],
  ]) {
    catalog.registerProjection({ id: projectionId, action, audience: 'actor' });
    for (const method of ['GET', 'HEAD']) {
      catalog.registerSurface({
        surfaceId: 'finance-household', channel: 'http', operation: `${method} ${path}`,
        action, owner: 'finance', kind: 'data', projectionId,
      });
    }
  }
  for (const [operation, action, effectTarget] of [
    ['PUT /api/v1/finance/dashboard-layout', 'finance.full.read', 'finance.dashboard-layout'],
    ['POST /api/v1/finance/refresh', 'finance.refresh', 'finance.refresh'],
    ['POST /api/v1/finance/transactions/:id', 'finance.transaction.write', 'finance.transaction'],
    ['POST /api/v1/finance/compile', 'finance.compile', 'finance.compiled'],
    ['POST /api/v1/finance/memos/:transactionId', 'finance.memo.write', 'finance.transaction'],
    ['POST /api/v1/finance/pairs', 'finance.pairs.write', 'finance.pairs'],
    ['DELETE /api/v1/finance/pairs', 'finance.pairs.write', 'finance.pairs'],
    ['POST /api/v1/finance/categorize', 'finance.categorize.apply', 'finance.categorization'],
    ['POST /api/v1/finance/payroll/sync', 'finance.payroll.sync', 'finance.payroll'],
  ]) {
    catalog.registerSurface({
      surfaceId: 'finance-household', channel: 'http', operation,
      action, owner: 'finance', kind: 'command', effectTarget,
    });
  }
  return catalog;
}

export function foundationGrants() {
  return [
    ...['owner', 'admin'].flatMap(role => ['admin.enter', 'access.invite.manage', 'access.sessions.manage', 'grants.change'].map(action => ({
      id: `foundation.${role}.${action}`, action, scope: 'household', effect: 'allow', grantee: { kind: 'role', id: role },
    }))),
    ...personalActions.flatMap(action => ['owner', 'admin', 'member'].map(role => ({
      id: `foundation.${role}.${action}`, action, scope: 'self', effect: 'allow', grantee: { kind: 'role', id: role },
    }))),
    ...['owner', 'admin', 'member'].map(role => ({
      id: `foundation.${role}.access.sessions.self`, action: 'access.sessions.self', scope: 'self', effect: 'allow',
      grantee: { kind: 'role', id: role },
    })),
  ];
}
