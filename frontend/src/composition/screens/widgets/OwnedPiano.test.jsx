// @vitest-environment dayside-dom
import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEVICE_SCREENS_TOPIC } from '@shared-contracts/media/topics.mjs';
import { wsService } from '../../../services/WebSocketService.js';
import { ScreenCompanion, useScreenPair, usePianoGrant } from '../../../../../__capabilities/screen-host/browser/companion.mjs';
import { PianoOwnership } from '../../../../../__capabilities/screen-host/browser/piano.mjs';
import { ScreenOverlayProvider } from '../../../../../__capabilities/screen-host/browser/overlays.mjs';
import { PipManager } from '../../../../../__capabilities/screen-host/browser/pip.mjs';
import { PairedPracticeContext } from '../../../../../__app_modules/learning/piano/browser/widget.mjs';
import OwnedPiano, { PianoResumeProvider, PianoResumeOverlay } from './OwnedPiano.jsx';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', async original => ({ ...await original(), DaysideAPI: api }));
vi.mock('../../../../../__capabilities/screen-host/browser/companion/useOtherScreen.js', () => ({
  useOtherScreen: () => React.useMemo(() => ({ activity: { id: 'p', name: 'piano', payload: {} }, items: [], seenAt: Date.now(), readAt: Date.now() }), []),
}));
vi.mock('../../../../../__app_modules/learning/piano/browser/widget.mjs', async () => ({
  ...await import('../../../../../__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/pairedPracticeClient.js'),
  ...await import('../../../../../__app_modules/learning/piano/browser/reopenGame.js'),
  PianoVisualizer({ initialGame }) {
    practice = React.useContext(PairedPracticeContext);
    React.useEffect(() => {
      mounts++;
      const menu = () => menus++;
      window.addEventListener('keydown', menu);
      return () => { order.push('unmounted'); window.removeEventListener('keydown', menu); };
    }, []);
    return <p data-initial={initialGame}>coach</p>;
  },
}));

const lead = { screens: [{ page: 'tv', role: 'sidecar' }, { page: 'desk', role: 'main' }], ready: true, epoch: 'e', revision: 1, companion: { activities: { piano: 'show' } } };
const passive = { ...lead, screens: [{ page: 'tv', role: 'main' }, { page: 'desk', role: 'sidecar' }] };
const reply = body => ({ instanceId: body.instanceId, generation: 'g', sessionId: 's', ttlMs: 12000, epoch: 'e', revision: 1 });
let mounts, menus, order, owner, status, practice;
function Host({ duplicate = false }) {
  const pair = useScreenPair('desk');
  owner = usePianoGrant('desk', pair);
  return <PianoOwnership.Provider value={owner}>
    <PianoResumeProvider>
      <OwnedPiano />
      {duplicate && <OwnedPiano />}
    </PianoResumeProvider>
    <ScreenCompanion pair={pair} live={{ piano: () => <p>notes</p> }} />
  </PianoOwnership.Provider>;
}
const tick = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const tell = data => act(() => wsService._dispatch({ topic: DEVICE_SCREENS_TOPIC('desk'), data }));
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(wsService, 'connect').mockImplementation(() => {});
  vi.spyOn(wsService, 'onStatusChange').mockImplementation(fn => { status = fn; return () => {}; });
  mounts = menus = 0;
  order = [];
  api.mockReset().mockImplementation(async (url, body) => {
    if (url.endsWith('paired-practice')) return { checkpoint: null, sequence: 0 };
    if (!body) return lead;
    order.push(body.op);
    return reply(body);
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

it('coldStart', async () => {
  api.mockRejectedValueOnce(new Error('offline'));
  render(<Host />);
  expect(mounts).toBe(0);
  await tick(0);
  expect(owner.mode).toBe('waiting');
  expect(mounts).toBe(0);
});
it('standalone', async () => {
  api.mockResolvedValueOnce({ screens: [], ready: true });
  render(<Host />);
  await tick(0);
  expect(mounts).toBe(1);
  expect(order).toEqual([]);
});
it('companion', async () => {
  api.mockResolvedValueOnce(passive);
  render(<Host />);
  await tick(0);
  await tick(2000);
  window.dispatchEvent(new KeyboardEvent('keydown'));
  expect({ menus, coaches: mounts, liveViews: screen.queryAllByText('notes').length }).toEqual({ menus: 0, coaches: 0, liveViews: 1 });
  expect(order).toEqual(['observe', 'observe']);
});
it('lateRenewal', async () => {
  render(<Host />);
  await tick(0);
  expect(mounts).toBe(1);
  const original = owner;
  let finish;
  api.mockImplementation((_, body) => new Promise(resolve => { finish = () => resolve(reply(body)); }));
  await tick(2000);
  await tick(8999);
  expect(original.isCurrent()).toBe(true);
  await tick(1);
  await act(async () => finish());
  expect(owner.mode).toBe('passive');
  expect(original.isCurrent()).toBe(false);
  expect(mounts).toBe(1);
});
it('keeps the same subtree on renewal and releases after teardown', async () => {
  render(<Host />);
  await tick(0);
  const original = owner;
  await tick(6000);
  expect(order).toEqual(['claim', 'renew', 'renew', 'renew']);
  expect(owner).toBe(original);
  expect(mounts).toBe(1);
  tell({ ...passive, revision: 2 });
  tell(lead);
  await tick(0);
  expect(owner.mode).toBe('passive');
  expect(order.indexOf('release')).toBeGreaterThan(order.indexOf('unmounted'));
  expect(original.isCurrent()).toBe(false);
});
it('checks elapsed time before timers resume', async () => {
  render(<Host />);
  await tick(0);
  vi.setSystemTime(Date.now() + 11000);
  expect(owner.isCurrent()).toBe(false);
});
it('revalidates after reconnect and ignores replies from before a restart', async () => {
  let resolve;
  api.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  render(<Host />);
  api.mockResolvedValueOnce({ ...passive, epoch: 'new', revision: 0 });
  act(() => { status({ connected: true }); status({ connected: false }); status({ connected: true }); });
  await tick(0);
  resolve(lead);
  await tick(0);
  expect(mounts).toBe(0);
  expect(owner.mode).toBe('passive');
});

it('rejects a successful renewal before the overdue expiry task runs', async () => {
  render(<Host />);
  await tick(0);
  let finish;
  api.mockImplementationOnce((_, body) => new Promise(done => { finish = () => done(reply(body)); }));
  await tick(2000);
  vi.setSystemTime(Date.now() + 9000);
  await act(async () => finish());
  expect(owner.mode).toBe('passive');
  expect(screen.queryByText('coach')).toBeNull();
});

it('ignores a claim superseded by a newer election', async () => {
  let finish;
  api.mockResolvedValueOnce(lead).mockImplementationOnce((_, body) => new Promise(done => { finish = () => done(reply(body)); }));
  render(<Host />);
  await tick(0);
  tell({ ...passive, revision: 2 });
  await act(async () => finish());
  expect(mounts).toBe(0);
  expect(owner.mode).toBe('passive');
});

it('never arms the second tab when its claim conflicts', async () => {
  api.mockResolvedValueOnce(lead).mockRejectedValueOnce({ status: 409 });
  render(<Host />);
  await tick(0);
  expect(mounts).toBe(0);
  expect(owner.mode).toBe('passive');
});

it('keeps the piano when every renewal is answered after the next was sent', async () => {
  render(<Host />);
  await tick(0);
  const original = owner;
  api.mockImplementation((_, body) => { order.push(body.op); return new Promise(done => setTimeout(() => done(reply(body)), 5000)); });
  await tick(30_000);
  expect(owner).toBe(original);
  expect(mounts).toBe(1);
  expect(order).not.toContain('release');
});

it('takes a claim that is answered late, and asks only once meanwhile', async () => {
  api.mockResolvedValueOnce(lead).mockImplementationOnce((_, body) => { order.push(body.op); return new Promise(done => setTimeout(() => done(reply(body)), 5000)); });
  render(<Host />);
  await tick(0);
  await tick(4900);
  expect(order).toEqual(['claim']);
  await tick(200);
  expect(mounts).toBe(1);
});

it('hands back a claim it cannot use, so that it is not its own rival', async () => {
  let finish;
  api.mockResolvedValueOnce(lead).mockImplementationOnce((_, body) => new Promise(done => { finish = () => done(reply(body)); }));
  render(<Host />);
  await tick(0);
  tell({ ...passive, revision: 2 });
  await act(async () => finish());
  expect(order.filter(op => op === 'release')).toHaveLength(1);
});

it('mounts just one visualizer when two surfaces share a grant', async () => {
  render(<Host duplicate />);
  await tick(0);
  window.dispatchEvent(new KeyboardEvent('keydown'));
  expect(mounts).toBe(1);
  expect(menus).toBe(1);
});

it('keeps an explicitly unpaired exercise mounted through revalidation', async () => {
  const alone = { screens: [], ready: true };
  api.mockResolvedValueOnce(alone);
  render(<Host />);
  await tick(0);
  expect(mounts).toBe(1);
  let finish;
  api.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  act(() => { status({ connected: true }); status({ connected: false }); status({ connected: true }); });
  expect(owner.mode).toBe('standalone');
  await act(async () => finish(alone));
  expect(mounts).toBe(1);
  expect(order).toEqual([]);
});

it.each([false, true])('waits for the checkpoint and opens one office game (layout widget = %s)', async layout => {
  const grant = reply({ instanceId: 'page' });
  const owner = { grant, isCurrent: () => true };
  let finish;
  api.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  render(<PianoOwnership.Provider value={owner}>
    <PianoResumeProvider>
      <ScreenOverlayProvider>
        <PipManager>
          <PianoResumeOverlay />
          {layout && <div data-testid="layout"><OwnedPiano /></div>}
        </PipManager>
      </ScreenOverlayProvider>
    </PianoResumeProvider>
  </PianoOwnership.Provider>);
  expect(mounts).toBe(0);
  expect(api).toHaveBeenCalledWith('api/v1/piano/paired-practice', {}, 'GET', { headers: {
    'X-Piano-Session': 's', 'X-Piano-Instance': 'page', 'X-Piano-Generation': 'g',
  } });
  await act(async () => finish({ sequence: 8, checkpoint: { learnerId: 'kid', selection: {} } }));
  expect(screen.getByText('coach').dataset.initial).toBe('sheet-music');
  expect(Boolean(screen.getByText('coach').closest('[data-testid="layout"]'))).toBe(layout);
  expect(mounts).toBe(1);
});

it.each(['checkers', null])('after a reload, opens the game somebody had just picked, and only then (%s)', async game => {
  const kept = new Map(game ? [['dayside.piano.reopen', JSON.stringify({ gameId: game, at: Date.now() })]] : []);
  Object.defineProperty(window, 'sessionStorage', { configurable: true,
    value: { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: k => kept.delete(k) } });
  const owner = { grant: reply({ instanceId: 'page' }), isCurrent: () => true };
  render(<PianoOwnership.Provider value={owner}>
    <PianoResumeProvider><ScreenOverlayProvider><PipManager><PianoResumeOverlay /></PipManager></ScreenOverlayProvider></PianoResumeProvider>
  </PianoOwnership.Provider>);
  await tick(0);
  expect(mounts).toBe(game ? 1 : 0);
  if (game) expect(screen.getByText('coach').dataset.initial).toBe('checkers');
  expect(kept.size).toBe(0);
});

it.each(['socket first', 'renewal first'])('keeps the original deadline across a display report (%s)', async order => {
  render(<Host />);
  await tick(0);
  const original = owner;
  let finish;
  api.mockImplementationOnce((_, body) => new Promise(resolve => {
    finish = () => resolve({ ...reply(body), revision: order === 'socket first' ? 1 : 2 });
  }));
  await tick(2000);
  if (order === 'socket first') tell({ ...lead, revision: 2 });
  await act(async () => { finish(); });
  if (order === 'renewal first') tell({ ...lead, revision: 2 });
  api.mockRejectedValue(new Error('offline'));
  await tick(8999);
  expect(owner).toBe(original);
  expect(original.isCurrent()).toBe(true);
  expect(mounts).toBe(1);
  await tick(1);
  expect(original.isCurrent()).toBe(false);
  expect(screen.queryByText('coach')).toBeNull();
});

const events = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/ui/createAppLogger.js', () => ({
  createAppLogger: () => ({ info: events, child: () => ({ info: events, warn() {} }) }),
}));
const completions = () => events.mock.calls.filter(([event]) => event === 'ui.loading.complete').map(([, data]) => data);
const paired = generation => ({ grant: { ...reply({ instanceId: 'page' }), generation }, isCurrent: () => true });
const placement = value => <PianoOwnership.Provider value={value}>
  <PianoResumeProvider><OwnedPiano /><OwnedPiano /></PianoResumeProvider>
</PianoOwnership.Provider>;

it.each([401, 403])('stops checkpoint reads on %s until a fresh grant', async status => {
  events.mockClear();
  api.mockRejectedValueOnce({ status });
  const view = render(placement(paired('one')));
  await tick(3000);
  expect(api).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('alert').textContent).toMatch(/access/i);
  expect(screen.queryByRole('button')).toBeNull();
  view.rerender(placement(paired('two')));
  await tick(0);
  expect(screen.getByText('coach')).toBeTruthy();
  expect(completions().map(x => x.outcome)).toEqual(['failed', 'empty']);
});

it('times the selected checkpoint once and ignores late ownership', async () => {
  events.mockClear();
  const old = Promise.withResolvers();
  api.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ checkpoint: { learnerId: 'sample' }, sequence: 2 });
  const view = render(placement(paired('first')));
  expect(view.container.querySelectorAll('.ds-slot--loading .keyboard-container')).toHaveLength(1);
  await tick(10000);
  expect(events).toHaveBeenCalledWith('ui.loading.pending', expect.objectContaining({ regionId: 'checkpoint' }));
  view.rerender(placement(paired('next')));
  await tick(0);
  old.resolve({ checkpoint: null, sequence: 0 });
  await tick(0);
  expect(screen.getByText('coach').dataset.initial).toBe('sheet-music');
  expect(completions().map(x => x.outcome)).toEqual(['cancelled', 'loaded']);
  expect(completions()[1]).toMatchObject({ componentId: 'OwnedPiano', regionId: 'checkpoint', visibleMs: 0, missing: false });
});

it('automatically recovers transient failures and cancels retries at revocation', async () => {
  api.mockRejectedValueOnce({ status: 503 });
  const view = render(placement(paired('one')));
  await tick(0);
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  await tick(1000);
  expect(mounts).toBe(1);
  api.mockRejectedValueOnce({ status: 503 });
  view.rerender(placement(paired('two')));
  await tick(0);
  view.rerender(placement({ grant: null, isCurrent: () => false }));
  await tick(2000);
  expect(api).toHaveBeenCalledTimes(3);
  expect(view.container.childElementCount).toBe(0);
});

it('discards invalidated practice before reading the durable sequence again', async () => {
  events.mockClear();
  const refresh = Promise.withResolvers();
  render(placement(paired('live')));
  await tick(0);
  api.mockRejectedValueOnce({ status: 503 }).mockReturnValueOnce(refresh.promise);
  const previous = practice;
  await act(async () => { await expect(previous.exit()).rejects.toMatchObject({ status: 503 }); });
  expect(previous.current()).toBe(false);
  expect(screen.queryByText('coach')).toBeNull();
  expect(screen.getByRole('alert')).toBeTruthy();
  await tick(1000);
  refresh.resolve({ checkpoint: { learnerId: 'sample' }, sequence: 3 });
  await tick(0);
  expect(screen.getByText('coach').dataset.initial).toBe('sheet-music');
  expect(completions().map(x => x.outcome)).toEqual(['empty', 'loaded']);
  api.mockRejectedValueOnce({ status: 403 });
  await act(async () => { await expect(practice.exit()).rejects.toMatchObject({ status: 403 }); });
  await tick(5000);
  expect(screen.queryByText('coach')).toBeNull();
  expect(api).toHaveBeenCalledTimes(4);
});
