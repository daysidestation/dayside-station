import express from 'express';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { createHouseholdMembershipRoutes } from '#composition/access/householdMembership.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { inventory } from '#composition/access/operationInventory.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';

// The installed capture uses scoped sign-in, which replaces the profile-based
// membership editor. Inspect that router separately without opening a listener.
// It shares access.policy.read and access.policy.write with the installed editor.
export async function captureProfileMembership() {
  const catalog = new ActionCatalog();
  const { mounted, opaque, registrations } = await captureExpressAssembly({
    Router: express.Router, catalog,
    policyRuntime: () => ({ runtime: { catalog }, primary: 'default', enforce: true }),
    assemble() {
      const admin = express.Router();
      createHouseholdMembershipRoutes({ householdId: 'default', authorize: async () => ({ allowed: false }) }).mount(admin);
      return express().use('/api/v1/admin', admin);
    },
  });
  const { rows } = inventory({ mounted, opaque, registrations });
  const manifests = loadContractManifests(['__capabilities/iam']);
  const compiled = compileContracts({ catalog, manifests, rows, absent: 'skip' });
  if (compiled.issues.length) throw new Error('Invalid membership contracts: ' + JSON.stringify(compiled.issues));
  return { mounted, opaque, registrations: catalog.inventory() };
}
