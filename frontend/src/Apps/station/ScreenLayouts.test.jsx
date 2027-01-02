// @vitest-environment dayside-dom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { afterEach, expect, it, vi } from 'vitest';
import { ScreenLayouts } from './ScreenLayouts.jsx';

const info = vi.hoisted(() => vi.fn());
vi.mock('../../lib/ui/createAppLogger.js', () => ({ createAppLogger: () => ({ info }) }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
it('distinguishes pending, malformed, refresh and empty layout answers', () => {
  const view = resource => <MemoryRouter><MantineProvider><ScreenLayouts resource={resource} /></MantineProvider></MemoryRouter>;
  const { container, rerender } = render(view({ loading: true }));
  expect(container.querySelector('.ds-slot--loading li')).toBeTruthy();
  rerender(view({ data: {} }));
  expect(screen.getByRole('alert')).toBeVisible();
  const data = { screens: [{ id: 'one', name: 'Wall' }] };
  for (const state of [{ loading: true }, { error: { status: 500 } }]) {
    rerender(view({ data, ...state }));
    expect(screen.getByText('Wall')).toBeVisible();
  }
  rerender(view({ data: { screens: [] } }));
  expect(screen.getByText('No saved screen layouts')).toBeVisible();
  expect(info).toHaveBeenCalledWith('ui.loading.complete', expect.objectContaining({
    componentId: 'ScreenLayouts', regionId: 'layouts', waitType: 'refresh', outcome: 'failed',
  }));
});

it('reports failure when access removes the panel before the first answer', () => {
  const { rerender, container } = render(<ScreenLayouts resource={{ loading: true }} />);
  rerender(<ScreenLayouts resource={{ error: { status: 403 } }} />);
  const reservation = container.querySelector('.station-layouts[inert]');
  expect(reservation).toHaveAttribute('aria-hidden', 'true');
  expect(reservation.textContent).toBe('');
  expect(reservation.querySelector('a,button,[tabindex]')).toBeNull();
  expect(info).toHaveBeenCalledWith('ui.loading.complete', expect.objectContaining({
    componentId: 'ScreenLayouts', regionId: 'layouts', outcome: 'failed',
  }));
});
