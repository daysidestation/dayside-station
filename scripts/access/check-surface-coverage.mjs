#!/usr/bin/env node
import { hasInventoryOwner } from '../../__backend/src/5_composition/access/releaseInventory.mjs';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { ActionCatalog } from '../../__backend/src/3_applications/auth/ActionCatalog.mjs';
import { checkSurfaceCoverage } from '../../__backend/src/5_composition/access/surfaceCatalog.mjs';

try {
  const { values } = parseArgs({
    options: { inventory: { type: 'string' }, 'source-check': { type: 'boolean' } },
  });
  if (!values.inventory) throw new Error('Pass --inventory <capture.json> from the installed surface rehearsal');
  const { mounted, registrations, opaque = [] } = JSON.parse(readFileSync(values.inventory, 'utf8'));
  if (!Array.isArray(opaque) || !Array.isArray(mounted) || mounted.length === 0 || !registrations) throw new Error('Invalid or empty surface capture');
  const catalog = new ActionCatalog(registrations.actions);
  for (const row of registrations.projections) catalog.registerProjection(row);
  for (const row of registrations.surfaces) catalog.registerSurface(row);
  const report = checkSurfaceCoverage({ catalog, mounted, opaque });
  report.unowned = catalog.surfaces().filter(row => !hasInventoryOwner(row.owner));
  report.ok = report.ok && !report.unowned.length;
  if (values['source-check']) {
    const result = spawnSync(process.execPath, ['tools/scripts/audit-api-route-surface.mjs'], { encoding: 'utf8' });
    if (result.error) throw result.error;
    report.sourceAudit = JSON.parse(result.stdout);
    report.ok = report.ok && result.status === 0;
  }
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (!report.ok) process.exitCode = 1;
} catch (error) {
  process.stderr.write(`check-surface-coverage: ${error.message}\n`);
  process.exitCode = 1;
}
