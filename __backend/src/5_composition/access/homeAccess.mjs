// Keep the filter at the input of every aggregate. Only an explicit allow
// admits an entity, and no decision is retained between requests.
export async function visibleEntities(rows, canRead) {
  const visible = [];
  for (const row of rows) {
    if (typeof row.entityId === 'string' && await canRead(row.entityId) === true) visible.push(row);
  }
  return visible;
}

export function homeCommand(kind, id, householdId) {
  if (typeof id !== 'string' || !id || typeof householdId !== 'string' || !householdId) throw new TypeError('Invalid Home command target');
  if (kind === 'scene') return { action: 'home.scene.activate', resource: { type: 'scene', id, householdId } };
  if (kind === 'entity') return { action: 'home.control', resource: { type: 'entity', id, householdId } };
  if (kind === 'notify') return { action: 'home.notify', resource: { type: 'service', id, householdId } };
  throw new TypeError('Unknown Home command kind');
}

export function createHomeCommandRunner(req, runtime, installationHousehold) {
  const identity = req.authIdentity;
  const householdId = req.householdId;
  if (!runtime || identity?.actor?.kind !== 'account' || !identity.session
      || householdId !== identity.householdId || householdId !== installationHousehold) return null;
  const current = () => runtime.routes.isCurrent(identity) && Boolean(runtime.sessionStore.resolve({
    householdId, accountId: identity.actor.id, sid: identity.session.id,
  }));
  return async (kind, id, effect) => {
    if (!await current()) return false;
    const command = homeCommand(kind, id, householdId);
    return runtime.accessService.runAuthorized({ ctx: { ...identity, surface: 'browser' }, ...command,
      revalidate: current }, async () => {
      if (!await current()) return false;
      return effect();
    });
  };
}

export function createHomeProjection(req, runtime, installationHousehold) {
  const { authIdentity: identity, householdId } = req;
  if (!runtime || req.roomAdmission !== 'home.read' || identity?.actor?.kind !== 'account' || !identity.session
      || householdId !== identity.householdId || householdId !== installationHousehold) return null;
  const ctx = { ...identity, surface: 'browser' };
  const current = () => runtime.routes.isCurrent(identity) && Boolean(runtime.sessionStore.resolve({
    householdId, accountId: identity.actor.id, sid: identity.session.id,
  }));
  const permits = async (action, type, id) => {
    if (!id || !current()) return false;
    const decision = await runtime.accessService.authorize(ctx, action, { type, id, householdId });
    return decision.effect === 'allow' && current();
  };
  const canRead = id => typeof id === 'string' && /^[a-z_]+\.[a-z0-9_]+$/.test(id) && permits('home.entity.read', 'entity', id);
  const canToggle = async id => await permits('home.control', 'app', 'home') && await permits('home.control', 'entity', id);
  return { canRead, canToggle, visibleEntities: rows => visibleEntities(rows, canRead) };
}
