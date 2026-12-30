import { authorize as authorizeInstruct } from '../../../../__app_modules/learning/instruct/server/composition.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { adminBrowserRender, browserRenderPolicy } from './browserEntryContract.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';

import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';

export async function browserAccess(identity, foundation, instructTarget) {
  const { householdId } = identity;
  const context = { ...identity, surface: 'browser' };
  const policyRevision = foundation.policies.read(householdId).revision;
  const apps = [];
  const stepUpApps = [];
  if (identity.membership?.roles?.includes('instruct-only')) {
    if (instructTarget?.householdId === householdId && await instructTarget.access?.enter(identity, policyRevision)) apps.push('instruct');
    return { apps, stepUpApps, revision: policyRevision };
  }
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
  // A delegated admin.enter grant alone cannot admit an instructor.
  if (authorizeInstruct(identity, 'instruct.today.read', instructTarget) === 'allow') {
    if (apps.includes('admin')) {
      const entry = await foundation.accessService.authorize(context, 'instruct.enter', { type: 'app', id: 'instruct', householdId });
      if (entry.effect === 'allow' && entry.policyRevision === policyRevision) apps.push('instruct');
    }
    if (stepUpApps.includes('admin')) stepUpApps.push('instruct');
  }
  return { apps, stepUpApps, revision: policyRevision };
}

// Legacy boot still inventories these entries without enabling the compiled
// permission catalog. The owner manifest is the single route declaration.
export function createBrowserSurfaceCatalog() {
  const catalog = createFoundationActionCatalog();
  const manifests = loadContractManifests(['frontend', '__capabilities/iam']);
  const seen = new Set();
  for (const row of manifests.flatMap(manifest => manifest.operations.filter(row => row.channel === 'spa'))) {
    if (seen.has(row.operation)) throw new Error('Duplicate browser entry: ' + row.operation);
    seen.add(row.operation);
    if (catalog.surface(row)) continue;
    const { surfaceId, channel, operation } = row;
    // Before the IAM Explorer contract activates, the legacy admin shell
    // still owns its entry. The compiled operation has its own action.
    const action = row.action === 'explorer.view' ? 'admin.enter' : row.action;
    const owner = action.startsWith('browser.') ? 'browser' : surfaceId;
    const projectionId = action + (owner === 'browser' ? '.entry' : '.browser');
    catalog.registerSurface({ surfaceId, channel, operation, action, owner, kind: 'data', projectionId });
  }
  return catalog;
}

/** Report actual built entries, including routes that have no policy registration. */
export function inspectBuiltBrowserSurfaces(manifest, catalog) {
  const registrations = [...catalog.surfaces(), ...(catalog.inventory?.().contracts ?? [])];
  return inspectBrowserSurfaces(manifest, registrations, loadContractManifests(['frontend', '__capabilities/iam']));
}

/** Match a route inventory against the registrations and renderer reviews supplied by the caller. */
export function inspectBrowserSurfaces(manifest, registrations, declarations) {
  const classifications = Object.create(null);
  const mounted = [];
  const opaque = [];
  const missing = reason => opaque.push({ channel: 'spa', reason });
  const reviewed = new Map(declarations.flatMap(owner => owner.operations)
    .filter(row => row.channel === 'spa').map(row => [row.operation, row.browserEntry]));
  const registered = new Map(registrations.filter(row => row.channel === 'spa').map(row => [row.operation, row.surfaceId]));
  function add(operation, developmentOnly = false, browserRender = null, browserParent = null, screenApp = false) {
    const expected = registered.get(operation);
    const review = reviewed.get(operation);
    const surfaceId = developmentOnly === (expected === 'development-only')
      && review?.render === browserRender
      && browserRenderPolicy(browserRender, { nestedAdmin: browserParent === '/admin/*', screenApp, developmentOnly }) === expected ? expected : null;
    classifications[operation] = surfaceId ?? 'unknown';
    mounted.push({ channel: 'spa', operation, surfaceId: surfaceId ?? 'unattributed-spa', browserRender, developmentOnly, browserParent,
      ...(['development-only', 'unavailable'].includes(surfaceId) ? { unavailable: true } : {}) });
  }
  function collect(group, prefix = '', browserParent = null) {
    if (!group?.routes?.length || !Array.isArray(group.routes) || !Array.isArray(group.opaque) || group.opaque.length) {
      missing('incomplete_route_inventory');
    }
    for (const row of Array.isArray(group?.routes) ? group.routes : []) {
      if (typeof row?.path !== 'string' || row.path.length > 256 || typeof row.developmentOnly !== 'boolean') {
        missing('invalid_route');
      } else {
        // The nested catch-all and the parent mount share a URL pattern but
        // are two separate entries. Keep duplicates within either group visible.
        add(prefix && row.path === '*' ? 'nested:' + prefix + '*' : prefix + row.path, row.developmentOnly, row.render ?? null, browserParent);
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
    const parent = mounted.find(row => row.operation === group?.parent);
    if (!parent || !group.parent.endsWith('/*')) missing('unknown_parent');
    else collect(group, group.parent.slice(0, -1),
      parent.browserRender === adminBrowserRender && parent.surfaceId === 'admin' ? group.parent : null);
  }
  const apps = manifest.applications;
  if (!Array.isArray(apps?.ids) || !apps.ids.length || !Array.isArray(apps.opaque) || apps.opaque.length) {
    missing('screen_app_inventory_unavailable');
  }
  for (const id of Array.isArray(apps?.ids) ? apps.ids : []) {
    if (typeof id === 'string' && /^[a-z0-9_-]{1,120}$/i.test(id)) add('screen-app:' + id, false, 'ScreenAppRegistry', null, true);
    else missing('invalid_screen_app');
  }
  return { mounted, opaque, classifications };
}
