import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { YamlFinanceDatastore } from './YamlFinanceDatastore.mjs';

describe('YamlFinanceDatastore budget periods', () => {
  let root; let store;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-periods-'));
    store = new YamlFinanceDatastore({ configService: { getHouseholdPath: () => path.join(root, 'finance') } });
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('reads back the transactions of a period named by its start date', () => {
    store.saveTransactions('2026-01-01', [{ id: 1 }]);
    expect(store.getTransactions('2026-01-01')).toEqual([{ id: 1 }]);
  });

  const notDates = ['..', '../other', '2026-01-01/../../other', '2026-1-1', '', undefined, ['2026-01-01']];

  it.each(notDates)('reads only a period named YYYY-MM-DD, not %j', (period) => {
    expect(() => store.getTransactions(period)).toThrow(expect.objectContaining({ name: 'ValidationError' }));
  });

  it.each(notDates)('writes only a period named YYYY-MM-DD, not %j', (period) => {
    expect(() => store.saveTransactions(period, [{ id: 2 }])).toThrow(expect.objectContaining({ name: 'ValidationError' }));
    expect(fs.readdirSync(root)).toEqual([]);
  });
});
