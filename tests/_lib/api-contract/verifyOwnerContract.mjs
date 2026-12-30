// Owner fixtures supply actual mounted routers and their authorization catalog.
// Validate the declared and observed selector sets independently before
// exercising the resulting compiled authorization against real handlers.
import { expect, TestRunner } from 'vitest';
import { inventory } from '../../../scripts/access/api-inventory.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { expandContractManifest } from '#composition/access/contractManifest.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { validateApiDocument } from '#composition/access/openApiValidation.mjs';
import { checkSurfaceCoverage } from '#composition/access/surfaceCatalog.mjs';

// Keep only the operations a test mounts, with the permissions they use.
function selected(manifest, owned) {
  const { declaration, errors } = expandContractManifest(manifest);
  expect(errors).toEqual([]);
  const operations = declaration.operations.filter(owned);
  const actions = new Set(operations.flatMap(row => [row.action, ...(row.additionalActions ?? [])]));
  return { ...declaration, operations, permissions: declaration.permissions.filter(row => actions.has(row.id)) };
}

// `partial` checks one area of an owner whose manifest spans several routers.
export function verifyRegisteredOwnerContract({ catalog, capture, owner, owned, count, partial = false }) {
  const observations = inventory({ mounted: capture.mounted, registrations: catalog.inventory() });
  expect(observations.issues).toEqual([]);
  const rows = observations.rows.filter(owned);
  expect(rows).toHaveLength(count);
  expect(rows.every(row => row.observed && (row.mountedBinding || row.unavailable || row.action?.startsWith('platform.')))).toBe(true);
  const manifests = loadContractManifests([owner]).map(manifest => partial ? selected(manifest, owned) : manifest);
  const compiled = compileContracts({ catalog, manifests, rows: observations.rows });
  expect(compiled.issues).toEqual([]);
  const selector = ({ surfaceId, channel, operation, variant }) => JSON.stringify([surfaceId, channel, operation, variant]);
  expect(compiled.operations.map(selector).sort()).toEqual(rows.map(selector).sort());
  expect(validateApiDocument(compiled.openApi)).toEqual([]);
  expect(checkSurfaceCoverage({ catalog, mounted: capture.mounted }).ok).toBe(true);
  // Preserve exactly the selectors this fixture checked. Compilation alone
  // says nothing about which handler outcomes the enclosing test exercised.
  const test = TestRunner.getCurrentTest();
  if (test) {
    const ids = test.meta.verifiedSelectors ??= [];
    for (const row of compiled.operations) {
      const id = row.operationId + (row.variant ? '~' + row.variant : '');
      if (!ids.includes(id)) ids.push(id);
    }
  }
  return compiled;
}
