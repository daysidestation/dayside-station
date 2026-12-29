import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, act, render, screen, fireEvent } from '@testing-library/react';
import RewardCeremony from './RewardCeremony.jsx';
describe('RewardCeremony', () => {
  afterEach(() => { cleanup(); vi.useRealTimers(); });
  const awards = [
    { type: 'gems', learnerId: 'a', name: 'Ann', categoryId: 'race-champion', label: 'Race of the week', color: '#2e9e5b', kind: 'won', count: 1 },
    { type: 'pearls', learnerId: 'b', name: 'Ben', categoryId: 'perfect-sheet', label: 'Perfect worksheet', color: '#f2c94c', kind: 'earned', count: 2 },
  ];
  it('one card per award, plays its cue once, and dismisses once on tap or the clock', () => {
    vi.useFakeTimers();
    const onShow = vi.fn();
    const onDone = vi.fn();
    render(<RewardCeremony awards={awards} surface="t" onShow={onShow} onDone={onDone} />);
    expect(screen.getByText('Won it!')).toBeTruthy();
    expect(screen.getByText('+2 pearls')).toBeTruthy();
    expect(onShow).toHaveBeenCalledTimes(1);
    fireEvent.pointerDown(screen.getByTestId('reward-ceremony'));
    act(() => { vi.advanceTimersByTime(20000); });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith('tap');
  });

  it('two gems in one row for one child are two cards, each under its own rule', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const two = [
      { type: 'gems', learnerId: 'a', name: 'Ann', categoryId: 'reading', ruleId: 'reader-week', label: 'Story time 4 days', color: '#f2c94c', cadence: 'weekly', kind: 'earned', count: 1 },
      { type: 'gems', learnerId: 'a', name: 'Ann', categoryId: 'reading', ruleId: 'book-finished', label: 'Book finished', color: '#f2c94c', cadence: 'milestone', kind: 'earned', count: 1 },
    ];
    const { container } = render(<RewardCeremony awards={two} surface="t" onDone={() => {}} />);
    expect([...container.querySelectorAll('.reward-ceremony__label')].map((n) => n.textContent)).toEqual(['Story time 4 days', 'Book finished']);
    expect(errors.mock.calls.filter((c) => String(c[0]).includes('same key'))).toEqual([]);
    errors.mockRestore();
  });
});
