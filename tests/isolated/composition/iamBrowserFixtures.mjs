import { createBrowserSurfaceCatalog, inspectBuiltBrowserSurfaces } from '#composition/access/browserSurfaceInventory.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { browserRouteSources, buildBrowserRouteInventory } from '../../../frontend/scripts/browser-route-inventory.mjs';

// Keep unrelated frontend pages outside the IAM-only assembly.
export function iamBrowserMounts() {
  const [iam] = loadContractManifests(['__capabilities/iam']);
  const operations = new Set(iam.operations.filter(row => row.channel === 'spa').map(row => row.operation));
  const manifest = buildBrowserRouteInventory(browserRouteSources);
  const { mounted, opaque } = inspectBuiltBrowserSurfaces(manifest, createBrowserSurfaceCatalog());
  if (opaque.length) throw new Error('Incomplete browser route inventory');
  return mounted.filter(row => row.operation === '/admin/*' || operations.has(row.operation));
}
