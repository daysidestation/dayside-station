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

it('counts the union of simultaneous shapes, suspends when none remain, and resumes on same-visit handoff', async () => {
  let t = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => t);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  function Owner({ names, outcome, scope }) {
    const timing = useLoadingRegion('Shared', 'slot', outcome, 'api', false, scope);
    return names.map(name => <DataSlot key={name} timing={timing} placeholder={Shape} name={name} outcome="loading" />);
  }
  const viewOf = (names, outcome = 'loading', scope = 1) =>
    <StrictMode><Owner names={names} outcome={outcome} scope={scope} /></StrictMode>;
  const view = render(viewOf(['list', 'rail']));
  const show = index => {
    const start = new Event('animationstart', { bubbles: true });
    Object.defineProperty(start, 'animationName', { value: 'ds-slot-appear' });
    fireEvent(view.container.querySelectorAll('.ds-slot__body')[index], start);
  };
  t = 140; show(0);
  t = 160; show(1);
  t = 200; view.rerender(viewOf(['rail']));
  t = 240; view.rerender(viewOf([]));
  t = 350; hidden.mockReturnValue(true); fireEvent(document, new Event('visibilitychange'));
  t = 400; view.rerender(viewOf(['phone']));
  t = 540; show(0);
  t = 600; hidden.mockReturnValue(false); fireEvent(document, new Event('visibilitychange'));
  t = 630; view.rerender(viewOf(['phone'], 'loading', 2));
  await Promise.resolve();
  t = 700; view.rerender(viewOf([],'loaded', 2));
  await Promise.resolve();
  expect(complete()).toMatchObject([
    { outcome: 'cancelled', elapsedMs: 630, visibleMs: 130 },
    { outcome: 'loaded', elapsedMs: 70, visibleMs: 70 },
  ]);
});
