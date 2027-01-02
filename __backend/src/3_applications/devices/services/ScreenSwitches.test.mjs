import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DeviceActivityService } from './DeviceActivityService.mjs';
import { ScreenSwitches, switchesOf } from './ScreenSwitches.mjs';

const scripts = { on_script: 'a_on', off_script: 'a_off' };
const ids = (record, screens) => switchesOf('den', record, screens).map(({ id, name }) => `${id}:${name}`);

describe('which screens a remote can switch', () => {
  it('is every display with a control, by its own name or the device\'s when it is the only one', () => {
    expect(ids({ name: 'Den', device_control: { displays: { big: scripts } } })).toEqual(['big:Den']);
    expect(ids({ name: 'Den', device_control: { displays: { big: { ...scripts, name: 'Wall' }, side: { provider: 'terminal' } } } })).toEqual(['big:Wall', 'side:side']);
  });
  it('is a screen under its id as a screen, and leaves out the one nothing switches', () => {
    const screens = [{ id: 'wall', name: 'Wall', page: 'den', display: 'big' }, { id: 'desk', name: 'Desk', page: 'den-desk', display: null }];
    expect(ids({ name: 'Den', device_control: { displays: { big: scripts } } }, screens)).toEqual(['wall:Wall']);
  });
  it('is a tablet\'s own screen', () => expect(ids({ name: 'Tablet', content_control: { provider: 'dayside-android' } })).toEqual(['screen:Tablet']));
  it.each([
    ['a speaker', { type: 'speaker', device_control: { displays: { big: scripts } } }],
    ['a display with no control', { device_control: { displays: { big: { state_sensor: 's' } } } }],
    ['a page on a computer', { content_control: { provider: 'websocket' } }],
    ['nothing at all', null],
  ])('leaves out %s', (_, record) => expect(ids(record)).toEqual([]));
});

describe('their state', () => {
  let now, house, reads, changed, switches;
  beforeEach(() => {
    now = 0; house = 'off'; reads = 0; changed = vi.fn();
    switches = new ScreenSwitches({ clock: { now: () => now }, onChange: changed,
      recordOf: id => (id === 'den' ? { name: 'Den', device_control: { displays: { big: scripts } } } : null),
      deviceOf: () => ({ getState: async () => { reads += 1; if (house === null) throw new Error('away'); return { power: { displays: { big: house } } }; } }) });
  });
  const state = () => switches.list('den')[0].state;
  const settle = () => new Promise(resolve => setImmediate(resolve));

  it('is unknown until read, and whoever waits is told once it is', async () => {
    expect(state()).toBe('unknown');
    await settle();
    expect([state(), changed.mock.calls, reads]).toEqual(['off', [['den']], 1]);
  });
  it('is read again only when it is looked at and old', async () => {
    state(); await settle(); house = 'on';
    now += 9_000; state(); await settle();
    expect([state(), reads]).toEqual(['off', 1]);
    now += 1_000; state(); await settle();
    expect([state(), reads, changed.mock.calls.length]).toEqual(['on', 2, 2]);
  });
  it('outlasts a failed read, but not for long', async () => {
    state(); await settle(); house = null;
    now += 10_000; state(); await settle();
    expect(state()).toBe('off');
    now += 25_000; state(); await settle();
    expect(state()).toBe('unknown');
  });
  it('takes only on and off for an answer', async () => { house = 'unavailable'; state(); await settle(); expect(state()).toBe('unknown'); });
});

it('goes out with the device\'s status, to a reader only', () => {
  const list = vi.fn(() => [{ id: 'big', name: 'Den', state: 'on', secret: 1 }]);
  const service = new DeviceActivityService({ switchesFor: list });
  service.current('den');
  expect(list).not.toHaveBeenCalled();
  for (const page of [service.summary('den', { canView: true }), service.page('den', { canView: true }, 'detail')]) {
    expect(page.status.switches).toEqual([{ id: 'big', name: 'Den', state: 'on' }]);
  }
});
