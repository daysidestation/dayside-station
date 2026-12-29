// @vitest-environment node
import { expect, it } from 'vitest';
import { projectCloseSilver } from './settlementPlan.mjs';

const week = '2027-01-04';
const ref = 'close:kid:' + week;
const schedule = [{ terms: { week, silverToGold: 0.2 } }];
const preview = history => projectCloseSilver('kid', history, schedule, { legacy: true });
const debit = { kind: 'convert', ref, delta: -5, meta: { from: 'silver', to: 'gold', rate: 0.1, got: 0.45 } };
const credit = { kind: 'convert', currency: 'gold', ref: ref + ':gold', delta: 0.45 };

it('uses the legacy debit’s recorded credit and treats only its matching Gold half as complete', () => {
  expect(preview([debit, { ...credit, currency: 'pearls' }])).toEqual([
    { ref, week, beneficiary: 'kid', source: 'silver', rate: 0.1, debit: 5, creditMicros: 450000 },
  ]);
  expect(preview([debit, credit])).toEqual([]);
});

it('refuses the same impossible repair as a live conversion', () => {
  expect(() => preview([{ ...debit, meta: { ...debit.meta, got: 5 } }])).toThrow(/cannot repair/);
});
