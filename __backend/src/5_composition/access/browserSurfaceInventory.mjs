import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';

export async function browserAccess(identity, foundation) {
  const { householdId } = identity;
  const context = { ...identity, surface: 'browser' };
  const policyRevision = foundation.policies.read(householdId).revision;
  const apps = [];
  const stepUpApps = [];
  const entries = [['admin', 'admin.enter'], ['finance', 'finance.enter']];
  if (identity.membership?.personId) entries.push(['settings', 'access.sessions.self']);
  for (const [id, action] of entries) {
    const resource = id === 'settings'
      ? { type: 'sessions', id: householdId, householdId, ownerId: identity.membership.personId }
      : { type: 'app', id, householdId };
    const decision = await foundation.accessService.authorize(context, action, resource);
    if (decision.effect === 'unavailable') throw new InfrastructureError('App access unavailable', { code: decision.reason });
    if (decision.policyRevision !== policyRevision) throw new ApplicationError('App access changed', { code: 'stale_revision' });
    if (decision.effect === 'allow') apps.push(id);
    if (decision.reason === 'strong_sign_in_required') stepUpApps.push(id);
  }
  return { apps, stepUpApps, revision: policyRevision };
}

/** Report actual built entries, including routes that have no policy registration. */
export function inspectBuiltBrowserSurfaces(manifest, catalog) {
  const classifications = Object.create(null);
  const mounted = [];
  const opaque = [];
  const missing = reason => opaque.push({ channel: 'spa', reason });
  const registered = new Map([...catalog.surfaces(), ...(catalog.inventory?.().contracts ?? [])].filter(row => row.channel === 'spa')
    .map(row => [row.operation, row.surfaceId]));
  function add(operation, developmentOnly = false) {
    const expected = registered.get(operation);
    const surfaceId = developmentOnly === (expected === 'development-only') ? expected : null;
    classifications[operation] = surfaceId ?? 'unknown';
    mounted.push({ channel: 'spa', operation, surfaceId: surfaceId ?? 'unattributed-spa' });
  }
  function collect(group, prefix = '') {
    if (!group?.routes?.length || !Array.isArray(group.routes) || !Array.isArray(group.opaque) || group.opaque.length) {
      missing('incomplete_route_inventory');
    }
    for (const row of Array.isArray(group?.routes) ? group.routes : []) {
      if (typeof row?.path !== 'string' || row.path.length > 256 || typeof row.developmentOnly !== 'boolean') {
        missing('invalid_route');
      } else {
        // The nested catch-all and the parent mount share a URL pattern but
        // are two separate entries. Keep duplicates within either group visible.
        add(prefix && row.path === '*' ? 'nested:' + prefix + '*' : prefix + row.path, row.developmentOnly);
      }
    }
  }
  if (manifest?.schema !== 'dayside-browser-routes/v1') {
    missing('built_route_inventory_unavailable');
    return { mounted, opaque, classifications };
  }
  collect(manifest);
  if (!Array.isArray(manifest.nested) || !manifest.nested.some(group => group?.parent === '/admin/*')) {
    missing('nested_route_scope_unavailable');
  }
  for (const group of Array.isArray(manifest.nested) ? manifest.nested : []) {
    if (!mounted.some(row => row.operation === group?.parent) || !group.parent.endsWith('/*')) missing('unknown_parent');
    else collect(group, group.parent.slice(0, -1));
  }
  const apps = manifest.applications;
  if (!Array.isArray(apps?.ids) || !apps.ids.length || !Array.isArray(apps.opaque) || apps.opaque.length) {
    missing('screen_app_inventory_unavailable');
  }
  for (const id of Array.isArray(apps?.ids) ? apps.ids : []) {
    if (typeof id === 'string' && /^[a-z0-9_-]{1,120}$/i.test(id)) add('screen-app:' + id);
    else missing('invalid_screen_app');
  }
  return { mounted, opaque, classifications };
}
