import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { LogTable } from "./LogTable.jsx";
import { UNCOUNTED_STATUSES, sumCounted } from "../../portable/contracts/nutrition/countedRows.mjs";

// The log's subtotals fold with the shared contract the server folds with, using a day that
// has one row of every uncounted status, so a regression shows up as a number. The server
// side is pinned in BudgetService.test.mjs.

const wrapper = ({ children }) => <MantineProvider>{children}</MantineProvider>;

const COUNTS = [
  { uuid: 'a', name: 'Eggs', calories: 140, protein: 12, carbs: 1, fat: 10 },
  { uuid: 'b', name: 'Toast', calories: 90, protein: 3, carbs: 17, fat: 1, settled: false },
];
const DOES_NOT = UNCOUNTED_STATUSES.map((status, i) => ({
  uuid: `x${i}`, name: `Ghost ${status}`, status,
  calories: 1000, protein: 100, carbs: 100, fat: 100,
}));
const ROWS = [...COUNTS, ...DOES_NOT];

const byBucket = new Map([
  ['morning', ROWS], ['afternoon', []], ['evening', []], ['night', []], [null, []],
]);

describe('one fold for the whole day', () => {
  it('the shared contract is the arithmetic the log is measured against', () => {
    expect(Math.round(sumCounted(ROWS, 'calories'))).toBe(230);
    expect(Math.round(sumCounted(ROWS, 'protein'))).toBe(15);
  });

  it('the per-meal kcal subtotal drops every uncounted row', () => {
    render(<LogTable byBucket={byBucket} sessions={[]} onRowTap={() => {}} />, { wrapper });
    expect(screen.getByText('230 kcal')).toBeTruthy();
  });

  it('the per-meal macro subtotal drops every uncounted row', () => {
    render(<LogTable byBucket={byBucket} sessions={[]} onRowTap={() => {}} />, { wrapper });
    expect(screen.getByRole('img', { name: 'Protein: 15 grams' })).toHaveTextContent('15');
    expect(screen.getByRole('img', { name: 'Carbs: 18 grams' })).toHaveTextContent('18');
    expect(screen.getByRole('img', { name: 'Fat: 11 grams' })).toHaveTextContent('11');
  });

  it('an UNSETTLED row still counts — settlement is a review axis, not a totals one', () => {
    expect(COUNTS.some((row) => row.settled === false)).toBe(true);
    expect(sumCounted([{ protein: 3, settled: false }], 'protein')).toBe(3);
  });
});
