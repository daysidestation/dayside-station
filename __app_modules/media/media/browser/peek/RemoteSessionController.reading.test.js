// The document a screen is showing (`snapshot.reading`): the reading commands,
// and the intents a press opens until the screen reports it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFleetStore } from "../fleet/fleetStore.js";
import { createAckRouter } from "./ackRouter.js";
import { createRemoteSessionController } from "./RemoteSessionController.js";
import { createIntentStore } from "./intent.js";

vi.mock("../logging/mediaLog.js", () => {
  const stub = new Proxy({}, { get: (t, k) => (t[k] ??= vi.fn()) });
  return { default: stub, mediaLog: stub };
});

const T0 = Date.parse('2026-12-26T12:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const PLACE = { page: 126, pages: [126], pageCount: 128, range: null, zoom: 1, fit: 'page', layout: 'single' };
let fleetStore; let ackRouter; let intents; let http; let ctl;

const report = (reading, at = Date.now(), contentId = 'komga:1') => fleetStore.receive({
  deviceId: 'tv', ts: iso(at),
  snapshot: { sessionId: 's1', state: 'paused', position: 0, currentItem: contentId ? { contentId, title: 'Magazine' } : null, ...(reading ? { reading: { ...PLACE, ...reading } } : {}) },
});
const view = (control) => intents.view('tv', control);
const flush = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };
const ack = async (n, extra = {}) => { ackRouter.resolve({ commandId: `cmd-${n}`, ok: true, appliedAt: iso(Date.now()), ...extra }); await flush(); };
const swallow = (promise) => { promise.catch(() => {}); return promise; };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  fleetStore = createFleetStore();
  ackRouter = createAckRouter();
  intents = createIntentStore({ fleetStore, nameOf: () => 'Office' });
  http = vi.fn(async () => ({ ok: true }));
  let n = 0;
  ctl = createRemoteSessionController({ deviceId: 'tv', fleetStore, ackRouter, http, intentStore: intents, randomUuid: () => `cmd-${++n}` });
  report({});
});
afterEach(() => { ctl.destroy(); intents.destroy(); vi.useRealTimers(); });

describe('reading commands', () => {
  it.each([
    ['turn', 'next', { action: 'turn', to: 'next' }],
    ['zoom', 'in', { action: 'zoom', to: 'in' }],
    ['fit', 'width', { action: 'fit', to: 'width' }],
    ['layout', 'double', { action: 'layout', to: 'double' }],
    ['pan', 'left', { action: 'pan', direction: 'left' }],
    ['close', undefined, { action: 'close' }],
  ])('%s posts one reading command and resolves on the ack', async (method, arg, body) => {
    const sent = ctl.reading[method](arg);
    expect(http).toHaveBeenCalledTimes(1);
    expect(http).toHaveBeenCalledWith('api/v1/device/tv/reading', { ...body, commandId: 'cmd-1' }, 'POST');
    await ack(1);
    await expect(sent).resolves.toMatchObject({ ok: true });
  });

  it('shows the next page at once and settles when the screen reports it', async () => {
    ctl.reading.turn('next');
    expect(view('reading:page')).toMatchObject({ showIntent: true, value: { first: 127, last: 127 } });
    await ack(1);
    report({ page: 127, pages: [127] }, T0 + 5);
    expect(view('reading:page').state).toBe('idle');
  });

  it('a second Next steps from the first, and every press is sent', () => {
    report({ page: 10, pages: [10, 11], layout: 'double' });
    ctl.reading.turn('next');
    expect(view('reading:page').value).toMatchObject({ first: 12, last: 13 });
    ctl.reading.turn('next');
    expect(view('reading:page').value).toMatchObject({ first: 14, last: 15 });
    expect(http).toHaveBeenCalledTimes(2);
  });

  it('settles on the page reached when a wide page made the guess wrong', async () => {
    report({ page: 10, pages: [10, 11], layout: 'double' });
    ctl.reading.turn('next');
    ctl.reading.turn('next');
    await ack(1); await ack(2);
    report({ page: 13, pages: [13, 14], layout: 'double' }, T0 + 5);
    expect(view('reading:page').state).toBe('idle');
  });

  it('a refusal returns to the reported page with words that name the screen', async () => {
    const sent = swallow(ctl.reading.turn('next'));
    ackRouter.resolve({ commandId: 'cmd-1', ok: false, code: 'NOT_APPLIED', error: 'no' });
    await flush();
    await expect(sent).rejects.toThrow('no');
    expect(view('reading:page')).toMatchObject({ state: 'contradicted', showIntent: false, cue: "Office didn't turn the page", value: { first: 126, last: 126 } });
  });

  it('takes the reason from an HTTP refusal', async () => {
    http.mockRejectedValueOnce(Object.assign(new Error('HTTP 422'), { status: 422, body: { code: 'UNSUPPORTED' } }));
    await expect(swallow(ctl.reading.fit('width'))).rejects.toMatchObject({ code: 'UNSUPPORTED' });
    await flush();
    expect(view('reading:fit')).toMatchObject({ state: 'contradicted', cue: "Office can't do that with a document" });
  });

  it('zoom steps from the asked zoom, and from 1 after a change of fit', () => {
    ctl.reading.zoom('in');
    ctl.reading.zoom('in');
    expect(view('reading:zoom').value).toMatchObject({ zoom: 2 });
    ctl.reading.fit('width');
    expect(view('reading:zoom').state).toBe('idle');
    ctl.reading.zoom('in');
    expect(view('reading:zoom').value).toMatchObject({ zoom: 1.5 });
  });

  it('automatic layout settles on whichever layout the screen draws', async () => {
    ctl.reading.layout('auto');
    expect(view('reading:layout')).toMatchObject({ showIntent: true, value: 'auto' });
    await ack(1);
    report({ layout: 'double', pages: [126, 127] }, T0 + 5);
    expect(view('reading:layout').state).toBe('idle');
  });

  it('closing settles when the document is gone, and another item ends open presses with no words', async () => {
    ctl.reading.turn('next');
    ctl.reading.close();
    expect(view('reading:close')).toMatchObject({ showIntent: true, value: true });
    await ack(2);
    report(null, T0 + 5, null);
    expect(view('reading:close').state).toBe('idle');
    expect(view('reading:page').state).toBe('idle');
  });
});
