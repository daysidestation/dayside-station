// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { YamlCostDatastore } from '../../../__backend/src/1_adapters/cost/YamlCostDatastore.mjs';
import { renderDemoHousehold, snapshotTree } from '../../_lib/demoHousehold.mjs';
import { seedCosts } from '../../../tools/config/demo/costs.mjs';

const timeZone = 'America/Los_Angeles';
let home, root, store;
beforeEach(() => {
  home = renderDemoHousehold({ timeZone });
  root = path.join(home.dataDir, 'household/apps/demo/cost');
  store = new YamlCostDatastore({ dataRoot: root });
});
afterEach(() => { vi.restoreAllMocks(); home.dispose(); });

const tick = (time, dryRun = false) => seedCosts({
  dataDir: home.dataDir, now: new Date(time), today: time.slice(0, 10), timeZone, dryRun,
});
const january = () => store.findByPeriod(new Date('2027-01-01T00:00:00-08:00'), new Date('2027-01-02T00:00:00-08:00'));
const noon = '2027-01-01T12:00:00-08:00';

describe('isolated demo operating costs', () => {
  it('crosses New Year once without posting to finance or live billing', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected billing request'));
    const config = path.join(home.dataDir, 'household/household.yml');
    fs.writeFileSync(config, fs.readFileSync(config, 'utf8').replace('household_id: default', 'household_id: studio'));
    const outside = () => Object.fromEntries(Object.entries(snapshotTree(home.dataDir))
      .filter(([file]) => !file.startsWith('household/apps/demo/cost/') && file !== 'household/apps/demo/household-progress.yml'));
    const before = outside();
    expect(await tick('2026-12-31T22:00:00-08:00')).toEqual({ entries: 28 });
    await tick('2027-01-01T11:59:59-08:00');
    expect(await january()).toEqual([]);
    expect(await tick(noon)).toEqual({ entries: 1 });
    const rows = await january();
    expect(rows.map(row => row.id)).toEqual(['demo-cost-2027-01-01']);
    const [row] = rows;
    expect(row.occurredAt.toISOString()).toBe('2027-01-01T20:00:00.000Z');
    expect(row.category.toString()).toBe('demo/storage');
    expect(row.amount.amount).toBe(0.12);
    expect(row.amount.currency).toBe('USD');
    expect(row.entryType).toBe('usage');
    expect(row.description).toMatch(/simulated/i);
    expect(row.attribution.householdId).toBe('studio');
    expect(await tick('2027-01-01T12:01:00-08:00')).toEqual({ entries: 0 });
    expect(outside()).toEqual(before);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('previews costs without writing entries or advancing progress', async () => {
    const before = snapshotTree(home.dataDir);
    expect(await tick(noon, true)).toEqual({ entries: 28 });
    expect(snapshotTree(home.dataDir)).toEqual(before);
  });

  it('preserves an edited entry after a write before window close', async () => {
    await tick(noon);
    fs.unlinkSync(path.join(root, '../household-progress.yml'));
    const file = path.join(root, '2027-01/entries.yml');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('0.12', '0.45'));
    expect(await tick(noon)).toEqual({ entries: 0 });
    expect((await january())[0].amount.amount).toBe(0.45);
  });

  it('refuses a redirected cost root', async () => {
    fs.mkdirSync(path.dirname(root), { recursive: true });
    fs.symlinkSync(path.join(home.dataDir, 'household/finance'), root);
    const before = snapshotTree(home.dataDir);
    await expect(tick(noon)).rejects.toThrow();
    expect(snapshotTree(home.dataDir)).toEqual(before);
  });

  it.each(['entries: [', 'other: []', 'entries: null', 'entries: [{}]'])('refuses malformed history before saving any month (%s)', async contents => {
    fs.mkdirSync(path.join(root, '2027-01'), { recursive: true });
    fs.writeFileSync(path.join(root, '2027-01/entries.yml'), contents);
    const before = snapshotTree(home.dataDir);
    await expect(tick(noon)).rejects.toThrow();
    expect(snapshotTree(home.dataDir)).toEqual(before);
  });
});
