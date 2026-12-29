import { describe, expect, it, vi } from 'vitest';
import { TriggerDispatchService } from '../../../../__capabilities/device-dispatch/server/application/TriggerDispatchService.mjs';
import { TriggerEvent } from '../../../../__capabilities/device-dispatch/server/domain/TriggerEvent.mjs';
import { HomeAssistantBridge } from '../../../../__capabilities/home-assistant-bridge/server/application/HomeAssistantBridge.mjs';

// IF09.2 / AUD05: a trigger.fired broadcast says apart whether the request was
// accepted and whether anything happened, and never carries an exception message.
const SECRET = 'connect ECONNREFUSED den-tv.internal token=abc123';
const CONFIG = {
  nfc: {
    locations: { den: { target: 'den-tv', action: 'play', auth_token: null, defaults: {} } },
    tags: { aa11: { global: { plex: 1 }, overrides: {} } },
  },
  barcode: { locations: { desk: { target: 'den-tv', default_action: 'queue', actions: ['queue'] } } },
};

function make({ wake = async () => ({ ok: true }), config = CONFIG, resolve = () => true } = {}) {
  const sent = [];
  let now = 1_000;
  const service = new TriggerDispatchService({
    config, contentIdResolver: { resolve },
    wakeAndLoadService: { execute: wake },
    broadcast: message => sent.push(message),
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    createDispatchId: () => 'd1', scheduler: { after: () => () => {} }, clock: () => now,
  });
  return { service, sent, advance: ms => { now += ms; } };
}

describe('IF09.2 trigger receipt and effect outcomes', () => {
  it('a success the handler reported is an accepted receipt and a succeeded effect', async () => {
    const { service, sent } = make();
    await service.handleTrigger('den', 'nfc', 'aa11');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ ok: true, receipt: 'accepted', effect: 'succeeded' });
    expect(sent[0]).not.toHaveProperty('code');
  });

  it('a failure receipt on a fixed reader is broadcast as a failed effect, while the caller keeps its receipt', async () => {
    const { service, sent } = make({ wake: async () => ({ ok: false, error: SECRET }) });
    const result = await service.handleTrigger('den', 'nfc', 'aa11');
    expect(result).toMatchObject({ ok: true, dispatch: { ok: false } });
    expect(sent[0]).toMatchObject({ ok: false, receipt: 'accepted', effect: 'failed', code: 'DISPATCH_FAILED' });
    expect(JSON.stringify(sent)).not.toContain('ECONNREFUSED');
  });

  it('a handler that answers nothing leaves the effect unconfirmed', async () => {
    const { service, sent } = make({ wake: async () => undefined });
    await service.handleTrigger('den', 'nfc', 'aa11');
    expect(sent[0]).toMatchObject({ ok: true, receipt: 'accepted', effect: 'unconfirmed' });
  });

  it('a throwing device broadcasts a public code and no exception message', async () => {
    const { service, sent } = make({ wake: async () => { throw new Error(SECRET); } });
    await service.handleTrigger('den', 'nfc', 'aa11');
    expect(sent[0]).toMatchObject({ ok: false, receipt: 'accepted', effect: 'failed', code: 'DISPATCH_FAILED' });
    expect(sent[0]).not.toHaveProperty('error');
    expect(JSON.stringify(sent)).not.toContain('ECONNREFUSED');
  });

  it('a throwing resolver is a rejected receipt with a public code', async () => {
    const { service, sent } = make({ resolve: () => { throw new Error(SECRET); } });
    await service.handleTrigger('den', 'nfc', 'aa11');
    expect(sent[0]).toMatchObject({ ok: false, receipt: 'rejected', effect: 'none', code: 'INVALID_INTENT' });
    expect(JSON.stringify(sent)).not.toContain('ECONNREFUSED');
  });

  it('a registry miss is seen but not dispatched', async () => {
    const { service, sent } = make();
    await service.handleTrigger('den', 'nfc', 'ffff');
    expect(sent[0]).toMatchObject({ ok: false, registered: false, receipt: 'rejected', effect: 'none', code: 'TRIGGER_NOT_REGISTERED' });
  });

  it('a dry run is accepted and has no effect', async () => {
    const wake = vi.fn();
    const { service, sent } = make({ wake });
    await service.handleTrigger('den', 'nfc', 'aa11', { dryRun: true });
    expect(wake).not.toHaveBeenCalled();
    expect(sent[0]).toMatchObject({ ok: true, dryRun: true, receipt: 'accepted', effect: 'none' });
  });

  it('a debounced repeat, a resent scan and a refused admission broadcast nothing', async () => {
    const { service, sent } = make({ config: { ...CONFIG, nfc: { ...CONFIG.nfc, locations: { ...CONFIG.nfc.locations, door: { target: 't', action: 'play', auth_token: 'k', defaults: {} } } } } });
    await service.handleTrigger('den', 'nfc', 'aa11', { scanId: 's1' });
    expect(await service.handleTrigger('den', 'nfc', 'aa11', { scanId: 's1' })).toMatchObject({ duplicate: true });
    expect(await service.handleTrigger('den', 'nfc', 'aa11')).toMatchObject({ debounced: true });
    expect(await service.handleTrigger('door', 'nfc', 'aa11', { token: 'wrong' })).toMatchObject({ code: 'AUTH_FAILED' });
    expect(await service.handleTrigger('attic', 'nfc', 'aa11')).toMatchObject({ code: 'LOCATION_NOT_FOUND' });
    expect(await service.handleTrigger('den', 'smell', 'aa11')).toMatchObject({ code: 'UNKNOWN_MODALITY' });
    expect(sent).toHaveLength(1);
  });

  it('Home Assistant hears a confirmed success only, never a dry run or its own press', async () => {
    const heard = async (options, { event = {}, run = {} } = {}) => {
      const { service, sent } = make(options);
      const bridge = new HomeAssistantBridge({
        exposure: { load: async () => ({ gates: [], triggers: [{ uniqueId: 'u1', location: 'den', type: 'nfc', value: 'aa11', outbound: true }] }) },
        gates: { getCurrentGates: async () => ({}) }, triggers: service, now: () => 0,
      });
      await service.handleEvent(TriggerEvent.create({ source: 'nfc', location: 'den', value: 'aa11', ...event }), run);
      return bridge.translateTriggerEvent('home', sent[0].topic, sent[0]);
    };
    expect(await heard({})).toMatchObject({ uniqueId: 'u1' });
    expect(await heard({ wake: async () => ({ ok: false }) })).toBeNull();
    expect(await heard({ wake: async () => undefined })).toBeNull();
    expect(await heard({}, { run: { dryRun: true } })).toBeNull();
    expect(await heard({}, { event: { meta: { transport: 'home-assistant' } } })).toBeNull();
  });
});
