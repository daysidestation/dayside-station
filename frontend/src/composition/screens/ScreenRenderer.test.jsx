// @vitest-environment dayside-dom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const file = vi.hoisted(() => ({ data: null }));
vi.mock('./useScreenConfig.js', async original => ({
  ...await original(), useScreenConfig: () => ({ data: file.data, status: 'ready', error: null, retry: () => {} }),
}));
vi.mock('../../lib/api.mjs', async original => ({ ...await original(), DaysideAPI: vi.fn(async () => ({})) }));

const { ScreenRenderer } = await import('./ScreenRenderer.jsx');
afterEach(cleanup);

// The setting once named a variable of the component above, so only the pages that switched it on crashed.
it.each([undefined, false, true])('draws a screen with refreshWhenIdle: %s', async (refreshWhenIdle) => {
  file.data = { screen: 'den', route: '/screen/den', refreshWhenIdle, websocket: { commands: true, publishState: true, guardrails: { device: 'den-tv' } },
    layout: { direction: 'row', children: [] } };
  const view = render(<MemoryRouter><ScreenRenderer screenId="den" /></MemoryRouter>);
  await waitFor(() => expect(view.container.querySelector('.screen-root')).toBeTruthy());
  expect(screen.queryByText(/not defined|went wrong/i)).toBeNull();
});

it('uses each configured menu on the same screen renderer', async () => {
  const { DaysideAPI } = await import('../../lib/api.mjs');
  const configure = (id, source) => {
    file.data = {
      screen: id, route: '/screen/' + id,
      layout: { direction: 'row', children: [{ widget: 'menu', props: { source } }] },
    };
    return <MemoryRouter><ScreenRenderer screenId={id} /></MemoryRouter>;
  };
  const view = render(configure('synthetic-east', 'synthetic-books'));
  await waitFor(() => expect(DaysideAPI).toHaveBeenCalledWith('api/v1/list/watchlist/synthetic-books/recent_on_top'));
  view.rerender(configure('synthetic-west', 'synthetic-films'));
  await waitFor(() => expect(DaysideAPI).toHaveBeenCalledWith('api/v1/list/watchlist/synthetic-films/recent_on_top'));
});
