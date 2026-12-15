import { renderHook, act, waitFor } from '@testing-library/react';
import { useFinanceData } from "./useFinanceData.mjs";
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";

vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: vi.fn() }));

const SAMPLE = {
  budgets: { '2026-01-01': { budgetStart: '2026-01-01' } },
  mortgage: { balance: 100000 }
};

describe('useFinanceData', () => {
  beforeEach(() => { DaysideAPI.mockReset(); });

  test('loads budgets and mortgage together on mount', async () => {
    DaysideAPI.mockResolvedValueOnce(SAMPLE);
    const { result } = renderHook(() => useFinanceData());
    await waitFor(() => expect(result.current.data).toEqual(SAMPLE));
    expect(result.current.error).toBeNull();
    expect(DaysideAPI).toHaveBeenCalledWith('api/v1/finance/data');
  });

  test('surfaces a failed load as error state (no infinite Loading)', async () => {
    DaysideAPI.mockRejectedValueOnce(new Error('HTTP 500'));
    const { result } = renderHook(() => useFinanceData());
    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.error.source).toBe('load');
    expect(result.current.error.error).toBeTruthy();
    expect(result.current.data).toBeNull();
  });

  test('refresh POSTs /refresh then reloads BOTH budgets and mortgage', async () => {
    DaysideAPI.mockResolvedValueOnce(SAMPLE); // mount load
    const { result } = renderHook(() => useFinanceData());
    await waitFor(() => expect(result.current.data).toEqual(SAMPLE));

    const refreshed = {
      budgets: { '2026-01-01': { budgetStart: '2026-01-01', changed: true } },
      mortgage: { balance: 99000 }
    };
    DaysideAPI.mockResolvedValueOnce({ ok: true }); // POST refresh
    DaysideAPI.mockResolvedValueOnce(refreshed);    // reload
    await act(() => result.current.refresh());

    expect(DaysideAPI).toHaveBeenCalledWith('api/v1/finance/refresh', {}, 'POST');
    expect(result.current.data).toEqual(refreshed); // mortgage updated too — audit 2.2
    expect(result.current.refreshing).toBe(false);
  });

  test('a failed refresh clears the refreshing flag and sets error', async () => {
    DaysideAPI.mockResolvedValueOnce(SAMPLE);
    const { result } = renderHook(() => useFinanceData());
    await waitFor(() => expect(result.current.data).toEqual(SAMPLE));

    DaysideAPI.mockRejectedValueOnce(new Error('refresh boom'));
    await act(() => result.current.refresh());
    expect(result.current.refreshing).toBe(false);
    expect(result.current.error).toBeTruthy();
    expect(result.current.error.source).toBe('refresh');
    expect(result.current.error.error).toBeTruthy();
  });
});
