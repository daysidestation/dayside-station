// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ScreenDataProvider } from '../data/ScreenDataProvider.jsx';
import { useScreenData } from '../data/useScreenData.js';
import { WidgetPlacement } from './Placement.jsx';

const Shape = () => <i data-testid="shape" />;
const sources = { days: { source: '/days' }, notes: { source: '/notes' } };
const meta = { label: 'Days', requires: [], optional: [], dataSources: ['days', 'notes'], placeholder: Shape };
let answers;
beforeEach(() => {
  answers = {};
  vi.stubGlobal('fetch', vi.fn(url => new Promise(resolve => {
    answers[url] = (data, ok = true) => resolve({ ok, status: ok ? 200 : 500, json: async () => data });
  })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const drawn = vi.fn();
function Days() {
  const days = useScreenData('days');
  drawn(days);
  return <p>{days?.count} days</p>;
}
const show = (extra = {}) => render(<ScreenDataProvider sources={sources}>
  <WidgetPlacement name="days" meta={{ ...meta, ...extra }} host={{ sources }}><Days /></WidgetPlacement>
</ScreenDataProvider>);

it('holds the declared shape until every source has answered, and never draws a guess', async () => {
  drawn.mockClear();
  show();
  await screen.findByTestId('shape');
  answers['/days']({ count: 3 });
  await vi.waitFor(() => expect(screen.getByTestId('shape')).toBeTruthy());
  expect(drawn).not.toHaveBeenCalled();
  answers['/notes']([]);
  await screen.findByText('3 days');
  expect(screen.queryByTestId('shape')).toBeNull();
  expect(drawn.mock.calls.every(([days]) => days?.count === 3)).toBe(true);
});

it('waits only for the sources it names', async () => {
  show({ waitsFor: ['days'] });
  await screen.findByTestId('shape');
  answers['/days']({ count: 4 });
  await screen.findByText('4 days');
});

it('keeps the space after a failure and reads again on Retry', async () => {
  show({ waitsFor: ['days'] });
  await screen.findByTestId('shape');
  answers['/days'](null, false);
  await screen.findByText('Couldn\u2019t load Days');
  expect(screen.getByTestId('shape').closest('.ds-slot__held')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  answers['/days']({ count: 5 });
  await screen.findByText('5 days');
});

it('stops waiting when the answer is null', async () => {
  show({ waitsFor: ['days'] });
  await screen.findByTestId('shape');
  answers['/days'](null);
  await vi.waitFor(() => expect(document.querySelector('.ds-slot--empty')).not.toBeNull());
  expect(screen.queryByText(/days/)).toBeNull();
});
