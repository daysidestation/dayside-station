/**
 * AUD02: the categorizer reports and keeps only changes the provider accepted.
 *
 * The provider here is a fake that refuses split lines the way the YNAB
 * adapter does (an error with code UNSUPPORTED_OPERATION). The store is an
 * in-memory fake that saves the batch the way the harvest does: only when
 * something was processed.
 */

import { vi, describe, it, expect, beforeEach } from 'vitest';
import { TransactionCategorizationService } from "../../../../__app_modules/money/finance/server/application/TransactionCategorizationService.mjs";

const SPLIT_ID = 'parent-1:line-2';

function refusal(id) {
  const error = new Error('A line of a split cannot be edited on its own');
  error.code = 'UNSUPPORTED_OPERATION';
  error.context = { id };
  return error;
}

function fakeProvider({ outage = () => false } = {}) {
  return {
    updateTransaction: vi.fn(async (id) => {
      if (String(id).includes(':')) throw refusal(id);
      if (outage(id)) throw new Error('provider unreachable');
      return { id };
    }),
  };
}

/** Saves a deep copy, as a file write would; `reload` reads that copy back. */
function fakeStore(config) {
  let saved = null;
  return {
    getCategorizationConfig: () => config,
    save: (rows) => { saved = JSON.parse(JSON.stringify(rows)); },
    reload: () => saved,
  };
}

/** The harvest's own step: categorize, then save the batch if anything was processed. */
async function harvestStep(service, store, rows) {
  const result = await service.categorize(rows);
  if (result.processed.length > 0) store.save(rows);
  return result;
}

const baseConfig = {
  validTags: ['Groceries', 'Transfer', 'Income'],
  chat: [{ role: 'system', content: 'Valid tags: __VALID_TAGS__' }],
};
const ruleConfig = {
  ...baseConfig,
  descriptionRules: [{ pattern: 'CASH SWEEP', rename: 'Cash Sweep', tag: 'Transfer' }],
};

describe('AUD02: only provider-confirmed changes are counted and kept', () => {
  let ai;
  let logger;

  beforeEach(() => {
    ai = { chatStructured: vi.fn(async () => ({ category: 'Groceries', friendlyName: 'Corner Market' })) };
    logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  });

  const build = (config, provider) => {
    const store = fakeStore(config);
    const service = new TransactionCategorizationService({ aiGateway: ai, transactionSource: provider, financeStore: store, logger });
    return { service, store };
  };

  it('rule path, mixed batch: the refused split line is not processed, not changed and not saved', async () => {
    const provider = fakeProvider();
    const { service, store } = build(ruleConfig, provider);
    const rows = [
      { id: '10', date: '2026-01-02', description: 'BANK CASH SWEEP', tagNames: [] },
      { id: SPLIT_ID, date: '2026-01-02', description: 'BANK CASH SWEEP', tagNames: ['Income'] },
    ];

    const result = await harvestStep(service, store, rows);

    expect(result.processed.map(p => p.id)).toEqual(['10']);
    expect(result.failed).toEqual([]);
    expect(result.skipped.map(t => t.id)).toContain(SPLIT_ID);
    expect(store.reload()).toEqual([
      { id: '10', date: '2026-01-02', description: 'Cash Sweep', tagNames: ['Transfer'], tags: 'Transfer' },
      { id: SPLIT_ID, date: '2026-01-02', description: 'BANK CASH SWEEP', tagNames: ['Income'] },
    ]);
    expect(ai.chatStructured).not.toHaveBeenCalled();
  });

  it('rule path: a refused split line alone processes nothing, so nothing is saved', async () => {
    const { service, store } = build(ruleConfig, fakeProvider());
    const rows = [{ id: SPLIT_ID, date: '2026-01-02', description: 'BANK CASH SWEEP', tagNames: ['Income'] }];

    const result = await harvestStep(service, store, rows);

    expect(result.processed).toEqual([]);
    expect(store.reload()).toBeNull();
    expect(rows[0]).toEqual({ id: SPLIT_ID, date: '2026-01-02', description: 'BANK CASH SWEEP', tagNames: ['Income'] });
  });

  it('rule path: the write is awaited, and a failed write leaves the row as it was and counts as failed', async () => {
    const provider = fakeProvider({ outage: () => true });
    const { service, store } = build(ruleConfig, provider);
    const rows = [{ id: '10', date: '2026-01-02', description: 'BANK CASH SWEEP', tagNames: [] }];

    const result = await harvestStep(service, store, rows);

    expect(result.processed).toEqual([]);
    expect(result.failed).toEqual([{ id: '10', date: '2026-01-02', description: 'BANK CASH SWEEP', reason: 'provider unreachable' }]);
    expect(rows[0]).toEqual({ id: '10', date: '2026-01-02', description: 'BANK CASH SWEEP', tagNames: [] });
    expect(store.reload()).toBeNull();
    // The rule owns this row; a failed rule write does not hand it to the LLM.
    expect(ai.chatStructured).not.toHaveBeenCalled();
  });

  it('rule path: a later run retries the row whose write failed', async () => {
    let down = true;
    const provider = fakeProvider({ outage: () => down });
    const { service } = build(ruleConfig, provider);
    const rows = [{ id: '10', date: '2026-01-02', description: 'BANK CASH SWEEP', tagNames: [] }];

    await service.categorize(rows);
    down = false;
    const second = await service.categorize(rows);

    expect(second.processed.map(p => p.id)).toEqual(['10']);
    expect(rows[0].description).toBe('Cash Sweep');
  });

  it('AI path: a refused split line is skipped, not failed, and stays unchanged', async () => {
    const provider = fakeProvider();
    const { service, store } = build(baseConfig, provider);
    const rows = [
      { id: '10', date: '2026-01-02', description: 'SQ *CORNER MKT', tagNames: [] },
      { id: SPLIT_ID, date: '2026-01-02', description: 'SQ *CORNER MKT', tagNames: [] },
    ];

    const result = await harvestStep(service, store, rows);

    expect(result.processed.map(p => p.id)).toEqual(['10']);
    expect(result.failed).toEqual([]);
    expect(result.skipped.map(t => t.id)).toContain(SPLIT_ID);
    expect(store.reload()[1]).toEqual({ id: SPLIT_ID, date: '2026-01-02', description: 'SQ *CORNER MKT', tagNames: [] });
  });

  it('a split line the provider refused once is set aside before the rule path and the AI path', async () => {
    const provider = fakeProvider();
    const { service } = build(ruleConfig, provider);
    const ruleRow = { id: SPLIT_ID, date: '2026-01-02', description: 'BANK CASH SWEEP', tagNames: ['Income'] };
    const aiRow = { id: 'parent-9:line-1', date: '2026-01-02', description: 'SQ *CORNER MKT', tagNames: [] };

    await service.categorize([ruleRow, aiRow]);
    expect(provider.updateTransaction).toHaveBeenCalledTimes(2);
    expect(ai.chatStructured).toHaveBeenCalledTimes(1);

    const second = await service.categorize([ruleRow, aiRow]);

    expect(provider.updateTransaction).toHaveBeenCalledTimes(2);
    expect(ai.chatStructured).toHaveBeenCalledTimes(1);
    expect(second.processed).toEqual([]);
    expect(second.failed).toEqual([]);
    expect(second.skipped.map(t => t.id)).toEqual([SPLIT_ID, 'parent-9:line-1']);
    expect(service.getUncategorized([ruleRow, aiRow])).toEqual([]);
  });

  it('preview leaves out a line the provider has refused, as apply does', async () => {
    const { service } = build(baseConfig, fakeProvider());
    const aiRow = { id: SPLIT_ID, date: '2026-01-02', description: 'SQ *CORNER MKT', tagNames: [] };
    await service.categorize([aiRow]);
    ai.chatStructured.mockClear();

    const preview = await service.preview([aiRow]);

    expect(preview).toEqual({ suggestions: [], failed: [] });
    expect(ai.chatStructured).not.toHaveBeenCalled();
  });

  it('AI path: a failed write (not a refusal) is failed, unchanged, and asked again next run', async () => {
    let down = true;
    const provider = fakeProvider({ outage: () => down });
    const { service } = build(baseConfig, provider);
    const rows = [{ id: '10', date: '2026-01-02', description: 'SQ *CORNER MKT', tagNames: [] }];

    const first = await service.categorize(rows);
    expect(first.processed).toEqual([]);
    expect(first.failed).toEqual([{ id: '10', date: '2026-01-02', description: 'SQ *CORNER MKT', reason: 'provider unreachable' }]);
    expect(rows[0]).toEqual({ id: '10', date: '2026-01-02', description: 'SQ *CORNER MKT', tagNames: [] });

    down = false;
    const second = await service.categorize(rows);
    expect(second.processed.map(p => p.id)).toEqual(['10']);
  });

  it('the account-scoped tag correction is also held back on a refused line', async () => {
    const provider = fakeProvider();
    const { service } = build({
      ...baseConfig,
      descriptionRules: [{ pattern: 'Acme', account: 'Brokerage', rename: 'Acme Pay', tag: 'Transfer' }],
    }, provider);
    const row = { id: SPLIT_ID, date: '2026-01-02', description: 'Acme Pay', accountName: 'Brokerage', tagNames: ['Income'] };

    const result = await service.categorize([row]);

    expect(result.processed).toEqual([]);
    expect(row.tagNames).toEqual(['Income']);
    expect(row.tags).toBeUndefined();
  });

  it('AUD06: a row the provider says it cannot edit costs no write and no LLM call, from the first run', async () => {
    const provider = { ...fakeProvider(), canUpdateTransaction: (id) => !String(id).includes(':') };
    const { service } = build(ruleConfig, provider);
    const ruleRow = { id: SPLIT_ID, date: '2026-01-02', description: 'BANK CASH SWEEP', tagNames: ['Income'] };
    const aiRow = { id: 'parent-9:line-1', date: '2026-01-02', description: 'SQ *CORNER MKT', tagNames: [] };

    const result = await service.categorize([ruleRow, aiRow]);

    expect(provider.updateTransaction).not.toHaveBeenCalled();
    expect(ai.chatStructured).not.toHaveBeenCalled();
    expect(result).toEqual({ processed: [], failed: [], skipped: [ruleRow, aiRow] });
    expect(await service.preview([ruleRow, aiRow])).toEqual({ suggestions: [], failed: [] });
    expect(service.getUncategorized([ruleRow, aiRow])).toEqual([]);
  });
});
