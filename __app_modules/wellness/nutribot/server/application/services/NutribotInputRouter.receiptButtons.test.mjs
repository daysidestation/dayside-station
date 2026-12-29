import { describe, expect, it, vi } from 'vitest';
import { NutribotInputRouter } from './NutribotInputRouter.mjs';
import { nutritionReceipt } from '../../../../health/server/domain/nutrition/services/nutritionReceipt.mjs';
import { NutritionReceiptRenderer } from '../../../../health/server/rendering/NutritionReceiptRenderer.mjs';

// IF10.3: a receipt already sent keeps its short codes, so every button a receipt can carry has to reach the
// use case it names, with the log it names. The receipts here are rendered, and their buttons are tapped as sent.
const LOG_ID = 'aB3dE5gH7j';
const log = extra => ({ id: LOG_ID, status: 'accepted', meal: { date: '2026-08-20', time: 'midday' }, metadata: {}, ...extra });
const rows = count => Array.from({ length: count }, (_, i) => ({ uuid: `row-${i}`, logId: LOG_ID, name: `Food ${i}`, grams: i + 1 }));
const receipt = ({ entry = log(), ledger = rows(2), interaction = null, limit } = {}) =>
  new NutritionReceiptRenderer().render(nutritionReceipt(entry, ledger, interaction), { limit });

function harness() {
  const calls = [];
  const useCase = name => ({ execute: vi.fn(async (input) => { calls.push([name, input]); return { restored: 1 }; }) });
  const useCases = Object.fromEntries(['accept', 'discard', 'revise', 'portion', 'restore'].map(name => [name, useCase(name)]));
  const router = new NutribotInputRouter({
    getAcceptFoodLog: () => useCases.accept, getDiscardFoodLog: () => useCases.discard,
    getReviseFoodLog: () => useCases.revise, getSelectUPCPortion: () => useCases.portion,
    getRestoreFoodLog: () => useCases.restore, getMealCoachingTrigger: () => null,
    getConversationStateStore: () => ({ clear: async conversationId => { calls.push(['clear', { conversationId }]); } }),
    getReceiptPublisher: () => ({ interaction: async (_userId, logUuid, value) => { calls.push(['interaction', { logUuid, value }]); } }),
  }, { logger: { debug() {}, info() {}, warn() {}, error() {} } });
  const tap = callbackData => router.handleCallback({ type: 'callback', platform: 'telegram', conversationId: 'chat', userId: 'sam',
    messageId: '1', payload: { callbackData } }, { sendMessage: async () => {}, updateMessage: async () => {} });
  return { calls, tap };
}

async function tapAll(sent) {
  const seen = [];
  for (const button of sent.choices.flat()) {
    const h = harness();
    const answer = await h.tap(button.callback_data);
    seen.push([button.text, ...h.calls.map(([name, input]) => [name, input.logUuid ?? null, ...(input.portionFactor ? [input.portionFactor] : [])]),
      ...(answer?.handled === false ? ['unhandled'] : [])]);
  }
  return seen;
}

describe('IF10.3: receipt buttons reach the use case they name', () => {
  it.each([
    ['pending', receipt({ entry: log({ status: 'pending', items: [{ name: 'Rice', grams: 100 }] }), ledger: [] }),
      [['✅ Confirm', ['accept', LOG_ID]], ['✏️ Edit', ['revise', LOG_ID]], ['↩️ Discard', ['discard', LOG_ID]]]],
    ['saved', receipt(), [['↩️ Undo', ['discard', LOG_ID]], ['✏️ Edit', ['revise', LOG_ID]]]],
    ['removed', receipt({ ledger: [] }), [['↩️ Restore', ['restore', LOG_ID]]]],
    ['waiting for a correction', receipt({ interaction: 'revision' }),
      [['Cancel edit', ['clear', null], ['interaction', LOG_ID]]]],
    ['applying an edit', receipt({ interaction: 'processing' }), [['⏳ Processing…', 'unhandled']]],
  ])('%s', async (_state, sent, expected) => {
    expect(await tapAll(sent)).toEqual(expected);
  });

  it('a barcode receipt sends its factor with every portion button', async () => {
    const seen = await tapAll(receipt({ entry: log({ metadata: { source: 'upc' } }) }));
    expect(seen.filter(([, call]) => call[0] === 'portion').map(([, [, id, factor]]) => [id, factor]))
      .toEqual([1, 0.25, 0.33, 0.5, 0.67, 0.75, 1.25, 1.5, 2, 3, 4].map(factor => [LOG_ID, factor]));
  });

  it('a clipped receipt keeps the same working buttons as a short one', async () => {
    const clipped = receipt({ ledger: rows(170), limit: 1000 });
    expect(clipped.text).toMatch(/Full entry in Health$/);
    expect(await tapAll(clipped)).toEqual(await tapAll(receipt()));
  });

  it('undo, then restore, gives back the receipt that was undone', async () => {
    const before = receipt({ ledger: rows(170), limit: 1000 });
    const removed = receipt({ entry: log({ status: 'deleted' }), ledger: [] });
    expect(removed.choices.flat().map(({ text }) => text)).toEqual(['↩️ Restore']);
    // Restore writes the ledger back. The capture can still say deleted: the ledger decides.
    expect(receipt({ entry: log({ status: 'deleted' }), ledger: rows(170), limit: 1000 })).toEqual(before);
  });

  it('every callback fits the 64 bytes Telegram allows', () => {
    for (const sent of [receipt(), receipt({ ledger: [] }), receipt({ entry: log({ metadata: { source: 'upc' } }) })]) {
      for (const { callback_data: data } of sent.choices.flat()) expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
    }
  });
});
