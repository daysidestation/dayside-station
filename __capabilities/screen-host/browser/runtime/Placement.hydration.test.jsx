// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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

const info = vi.hoisted(() => vi.fn());
vi.mock('#frontend/lib/ui/createAppLogger.js', () => ({ createAppLogger: () => ({ info, child: () => ({ info, warn() {} }) }) }));
const complete = () => info.mock.calls.filter(([event]) => event === 'ui.loading.complete').map(([,data]) => data);

it('tracks fast, replaced, failed and retried reads only for the selected source', async () => {
  info.mockClear();
  const actions = React.createRef();
  const mount = config => <React.StrictMode><ScreenDataProvider sources={config} actionsRef={actions}>
    <WidgetPlacement name="days" meta={{...meta, waitsFor:['days']}} host={{sources:config}}><Days /></WidgetPlacement>
  </ScreenDataProvider></React.StrictMode>;
  const view = render(mount(sources));
  const read = () => { act(() => { void actions.current.refetch('days'); }); };
  const settle = async (data, ok = true) => act(async () => answers['/days'](data, ok));
  await settle({ count: 1 });
  expect(complete()).toMatchObject([{waitType:'host', outcome:'loaded', visibleMs:0}]);
  read();
  const late = answers['/days'];
  read();
  await settle(null, false);
  expect(screen.getByText('1 days')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toContain('Couldn’t refresh Days');
  fireEvent.click(screen.getByRole('button',{name:'Retry'}));
  expect(screen.queryByTestId('shape')).toBeNull();
  await settle({count:2});
  await act(async () => late({count:3}));
  expect(screen.getByText('2 days')).toBeTruthy();
  read();
  view.rerender(mount({ days:{source:'/other'} }));
  expect(screen.queryByText('2 days')).toBeNull();
  expect(screen.getByTestId('shape')).toBeTruthy();
  await act(async () => answers['/other'](null));
  expect(complete().map(e => [e.waitType,e.outcome,e.visibleMs])).toEqual([
    ['host','loaded',0], ['refresh','cancelled',0], ['refresh','failed',0], ['refresh','loaded',0],
    ['refresh','cancelled',0], ['host','empty',0],
  ]);
  expect(new Set(complete().map(e => e.waitId)).size).toBe(6);
});

it('does not start a clock or reserve a shape for an empty wait list', async () => {
  info.mockClear();
  show({waitsFor:[]});
  await act(async () => answers['/days'](null,false));
  expect(screen.queryByTestId('shape')).toBeNull();
  expect(complete()).toEqual([]);
});
