import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { LoadingState, ErrorState, EmptyState } from './states.jsx';

const wrapper = ({ children }) => <MantineProvider>{children}</MantineProvider>;

describe('state triad', () => {
  it('LoadingState is aria-busy and decorative', () => {
    const { container } = render(<LoadingState label="log" />, { wrapper });
    expect(container.querySelector('.ds-state--loading').getAttribute('aria-busy')).toBe('true');
  });

  it('ErrorState shows the message and wires retry', () => {
    const retry = vi.fn();
    render(<ErrorState error={new Error('boom')} onRetry={retry} />, { wrapper });
    expect(screen.getByText(/boom/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(retry).toHaveBeenCalled();
  });

  it('ErrorState says what to do and keeps the raw answer closed under Details', () => {
    const error = Object.assign(new Error('HTTP 404: Not Found - {}'), { status: 404 });
    render(<ErrorState error={error} onRetry={() => {}} />, { wrapper });
    expect(screen.getByText('It is not set up yet, or it no longer exists.')).toBeTruthy();
    expect(screen.getByText(/HTTP 404/).closest('details').open).toBe(false);
  });

  it('ErrorState takes its own detail, retry label, class and heading level', () => {
    const { container } = render(
      <ErrorState error={new Error('boom')} onRetry={() => {}} title="Downloads unavailable" titleAs="h2"
        detail="This browser could not open its saved articles." retryLabel="Try again" className="mine" />, { wrapper });
    expect(screen.getByRole('heading', { level: 2, name: 'Downloads unavailable' })).toBeTruthy();
    expect(screen.getByText('This browser could not open its saved articles.')).toBeTruthy();
    expect(screen.queryByText(/Check the connection/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(container.querySelector('.ds-state--error.mine')).toBeTruthy();
  });

  it('LoadingState shows a visible line when given text', () => {
    render(<LoadingState label="headlines" text="Loading headlines…" />, { wrapper });
    expect(screen.getByText('Loading headlines…')).toBeTruthy();
  });

  it('ErrorState without onRetry throws (no dead ends)', () => {
    expect(() => render(<ErrorState error={new Error('x')} />, { wrapper })).toThrow(/onRetry/);
  });

  it('EmptyState renders title, hint, and action', () => {
    const act = vi.fn();
    render(<EmptyState title="Nothing yet" hint="Log something" action={{ label: 'Add', onClick: act }} />, { wrapper });
    expect(screen.getByText('Nothing yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(act).toHaveBeenCalled();
  });
});
