import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, cleanup } from '@testing-library/react';
import { CooldownNotice, ShutdownScreen, NOTICE_MS } from './CooldownNotice.jsx';

const target = 'school:portal';
const lockedUntil = '2026-12-17T18:04:00.000Z';

beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); });
afterEach(() => { cleanup(); vi.useRealTimers(); localStorage.clear(); });

describe('CooldownNotice', () => {
  it('shows the break-until line in the household timezone, then calls onDone after 3 s', () => {
    const onDone = vi.fn();
    render(<CooldownNotice lockedUntil={lockedUntil} hold={false} timezone="America/Los_Angeles" onDone={onDone} />);
    expect(screen.getByText('Too much button-mashing.')).toBeTruthy();
    expect(screen.getByText('Taking a break until 10:04 AM.')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(NOTICE_MS - 1); });
    expect(onDone).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(NOTICE_MS).toBe(3000);
  });

  it('a misconfigured timezone still shows a time rather than crashing', () => {
    render(<CooldownNotice lockedUntil={lockedUntil} hold={false} timezone="America/LosAngeles" onDone={() => {}} />);
    expect(screen.getByText(/^Taking a break until \d{1,2}:\d{2}\s?[AP]M\.$/)).toBeTruthy();
  });
});

describe('ShutdownScreen', () => {
  const friction = { locked: true, lockedUntil, source: 'friction', hold: false, kind: 'ime-toggle-burst', timezone: 'America/Los_Angeles' };

  it('friction lock shows the notice then blackout after 3 s', () => {
    render(<ShutdownScreen target={target} status={friction} />);
    expect(screen.getByTestId('cooldown-notice')).toBeTruthy();
    expect(screen.queryByTestId('shutdown-blackout')).toBeNull();
    act(() => { vi.advanceTimersByTime(3000); });
    expect(screen.queryByTestId('cooldown-notice')).toBeNull();
    expect(screen.getByTestId('shutdown-blackout')).toBeTruthy();
  });

  it('hold shows the rest-of-day line', () => {
    render(<ShutdownScreen target={target} status={{ ...friction, hold: true }} />);
    expect(screen.getByText('Too much button-mashing.')).toBeTruthy();
    expect(screen.getByText('Taking a break for the rest of the day.')).toBeTruthy();
    expect(screen.queryByText(/until/)).toBeNull();
  });

  it('nfc lock blacks out immediately', () => {
    render(<ShutdownScreen target={target} status={{ locked: true, lockedUntil, source: 'nfc', hold: false, kind: null }} />);
    expect(screen.getByTestId('shutdown-blackout')).toBeTruthy();
    expect(screen.queryByTestId('cooldown-notice')).toBeNull();
  });

  it('a lock with no source (older server) blacks out immediately', () => {
    render(<ShutdownScreen target={target} status={{ locked: true, lockedUntil }} />);
    expect(screen.getByTestId('shutdown-blackout')).toBeTruthy();
  });

  it('a reload during an active friction lock goes straight to blackout', () => {
    const first = render(<ShutdownScreen target={target} status={friction} />);
    act(() => { vi.advanceTimersByTime(3000); });
    first.unmount();
    render(<ShutdownScreen target={target} status={friction} />);
    expect(screen.getByTestId('shutdown-blackout')).toBeTruthy();
    expect(screen.queryByTestId('cooldown-notice')).toBeNull();
  });

  it('a new cooldown (a different lockedUntil) shows the notice again', () => {
    const first = render(<ShutdownScreen target={target} status={friction} />);
    act(() => { vi.advanceTimersByTime(3000); });
    first.unmount();
    render(<ShutdownScreen target={target} status={{ ...friction, lockedUntil: '2026-12-18T18:04:00.000Z' }} />);
    expect(screen.getByTestId('cooldown-notice')).toBeTruthy();
  });
});
