/** Simulated storage usage, isolated from the station's billing and finance stores. */
import fs from 'node:fs';
import path from 'node:path';
import { loadYamlForUpdate } from '../../../__backend/src/0_system/utils/FileIO.mjs';
import { YamlCostDatastore } from '../../../__backend/src/1_adapters/cost/YamlCostDatastore.mjs';
import { CostEntry } from '../../../__backend/src/2_domains/cost/entities/CostEntry.mjs';
import { Attribution } from '../../../__backend/src/2_domains/cost/value-objects/Attribution.mjs';
import { CostCategory } from '../../../__backend/src/2_domains/cost/value-objects/CostCategory.mjs';
import { EntryType } from '../../../__backend/src/2_domains/cost/value-objects/EntryType.mjs';
import { Money } from '../../../__backend/src/2_domains/cost/value-objects/Money.mjs';
import { openWindow } from './household/progress.mjs';
import { localToIso } from './localTime.mjs';
import { historyDates } from './script.mjs';

function localPath(base, ...parts) {
  for (const part of parts) {
    base = path.join(base, part);
    if (fs.lstatSync(base, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error('Refusing redirected demo cost path: ' + base);
    }
  }
  return base;
}

// saveBatch replaces rows by ID and drops unknown top-level fields. Check
// every affected UTC month before writing any of them, including on retries.
async function existingIds(store, dataRoot, dates) {
  const ids = new Set();
  for (const month of new Set(dates.map(date => date.toISOString().slice(0, 7)))) {
    const file = localPath(dataRoot, month, 'entries.yml');
    const { value } = loadYamlForUpdate(file, data => Array.isArray(data?.entries) && Object.keys(data).length === 1);
    const start = new Date(month + '-01T00:00:00Z');
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1) - 1);
    const rows = await store.findByPeriod(start, end, { excludeReconciliation: false });
    if (rows.length !== (value?.entries.length ?? 0)) throw new Error('Misdated demo costs in ' + file);
    for (const row of rows) {
      if (typeof row.id !== 'string' || ids.has(row.id) || !Number.isFinite(row.occurredAt.getTime())) {
        throw new Error('Invalid or duplicate demo cost in ' + file);
      }
      ids.add(row.id);
    }
  }
  return ids;
}

export async function seedCosts(context) {
  const { dataDir, timeZone, dryRun } = context;
  const dataRoot = localPath(dataDir, 'household', 'apps', 'demo', 'cost');
  const window = openWindow('costs', context);
  const days = historyDates(window.today).filter(day => window.includes(day, 12 * 60));
  if (!days.length) return { entries: 0 };

  const { value } = loadYamlForUpdate(path.join(dataDir, 'household/household.yml'),
    data => typeof data?.household_id === 'string' && data.household_id.trim().length > 0);
  const attribution = new Attribution({ householdId: value.household_id });
  const store = new YamlCostDatastore({ dataRoot });
  const dates = days.map(day => new Date(localToIso(day + ' 12:00:00', timeZone)));
  const ids = await existingIds(store, dataRoot, dates);
  const entries = days.map((day, index) => new CostEntry({
    id: 'demo-cost-' + day, occurredAt: dates[index], attribution,
    amount: new Money(0.12, 'USD'), category: CostCategory.fromString('demo/storage'),
    entryType: EntryType.USAGE, description: 'Simulated demo storage usage', metadata: { synthetic: true },
  })).filter(entry => !ids.has(entry.id));

  if (!dryRun) {
    await store.saveBatch(entries);
    window.close();
  }
  return { entries: entries.length };
}
