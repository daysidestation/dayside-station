import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { BootSurface, BootTiming, bootMarkDelays } from './BootSurface.jsx';
import { ErrorState } from './states.jsx';

describe('BootSurface', () => {
  it('is a busy status region with a mark and an optional status line', () => {
    render(<BootSurface tone="screen" status="Can’t reach the server. Retrying…" label="Checking access" />);
    const region = screen.getByRole('status', { name: 'Checking access' });
    expect(region.getAttribute('aria-busy')).toBe('true');
    expect(region.className).toContain('ds-boot--screen');
    expect(region.querySelector('.ds-boot__mark')).not.toBeNull();
    expect(screen.getByText('Can’t reach the server. Retrying…')).toBeTruthy();
  });

  it('holds an error state in place of the mark', () => {
    render(<BootSurface><ErrorState title="Can’t load this screen" error={{ message: 'The server isn’t answering.' }} onRetry={() => {}} /></BootSurface>);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(document.querySelector('.ds-boot__mark')).toBeNull();
  });

  it('keys the reveal and spin to page time so a later gate continues the same mark', () => {
    expect(bootMarkDelays(100)).toBe('500ms, -100ms');
    expect(bootMarkDelays(2500)).toBe('-1900ms, -300ms');
  });
});

it('starts visible time at the reveal and reuses an already visible mark', () => {
  const show = vi.fn();
  const boot = timing => <BootTiming.Provider value={timing}><BootSurface /></BootTiming.Provider>;
  const view = render(boot({ show }));
  const mark = document.querySelector('.ds-boot__mark');
  function start(animationName) {
    const event = new Event('animationstart', { bubbles: true });
    Object.defineProperty(event, 'animationName', { value: animationName });
    fireEvent(mark, event);
  }
  start('ds-spin');
  expect(show).not.toHaveBeenCalled();
  start('ds-fade-in');
  expect(show).toHaveBeenCalledWith(mark);
  const next = vi.fn();
  view.rerender(boot({ show: next }));
  expect(next).toHaveBeenCalledWith(mark);
});
