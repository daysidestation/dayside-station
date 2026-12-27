/**
 * A load that opens a paged document at a place (`display` with a `page` or a `range`): it goes to a warm
 * screen as a `display` command, a screen that said what it takes must also take reading, and a page URL
 * spells the range the way the load query does.
 */
import { describe, it, expect, vi } from 'vitest';
import { WakeAndLoadService } from './WakeAndLoadService.mjs';
import { testApplicationRuntime } from '../../../../../tests/_lib/applicationRuntime.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };

function build({ capabilities = null, ack = { ok: true }, subscribers = 1, baseline = null, loadContent = { ok: true } } = {}) {
  let report = null;
  const device = { hasCapability: () => false,
    prepareForContent: vi.fn().mockResolvedValue({ ok: true, coldRestart: false }), loadContent: vi.fn().mockResolvedValue(loadContent) };
  const gateway = {
    publishProgress: vi.fn(), screenSubscriberCount: () => subscribers, buildCommand: vi.fn((x) => x),
    publishScreenCommand: vi.fn(), awaitCommandAck: vi.fn(() => Promise.resolve(ack)),
    canObserveDeviceState: () => true, subscribeDeviceState: (_id, listener) => { report = listener; return () => { report = null; }; },
  };
  const liveness = { isFresh: () => true, capabilitiesOf: () => capabilities };
  const runtime = testApplicationRuntime();
  const svc = new WakeAndLoadService({ ...runtime, scheduler: { ...runtime.scheduler, wait: async () => {}, after: () => () => {}, withDeadline: (work) => work },
    contentRequiresCamera: () => false, isPagedDocument: (id) => id.startsWith('komga:'),
    deviceLivenessService: { getLastSnapshot: () => baseline && { online: true, snapshot: baseline } },
    deviceService: { get: () => device }, readinessPolicy: { isReady: async () => ({ ready: true }) },
    screenGateway: gateway, commandHandlerLivenessService: liveness, logger });
  return { svc, gateway, device, publish: (snapshot) => report?.({ deviceId: 'tv', reason: 'change', snapshot }) };
}

const caps = ({ load = ['play-now', 'display'], reading = [] } = {}) => ({ transport: ['play'], queue: [], config: [], input: [], load, reading });
const article = { display: 'komga:b', page: 125, range: [125, 128] };
const run = (svc, query = article) => svc.execute('tv', query, { dispatchId: 'd-1', deferredRetry: false });

describe('wake-and-load: a document opened at a place', () => {
  it('sends a warm screen a display command with the page and the range, and loads no page URL', async () => {
    const { svc, gateway, device } = build();
    const result = await run(svc);
    expect(result).toMatchObject({ ok: true, commandAcknowledged: true, steps: { load: { ok: true, method: 'websocket' } } });
    expect(gateway.publishScreenCommand).toHaveBeenCalledWith('tv', expect.objectContaining({
      command: 'display', commandId: 'd-1', params: { contentId: 'komga:b', page: 125, range: [125, 128] },
    }));
    expect(device.loadContent).not.toHaveBeenCalled();
  });

  it('sends a page alone', async () => {
    const { svc, gateway } = build({ capabilities: caps({ reading: ['turn', 'goTo'] }) });
    expect((await run(svc, { display: 'komga:b', page: 3 })).ok).toBe(true);
    expect(gateway.publishScreenCommand.mock.calls[0][1].params).toEqual({ contentId: 'komga:b', page: 3 });
  });

  it('refuses a screen that advertises no reading: UNSUPPORTED at once, nothing published, no URL load', async () => {
    const { svc, gateway, device } = build({ capabilities: caps({ reading: [] }) });
    const result = await run(svc);
    expect(result).toMatchObject({ ok: false, code: 'UNSUPPORTED', failedStep: 'load', error: 'This device does not show documents' });
    expect(gateway.publishScreenCommand).not.toHaveBeenCalled();
    expect(gateway.awaitCommandAck).not.toHaveBeenCalled();
    expect(device.loadContent).not.toHaveBeenCalled();
    expect(gateway.publishProgress).toHaveBeenCalledWith(expect.objectContaining({ step: 'load', status: 'failed' }));
  });

  it('refuses a screen that reads but takes no display, in the words of any load', async () => {
    const { svc, gateway } = build({ capabilities: caps({ load: ['play-now'], reading: ['turn'] }) });
    const result = await run(svc);
    expect(result).toMatchObject({ ok: false, code: 'UNSUPPORTED' });
    expect(result.error).toMatch(/load "display"/);
    expect(gateway.publishScreenCommand).not.toHaveBeenCalled();
  });

  it('does not refuse a screen whose capabilities are unknown', async () => {
    const { svc, gateway } = build({ capabilities: null });
    expect((await run(svc)).ok).toBe(true);
    expect(gateway.publishScreenCommand).toHaveBeenCalledTimes(1);
  });

  it('a screen with no listener gets the page URL, with the range spelled first-last and the dispatch id to answer', async () => {
    const { svc, gateway, device } = build({ subscribers: 0 });
    const result = await run(svc);
    expect(result.ok).toBe(true);
    expect(gateway.publishScreenCommand).not.toHaveBeenCalled();
    expect(device.loadContent).toHaveBeenCalledWith(expect.any(String),
      { display: 'komga:b', page: 125, range: '125-128', dispatchId: 'd-1' }, { verifyAsync: true });
  });

  it('knows a document by its source: with no page or range it is refused, or sent, the same way', async () => {
    const refused = build({ capabilities: caps({ reading: [] }) });
    expect(await run(refused.svc, { display: 'komga:b' })).toMatchObject({ ok: false, code: 'UNSUPPORTED' });
    expect(await run(refused.svc, { play: 'komga:b' })).toMatchObject({ ok: false, code: 'UNSUPPORTED' });
    const sent = build();
    expect((await run(sent.svc, { display: 'komga:b' })).ok).toBe(true);
    expect(sent.gateway.publishScreenCommand.mock.calls[0][1]).toMatchObject({ command: 'display', params: { contentId: 'komga:b' } });
  });

  it('refuses before the screen is switched on', async () => {
    const { svc, device } = build({ capabilities: caps({ reading: [] }) });
    device.hasCapability = (name) => name === 'deviceControl';
    device.powerOn = vi.fn();
    expect((await run(svc)).code).toBe('UNSUPPORTED');
    expect(device.powerOn).not.toHaveBeenCalled();
    expect(device.prepareForContent).not.toHaveBeenCalled();
  });

  it('a computer that only listens: opened with no power step, and not connected when its app is not running', async () => {
    const on = build({ capabilities: caps({ load: ['display'], reading: ['turn'] }) });
    on.device.powerOn = vi.fn();
    const sent = await run(on.svc);
    expect(sent).toMatchObject({ ok: true, steps: { power: { skipped: 'no_device_control' }, load: { method: 'websocket' } } });
    expect(on.gateway.publishScreenCommand).toHaveBeenCalledTimes(1);
    expect(on.device.powerOn).not.toHaveBeenCalled();
    expect(on.device.loadContent).not.toHaveBeenCalled();
    const off = build({ subscribers: 0, loadContent: { ok: false, error: 'Screen not connected (no receiver subscribed)' } });
    expect(await run(off.svc)).toMatchObject({ ok: false, failedStep: 'load', error: 'Screen not connected' });
    expect(off.gateway.publishScreenCommand).not.toHaveBeenCalled();
  });

  it('sends the display command when the page address cannot be loaded', async () => {
    const { svc, gateway } = build({ subscribers: 0, loadContent: { ok: false, error: 'No content control configured' } });
    gateway.screenSubscriberCount = vi.fn().mockReturnValueOnce(0).mockReturnValue(1);
    expect((await run(svc)).ok).toBe(true);
    expect(gateway.publishScreenCommand).toHaveBeenCalledWith('tv', expect.objectContaining({
      command: 'display', params: { contentId: 'komga:b', page: 125, range: [125, 128] },
    }));
  });

  it('does not fold a second article into the load still running', async () => {
    const { svc, gateway } = build();
    const [first, second] = await Promise.all([run(svc), run(svc, { display: 'komga:b', page: 9 })]);
    expect([first.ok, second.ok]).toEqual([true, true]);
    expect(gateway.publishScreenCommand.mock.calls.map(([, envelope]) => envelope.params.page)).toEqual([125, 9]);
  });

  describe('the start is confirmed by the place the screen reports', () => {
    const reading = { page: 125, pages: [125], pageCount: 130, range: [125, 128], zoom: 1, fit: 'page', layout: 'single' };
    const open = (contentId = 'komga:b', extra = { reading }) => ({ sessionId: 's1', state: 'paused', currentItem: { contentId, format: 'readable_paged' }, meta: { ownerId: 'tv' }, ...extra });
    const confirmed = (gateway) => gateway.publishProgress.mock.calls.map(([event]) => event).filter((event) => event.step === 'playback');

    it('confirms when the document is open', async () => {
      const { svc, gateway, publish } = build();
      expect(await run(svc)).toMatchObject({ playbackReport: 'watched' });
      publish(open('komga:other'));
      publish(open('komga:b', {}));
      expect(confirmed(gateway)).toEqual([]);
      publish(open());
      expect(confirmed(gateway)).toEqual([expect.objectContaining({ status: 'confirmed', matchedBy: 'document', contentId: 'komga:b' })]);
    });

    it('does not take a document that was already open for the new load, unless the screen answered', async () => {
      const unanswered = build({ ack: { ok: false, error: 'timeout' }, baseline: open() });
      await run(unanswered.svc);
      expect(confirmed(unanswered.gateway)).toEqual([]);
      const answered = build({ baseline: open() });
      await run(answered.svc);
      expect(confirmed(answered.gateway)).toHaveLength(1);
    });
  });

  it('a display with no place still goes by page URL, as before', async () => {
    const { svc, gateway, device } = build({ capabilities: caps({ reading: [] }) });
    const result = await run(svc, { display: 'art:quiet' });
    expect(result.ok).toBe(true);
    expect(gateway.publishScreenCommand).not.toHaveBeenCalled();
    expect(device.loadContent).toHaveBeenCalledWith(expect.any(String), { display: 'art:quiet' }, { verifyAsync: true });
  });
});

describe('wake-and-load: a browser screen (the Mac app, an ad-hoc page)', () => {
  const MAC = 'browser:0123456789abcdef';
  const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });
  function mac({ ack = { ok: true }, state = Promise.resolve({ sessionId: 's', reading: {}, meta: {} }), capabilities = null } = {}) {
    const steps = [];
    const sessions = { sendCommand: vi.fn(async () => ack), waitForStateChange: vi.fn(() => state) };
    const runtime = testApplicationRuntime();
    const svc = new WakeAndLoadService({ ...runtime, contentRequiresCamera: () => false, isPagedDocument: (id) => id.startsWith('komga:'),
      deviceService: { get: () => null }, readinessPolicy: {}, sessionControlService: sessions,
      screenGateway: { publishProgress: (message) => steps.push(`${message.step}:${message.status}`), buildCommand: (x) => x },
      commandHandlerLivenessService: { capabilitiesOf: () => capabilities }, logger });
    return { svc, sessions, steps, send: (query = article) => svc.execute(MAC, query, { dispatchId: 'd-1' }) };
  }

  it('gets the display command and is confirmed by the place it reports', async () => {
    const { sessions, steps, send } = mac();
    expect(await send()).toMatchObject({ ok: true, dispatchId: 'd-1' });
    expect(sessions.sendCommand).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      targetDevice: MAC, command: 'display', commandId: 'd-1', params: { contentId: 'komga:b', page: 125, range: [125, 128] },
    }));
    const opened = sessions.waitForStateChange.mock.calls[0][1];
    expect(opened({ reading: { page: 125 }, currentItem: { contentId: 'komga:b' } })).toBe(true);
    expect(opened({ currentItem: { contentId: 'komga:b' } })).toBe(false);
    await settle();
    expect(steps).toEqual(['load:running', 'load:done', 'playback:confirmed']);
  });

  it('says so when it took the command and never showed the document', async () => {
    const { steps, send } = mac({ state: Promise.reject(new Error('timeout')) });
    expect((await send()).ok).toBe(true);
    await settle();
    expect(steps.at(-1)).toBe('playback:timeout');
  });

  it('that is not connected fails at once, with nothing kept for later', async () => {
    const { sessions, steps, send } = mac({ ack: { ok: false, code: 'DEVICE_OFFLINE', error: 'offline' } });
    expect(await send()).toMatchObject({ ok: false, failedStep: 'load', error: 'Screen not connected' });
    await settle();
    expect(sessions.sendCommand).toHaveBeenCalledTimes(1);
    expect(steps).toEqual(['load:running', 'load:failed']);
  });

  it('that shows no documents is refused, and one asked to play is not found, as before', async () => {
    const refused = mac({ capabilities: caps({ reading: [] }) });
    expect(await refused.send()).toMatchObject({ ok: false, code: 'UNSUPPORTED' });
    expect(refused.sessions.sendCommand).not.toHaveBeenCalled();
    expect(await mac().send({ play: 'plex:1' })).toMatchObject({ ok: false, error: 'Device not found' });
  });
});
