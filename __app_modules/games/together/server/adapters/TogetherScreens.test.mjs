import { describe, expect, it, vi } from 'vitest';
import { TogetherScreens } from './TogetherScreens.mjs';

function build({ devices, screens, pair, power = { state: 'on' }, fresh = true, logger = { warn: vi.fn() }, withDeadline } = {}) {
  const wakeAndLoad = { execute: vi.fn(), isLoading: vi.fn() };
  const services = () => ({
    devices: { listDevices: () => devices ?? [
      { id: 'kiosk', capabilities: { screen: true } },
      { id: 'office-tv', capabilities: { screen: true } },
      { id: 'sensor', capabilities: {} },
    ] },
    displayPower: { isDisplayOn: async () => { if (power instanceof Error) throw power; return power; } },
    handlers: { isFresh: () => { if (fresh instanceof Error) throw fresh; return fresh; } },
    pairs: { screens: (id) => (pair && id === 'office-tv' ? pair : []) },
    wakeAndLoad,
  });
  const screensService = new TogetherScreens({
    services, readTogetherConfig: () => ({ screens: screens ?? { kiosk: 'Piano', 'office-tv': 'Office', sensor: 'Sensor', ghost: 'Ghost' } }),
    logger, ...(withDeadline && { withDeadline }),
  });
  return { screensService, wakeAndLoad, logger };
}

const pair = (tv, monitor, lead) => [
  { id: 'tv', name: 'TV', page: 'office-tv', power: tv, role: lead === 'tv' ? 'main' : 'sidecar' },
  { id: 'monitor', name: 'Monitor', page: 'office-monitor', power: monitor, role: lead === 'monitor' ? 'main' : 'sidecar' },
];

describe('TogetherScreens on a device with two screens', () => {
  it('is available with the TV off when the monitor is main and online', async () => {
    const { screensService } = build({ power: { state: 'off' }, pair: pair('off', 'on', 'monitor') });
    expect(await screensService.reach('office-tv')).toEqual({ ok: true });
  });

  it('is off when the main screen is neither on nor online', async () => {
    const { screensService } = build({ power: { state: 'off' }, fresh: false, pair: pair('off', 'unknown', 'monitor') });
    expect(await screensService.reach('office-tv')).toEqual({ ok: false, why: 'off' });
  });

  it('is available with the TV on', async () => {
    const { screensService } = build({ power: { state: 'on' }, pair: pair('on', 'on', 'tv') });
    expect(await screensService.reach('office-tv')).toEqual({ ok: true });
  });

  it('is unreachable when the main screen has power but its page does not answer', async () => {
    const { screensService } = build({ fresh: false, pair: pair('on', 'on', 'tv') });
    expect(await screensService.reach('office-tv')).toEqual({ ok: false, why: 'unreachable' });
  });

  it('does not read the display sensor for a pair', async () => {
    const { screensService } = build({ power: new Error('sensor read'), pair: pair('off', 'on', 'monitor') });
    expect(await screensService.reach('office-tv')).toEqual({ ok: true });
  });
});

describe('TogetherScreens', () => {
  it('lists only configured ids that are screen devices, and logs the others once', () => {
    const { screensService, logger } = build();
    expect(screensService.list()).toEqual([{ id: 'kiosk', name: 'Piano' }, { id: 'office-tv', name: 'Office' }]);
    screensService.list();
    const ids = logger.warn.mock.calls.map(([, data]) => data.id);
    expect(ids.sort()).toEqual(['ghost', 'sensor']);
  });

  it('names a screen, or null when it is not listed', () => {
    const { screensService } = build();
    expect(screensService.nameOf('office-tv')).toBe('Office');
    expect(screensService.nameOf('ghost')).toBeNull();
  });

  it('is ok when the display is not off and the page answers', async () => {
    expect(await build().screensService.reach('office-tv')).toEqual({ ok: true });
  });

  it('is off only when the power sensor says so', async () => {
    expect(await build({ power: { state: 'off' } }).screensService.reach('office-tv')).toEqual({ ok: false, why: 'off' });
    expect((await build({ power: { state: 'unknown' } }).screensService.reach('office-tv')).ok).toBe(true);
  });

  it('is unreachable when the page does not answer', async () => {
    expect(await build({ fresh: false }).screensService.reach('office-tv')).toEqual({ ok: false, why: 'unreachable' });
  });

  it('fails closed when a read throws', async () => {
    expect(await build({ power: new Error('boom') }).screensService.reach('office-tv')).toEqual({ ok: false, why: 'unreachable' });
    expect(await build({ fresh: new Error('boom') }).screensService.reach('office-tv')).toEqual({ ok: false, why: 'unreachable' });
  });

  it('fails closed when a read is late', async () => {
    const withDeadline = (work, { milliseconds }) => {
      expect(milliseconds).toBe(4000);
      return Promise.reject(new Error('timed out'));
    };
    expect(await build({ withDeadline }).screensService.reach('office-tv')).toEqual({ ok: false, why: 'unreachable' });
  });

  it('never wakes or loads a screen', async () => {
    const { screensService, wakeAndLoad } = build({ power: { state: 'off' } });
    await screensService.reach('office-tv');
    await build({ fresh: false }).screensService.reach('office-tv');
    expect(wakeAndLoad.execute).not.toHaveBeenCalled();
    expect(wakeAndLoad.isLoading).not.toHaveBeenCalled();
  });
});
