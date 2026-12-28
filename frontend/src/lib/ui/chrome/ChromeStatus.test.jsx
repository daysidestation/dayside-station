// @vitest-environment dayside-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ChromeStatus } from './ChromeStatus.jsx';

const availability = vi.hoisted(() => ({
  unavailable: false,
  unsubscribe: vi.fn(),
  subscribe: vi.fn(listener => {
    availability.listener = listener;
    return availability.unsubscribe;
  }),
  isUnavailable: () => availability.unavailable,
}));
vi.mock('../../backendAvailability.mjs', () => availability);

function recover() {
  availability.unavailable = false;
  availability.listener();
}

it('keeps the update from interrupting a save', () => {
  const update = vi.fn();
  const { rerender, unmount } = render(<ChromeStatus status={{ pending: 1, dirty: true, update }} />);
  act(() => {
    availability.unavailable = true;
    availability.listener();
  });
  expect(screen.getByRole('status')).toHaveTextContent('Reconnecting');
  act(recover);
  expect(screen.getByRole('status')).toHaveTextContent('Saving');
  expect(screen.queryByRole('button',{name:'Reload'})).toBeNull();
  rerender(<ChromeStatus status={{ pending: 0, dirty: true, update }} />);
  expect(screen.queryByRole('button',{name:'Reload'})).toBeNull();
  rerender(<ChromeStatus status={{ pending: 0, dirty: false, update }} />);
  expect(update).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
  expect(update).toHaveBeenCalledOnce();
  expect(availability.subscribe).toHaveBeenCalledOnce();
  unmount();
  expect(availability.unsubscribe).toHaveBeenCalledOnce();
});

it('retries a failed save once', () => {
  const retry = vi.fn();
  availability.unavailable = true;
  render(<ChromeStatus status={{ failed: 'Save failed', pending: 1, dirty: true, retry }} />);
  expect(screen.getByRole('status')).toHaveTextContent('Save failed');
  expect(retry).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Retry'}));
  expect(retry).toHaveBeenCalledOnce();
  availability.unavailable = false;
});
