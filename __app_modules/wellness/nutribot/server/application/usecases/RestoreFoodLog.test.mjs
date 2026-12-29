import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RestoreFoodLog } from './RestoreFoodLog.mjs';
import { FoodLogReview } from '../../../../health/server/application/nutrition/FoodLogReview.mjs';
import { nutritionReceipt } from '../../../../health/server/domain/nutrition/services/nutritionReceipt.mjs';
import { createNutriLog } from '../../../../health/server/nutrition-records.mjs';
import { YamlFoodLogDatastore } from '../../../../health/server/adapters/persistence/yaml/YamlFoodLogDatastore.mjs';
import { YamlNutriListDatastore } from '../../../../health/server/adapters/persistence/yaml/YamlNutriListDatastore.mjs';

const USER = 'member';

/** An accepted capture whose rows were then removed by Undo. */
async function undone({ moveTo = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-food-'));
  const logger = { info: vi.fn(), debug: vi.fn(), warn: vi.fn() };
  const foodLogs = new YamlFoodLogDatastore({ configService: { getUserDir: id => path.join(root, id) }, logger });
  const items = new YamlNutriListDatastore({ dataService: { user: { resolveDir: (relative, id) => path.join(root, id, relative) } }, logger });
  const review = new FoodLogReview({ foodLogs, items, logger });
  const log = createNutriLog({ userId: USER, conversationId: 'device:member',
    meal: { date: '2026-01-04', time: 'afternoon' },
    items: [{ id: 'soup000001', label: 'Soup', grams: 300, unit: 'g', amount: 300, icon: 'default', color: 'green',
      calories: 160, protein: 8, carbs: 20, fat: 4, fiber: 2, sugar: 1, sodium: 200, cholesterol: 0 }],
    timezone: 'America/Los_Angeles', timestamp: new Date('2026-01-04T20:00:00Z') });
  await foodLogs.save(log);
  await review.capture({ userId: USER, logUuid: log.id });
  if (moveTo) {
    const [row] = await items.findByLogId(USER, log.id);
    await items.update(USER, row.uuid, { date: moveTo });
  }
  await review.execute({ userId: USER, logUuid: log.id, action: 'discard' });
  expect((await foodLogs.findById(USER, log.id)).status).toBe('deleted');
  const refresh = vi.fn(async () => {});
  const restore = new RestoreFoodLog({ nutriListStore: items, reviewService: review, receipts: () => ({ refresh }), logger });
  const run = (extra = {}) => restore.execute({ userId: USER, conversationId: 'c', logUuid: log.id, ...extra });
  const status = async () => (await foodLogs.findById(USER, log.id)).status;
  const shown = async () => nutritionReceipt(await foodLogs.findById(USER, log.id), await items.findByDateRange(USER, '0001-01-01', '9999-12-31')).status;
  /** The next capture write fails, as when the process stops between the two files. */
  const failNextStatusWrite = () => vi.spyOn(foodLogs, 'save').mockRejectedValueOnce(new Error('disk full'));
  return { review, items, foodLogs, log, run, refresh, status, shown, failNextStatusWrite };
}

describe('RestoreFoodLog: the ledger decides the status (J16-A)', () => {
  it('restores the rows and the capture status', async () => {
    const f = await undone();
    expect(await f.run()).toEqual({ restored: 1, dates: ['2026-01-04'] });
    expect(await f.status()).toBe('accepted');
    expect(await f.shown()).toBe('saved');
  });

  it('interrupted before the status write: the receipt is right at once, and the next sweep corrects the capture', async () => {
    const f = await undone();
    f.failNextStatusWrite();
    expect((await f.run()).restored).toBe(1);
    expect(await f.status()).toBe('deleted');
    expect(await f.shown()).toBe('saved');
    expect(f.refresh).toHaveBeenCalledTimes(1);
    await f.review.recover(USER);
    expect(await f.status()).toBe('accepted');
  });

  it('a second tap after an interruption finishes the job and adds nothing', async () => {
    const f = await undone();
    f.failNextStatusWrite();
    await f.run();
    const sendMessage = vi.fn();
    expect(await f.run({ responseContext: { sendMessage } })).toEqual({ restored: 0, dates: [] });
    expect(await f.status()).toBe('accepted');
    expect(f.refresh).toHaveBeenCalledTimes(2);
    expect(await f.items.findByLogId(USER, f.log.id)).toHaveLength(1);
  });

  it('rows moved to another day come back on that day', async () => {
    const f = await undone({ moveTo: '2026-01-06' });
    expect(await f.run()).toEqual({ restored: 1, dates: ['2026-01-06'] });
    expect(await f.status()).toBe('accepted');
    expect((await f.items.findByDate(USER, '2026-01-06')).map(row => row.item)).toEqual(['Soup']);
    expect(await f.items.findByDate(USER, '2026-01-04')).toEqual([]);
  });

  it('a capture already moved to the monthly archive is restored, also after an interruption', async () => {
    const f = await undone();
    expect((await f.foodLogs.archiveOldLogs(USER, 1)).archived).toBe(1);
    f.failNextStatusWrite();
    await f.run();
    expect(await f.status()).toBe('deleted');
    await f.run({ responseContext: { sendMessage: vi.fn() } });
    expect(await f.status()).toBe('accepted');
    expect(await f.foodLogs.findAll(USER, { includeArchives: true })).toHaveLength(1);
  });

  it('an undone log with no ledger rows stays removed', async () => {
    const f = await undone();
    await f.review.recover(USER);
    expect(await f.status()).toBe('deleted');
    expect(await f.shown()).toBe('removed');
  });
});
