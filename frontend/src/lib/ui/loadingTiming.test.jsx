// @vitest-environment jsdom
import { StrictMode } from 'react';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DataSlot } from './DataSlot.jsx';
import { useLoadingRegion } from './useLoadingRegion.js';

const info = vi.hoisted(() => vi.fn());
vi.mock('./createAppLogger.js', () => ({ createAppLogger: () => ({ info, child: () => ({ info, warn() {} }) }) }));
afterEach(async () => {
  cleanup();
  await Promise.resolve();
  vi.useRealTimers();
  vi.restoreAllMocks();
  info.mockClear();
});
const Shape = () => <i />;
const slot = (outcome, props) => <StrictMode><DataSlot componentId="Demo" regionId="rows"
  name="private label" placeholder={Shape} outcome={outcome} {...props}>known</DataSlot></StrictMode>;
const complete = () => info.mock.calls.filter(([event]) => event === 'ui.loading.complete').map(([,data]) => data);

it('separates elapsed and painted time across failure, retry, fast answer and background refresh', async () => {
  let t = 0;
  vi.spyOn(performance,'now').mockImplementation(() => t);
  const view = render(slot('loading'));
  t = 160;
  const start = new Event('animationstart', { bubbles: true });
  Object.defineProperty(start,'animationName',{ value:'ds-slot-appear' });
  fireEvent(view.container.querySelector('.ds-slot__body'),start);
  t = 400;
  view.rerender(slot('failed'));
  view.rerender(slot('loading'));
  t = 450;
  view.rerender(slot('empty'));
  view.rerender(slot('loaded',{ refreshing:true }));
  expect(view.container.textContent).toContain('known');
  t = 700;
  view.rerender(slot('loaded',{ refreshFailed:true }));
  await Promise.resolve();
  expect(complete().map(({waitType,outcome,elapsedMs,visibleMs})=>[waitType,outcome,elapsedMs,visibleMs])).toEqual([
    ['api','failed',400,240], ['api','empty',50,0], ['refresh','failed',250,0],
  ]);
  expect(JSON.stringify(complete())).not.toContain('private label');
});

it('reports a pending wait and cancels it once on unmount, including missing shapes', async () => {
  vi.useFakeTimers();
  const view = render(slot('loading',{ placeholder:null }));
  vi.advanceTimersByTime(10000);
  expect(info).toHaveBeenCalledWith('ui.loading.pending',expect.objectContaining({ missing:true }));
  view.unmount();
  await Promise.resolve();
  expect(complete()).toMatchObject([{ outcome:'cancelled', elapsedMs:10000, missing:true }]);
});

it('times the owner once when a loading-only slot gives way to content', async () => {
  function Owner({ ready }) {
    const timing = useLoadingRegion('Owner','profile',ready ? 'loaded' : 'loading');
    return ready ? <b /> : slot('loading',{timing});
  }
  const view = render(<Owner />);
  view.rerender(<Owner ready />);
  await Promise.resolve();
  expect(complete()).toMatchObject([{ componentId:'Owner',regionId:'profile', outcome:'loaded' }]);
});

it('counts a successful replacement once across Strict Mode and hidden time', async () => {
  let t = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => t);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  function Owner({ outcome }) {
    const timing = useLoadingRegion('Owner', 'profile', outcome);
    return outcome === 'loading' ? slot('loading', { timing }) : <b>known</b>;
  }
  const view = render(<StrictMode><Owner outcome="loading" /></StrictMode>);
  t = 140;
  const start = new Event('animationstart', { bubbles: true });
  Object.defineProperty(start, 'animationName', { value: 'ds-slot-appear' });
  fireEvent(view.container.querySelector('.ds-slot__body'), start);
  t = 200;
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  t = 450;
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  t = 500;
  view.rerender(<StrictMode><Owner outcome="loaded" /></StrictMode>);
  await Promise.resolve();
  expect(complete()).toEqual([expect.objectContaining({
    componentId: 'Owner', regionId: 'profile', waitType: 'api',
    outcome: 'loaded', elapsedMs: 500, visibleMs: 110, missing: false,
  })]);
});
