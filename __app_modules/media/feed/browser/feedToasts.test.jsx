// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { FeedToastHost, clearFeedToasts, hideFeedToast, showFeedToast } from './feedToasts.jsx';

describe('Feed toasts', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { act(() => clearFeedToasts()); vi.useRealTimers(); });

  test('shows title and message in a labelled live region, every toast an alert as the Mantine ones were', () => {
    render(<div className="ds-root"><FeedToastHost /></div>);
    act(() => { showFeedToast({ title: 'Saved', message: 'Change saved.' }); });
    act(() => { showFeedToast({ tone: 'error', title: 'Change not saved', message: 'Try again.' }); });
    expect(screen.getByRole('region', { name: 'Feed notifications' })).toBeTruthy();
    const alerts = screen.getAllByRole('alert');
    expect(alerts).toHaveLength(2);
    expect(alerts[0].textContent).toContain('Change saved.');
    expect(alerts[1].textContent).toContain('Change not saved');
    expect(screen.queryByRole('status')).toBeNull();
  });

  test('retires after 4s by default and after the stated duration otherwise', () => {
    render(<div className="ds-root"><FeedToastHost /></div>);
    act(() => { showFeedToast({ title: 'Quick', message: 'a' }); showFeedToast({ title: 'Undo-able', message: 'b', autoCloseMs: 5000 }); });
    act(() => { vi.advanceTimersByTime(3999); });
    expect(screen.queryByText('Quick')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.queryByText('Quick')).toBeNull();
    expect(screen.queryByText('Undo-able')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(1000); });
    expect(screen.queryByText('Undo-able')).toBeNull();
  });

  test('a toast with an action retires after 8s, and waits while the pointer or focus is on it', () => {
    render(<div className="ds-root"><FeedToastHost /></div>);
    act(() => { showFeedToast({ title: 'Updated', message: 'Change saved.', action: <button type="button">Undo</button> }); });
    act(() => { vi.advanceTimersByTime(7999); });
    expect(screen.queryByText('Updated')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.queryByText('Updated')).toBeNull();

    act(() => { showFeedToast({ title: 'Archived', message: 'Change saved.', action: <button type="button">Undo</button> }); });
    const alert = screen.getByRole('alert');
    fireEvent.pointerEnter(alert);
    act(() => { vi.advanceTimersByTime(20000); });
    expect(screen.queryByText('Archived')).toBeTruthy();
    fireEvent.pointerLeave(alert);
    act(() => { screen.getByRole('button', { name: 'Undo' }).focus(); });
    act(() => { vi.advanceTimersByTime(20000); });
    expect(screen.queryByText('Archived')).toBeTruthy();
    act(() => { screen.getByRole('button', { name: 'Undo' }).blur(); });
    act(() => { vi.advanceTimersByTime(8000); });
    expect(screen.queryByText('Archived')).toBeNull();
  });

  test('a newer toast does not restart an older toast countdown', () => {
    render(<div className="ds-root"><FeedToastHost /></div>);
    act(() => { showFeedToast({ title: 'First' }); });
    act(() => { vi.advanceTimersByTime(3000); });
    act(() => { showFeedToast({ title: 'Second' }); });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(screen.queryByText('First')).toBeNull();
    expect(screen.queryByText('Second')).toBeTruthy();
  });

  test('an action (Undo) sits in the alert beside Dismiss, and the close button dismisses', () => {
    const undo = vi.fn();
    render(<div className="ds-root"><FeedToastHost /></div>);
    act(() => { showFeedToast({ title: 'Archived', message: 'Change saved.', action: <button type="button" onClick={undo}>Undo</button> }); });
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Change saved.');
    expect(alert.contains(screen.getByRole('button', { name: 'Undo' }))).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(undo).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(screen.queryByText('Archived')).toBeNull();
  });

  test('showing an existing id updates in place; hide removes it', () => {
    render(<div className="ds-root"><FeedToastHost /></div>);
    act(() => { showFeedToast({ id: 'sync', title: 'Syncing', message: 'one' }); });
    act(() => { showFeedToast({ id: 'sync', title: 'Synced', message: 'two' }); });
    expect(screen.queryByText('Syncing')).toBeNull();
    expect(screen.getAllByText('Synced')).toHaveLength(1);
    act(() => hideFeedToast('sync'));
    expect(screen.queryByText('Synced')).toBeNull();
  });

  test('keeps at most five toasts, newest last', () => {
    render(<div className="ds-root"><FeedToastHost /></div>);
    act(() => { for (let i = 1; i <= 7; i += 1) showFeedToast({ title: `T${i}`, autoCloseMs: null }); });
    expect(screen.queryByText('T2')).toBeNull();
    expect(screen.getByText('T3')).toBeTruthy();
    expect(screen.getByText('T7')).toBeTruthy();
  });
});
