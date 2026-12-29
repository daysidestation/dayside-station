import { describe, it, expect, vi } from 'vitest';
import { HomeAssistantBridge } from './HomeAssistantBridge.mjs';
import { normalizeExposure, readExposure } from '../domain/Exposure.mjs';
import { TriggerEvent } from '../../../device-dispatch/server/domain/TriggerEvent.mjs';
import { MissingResourceError, AuthorizationError, SemanticApplicationError } from '#apps/common/errors/SemanticErrors.mjs';

const learner = { kind: 'learner', id: 'user_4' };
const RAW = {
  gates: [
    { id: 'chores.done', subject: learner, name: 'Chores done' },
    { id: 'gone.gate', subject: learner, name: 'Not in policy' },
  ],
  triggers: [
    { location: 'livingroom', type: 'nfc', value: '04:A1', name: 'Story card', inbound: true, outbound: true },
    { location: 'livingroom', type: 'barcode', value: 'XYZ', name: 'Scan only', inbound: false, outbound: true },
    { location: 'home', type: 'state', value: 'bedtime', name: 'Bedtime', inbound: true, outbound: false },
    { location: 'kitchen', type: 'voice', value: 'play_jazz', name: 'Jazz', inbound: false, outbound: true },
  ],
};
const evaluation = (gateId, state, subject = learner) => ({
  gateId, subject, period: { kind: 'local_day', id: 'd', startsAt: 0, endsAt: 86_400_000 },
  state, reasons: [], validUntil: 86_400_000, householdRevision: 9,
});

function make({ raw = RAW, items, now, handleEvent: fire, logger, read = normalizeExposure } = {}) {
  const clock = { t: 1_000 };
  const handleEvent = vi.fn(fire ?? (async event => ({ ok: true, location: event.location, value: event.value })));
  const bridge = new HomeAssistantBridge({
    exposure: { load: async () => read(raw) },
    gates: {
      getCurrentGates: async () => ({
        currentRevision: 9,
        definitions: [{ id: 'chores.done' }, { id: 'other.gate' }],
        items: (items ?? [evaluation('chores.done', 'satisfied'), evaluation('other.gate', 'satisfied')]).map(e => ({ definition: { id: e.gateId }, evaluation: e })),
      }),
    },
    triggers: { handleEvent },
    now: now ?? (() => clock.t),
    logger,
  });
  return { bridge, handleEvent, clock };
}
const NFC_ID = 'trigger__livingroom__nfc__04a1';

describe('HomeAssistantBridge.manifest', () => {
  it('lists only exposed items and skips a gate missing from the policy', async () => {
    const { bridge } = make();
    const m = await bridge.manifest('home');
    expect(m.device).toEqual({ name: 'Dayside Station', identifiers: ['home'] });
    expect(m.entities.map(e => [e.platform, e.uniqueId])).toEqual([
      ['binary_sensor', 'gate__chores.done__learner__user_4'],
      ['button', NFC_ID],
      ['button', 'trigger__home__state__bedtime'],
      ['event', NFC_ID],
      ['event', 'trigger__livingroom__barcode__xyz'],
      ['event', 'trigger__kitchen__voice__play_jazz'],
    ]);
    expect(m.skipped).toEqual([{ uniqueId: 'gate__gone.gate__learner__user_4', reason: 'GATE_NOT_IN_POLICY' }]);
  });
});

describe('HomeAssistantBridge.state', () => {
  it('reports a satisfied exposed gate as on and omits gates that are not exposed', async () => {
    const { bridge } = make();
    const s = await bridge.state('home');
    expect(s.revision).toBe(9);
    expect(Object.keys(s.entities)).toEqual(['gate__chores.done__learner__user_4', 'gate__gone.gate__learner__user_4']);
    expect(s.entities['gate__chores.done__learner__user_4']).toMatchObject({ on: true, available: true });
    expect(s.entities['gate__gone.gate__learner__user_4']).toMatchObject({ on: false, available: false });
  });
});

describe('HomeAssistantBridge.stateWithNextChange', () => {
  it('is state() plus the earliest time-based change among exposed gates only', async () => {
    const soon = { ...evaluation('other.gate', 'satisfied'), validUntil: 2_000 };
    const { bridge } = make({ items: [evaluation('chores.done', 'satisfied'), soon] });
    const read = await bridge.stateWithNextChange('home');
    expect(read.nextChangeAt).toBe(86_400_000);
    expect({ revision: read.revision, entities: read.entities }).toEqual(await bridge.state('home'));
    expect(await bridge.state('home')).not.toHaveProperty('nextChangeAt');
  });
  it('reports an exposed gate whose period has ended as unavailable', async () => {
    const { bridge } = make({ now: () => 86_400_000 });
    const s = await bridge.state('home');
    expect(s.entities['gate__chores.done__learner__user_4']).toMatchObject({ available: false });
  });
});

describe('HomeAssistantBridge with entries the file could not supply', () => {
  it('shows HA the same manifest and state, without the invalid list', async () => {
    const bad = { ...RAW, gates: [...RAW.gates, { id: 'no.subject', name: 'Broken' }] };
    const tolerant = make({ raw: bad, read: readExposure });
    const clean = make();
    expect(readExposure(bad).invalid).toHaveLength(1);
    expect(await tolerant.bridge.manifest('home')).toEqual(await clean.bridge.manifest('home'));
    expect(await tolerant.bridge.state('home')).toEqual(await clean.bridge.state('home'));
  });
});

describe('HomeAssistantBridge.fireTrigger', () => {
  it('rejects an id that is not exposed with 404 and fires nothing', async () => {
    const { bridge, handleEvent } = make();
    const missing = bridge.fireTrigger('home', 'trigger__livingroom__nfc__ffff');
    await expect(missing).rejects.toBeInstanceOf(MissingResourceError);
    await expect(missing).rejects.toMatchObject({ name: 'NotFoundError', code: 'TRIGGER_NOT_EXPOSED' });
    await expect(bridge.fireTrigger('home', 'gate__chores.done__learner__user_4')).rejects.toMatchObject({ code: 'TRIGGER_NOT_EXPOSED' });
    expect(handleEvent).not.toHaveBeenCalled();
  });

  it('rejects an exposed trigger without inbound with 403', async () => {
    const { bridge, handleEvent } = make();
    const refused = bridge.fireTrigger('home', 'trigger__livingroom__barcode__xyz');
    await expect(refused).rejects.toBeInstanceOf(AuthorizationError);
    await expect(refused).rejects.toMatchObject({ name: 'AuthorizationError', code: 'TRIGGER_NOT_INBOUND' });
    expect(handleEvent).not.toHaveBeenCalled();
  });

  it('starts a TriggerEvent that names the home-assistant transport and accepts without waiting', async () => {
    const { bridge, handleEvent } = make({ handleEvent: () => new Promise(() => {}) });
    expect(await bridge.fireTrigger('home', NFC_ID)).toEqual({ accepted: true });
    const [event] = handleEvent.mock.calls[0];
    expect(event).toBeInstanceOf(TriggerEvent);
    expect({ source: event.source, location: event.location, value: event.value, meta: event.meta })
      .toEqual({ source: 'nfc', location: 'livingroom', value: '04a1', meta: { transport: 'home-assistant' } });
  });

  it('logs a dispatch that rejects or throws instead of throwing it', async () => {
    const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
    const rejecting = make({ handleEvent: async () => { throw new Error('tv off'); }, logger });
    expect(await rejecting.bridge.fireTrigger('home', NFC_ID)).toEqual({ accepted: true });
    await vi.waitFor(() => expect(logger.error).toHaveBeenCalledWith('home-assistant-bridge.trigger.failed', expect.objectContaining({ uniqueId: NFC_ID, error: 'tv off' })));
    const throwing = make({ handleEvent: () => { throw new Error('boom'); }, logger });
    expect(await throwing.bridge.fireTrigger('home', NFC_ID)).toEqual({ accepted: true });
    await vi.waitFor(() => expect(logger.error).toHaveBeenCalledWith('home-assistant-bridge.trigger.failed', expect.objectContaining({ error: 'boom' })));
  });

  it('logs a dispatch that reports failure in its result', async () => {
    const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
    const { bridge } = make({
      handleEvent: async () => ({ ok: false, code: 'DISPATCH_FAILED', error: 'screen unreachable' }),
      logger,
    });
    expect(await bridge.fireTrigger('home', NFC_ID)).toEqual({ accepted: true });
    await vi.waitFor(() => expect(logger.error).toHaveBeenCalledWith(
      'home-assistant-bridge.trigger.failed',
      expect.objectContaining({ uniqueId: NFC_ID, code: 'DISPATCH_FAILED', error: 'screen unreachable' }),
    ));
  });

  it('logs a press the dispatcher debounced', async () => {
    const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
    const { bridge } = make({ handleEvent: async () => ({ ok: true, debounced: true }), logger });
    expect(await bridge.fireTrigger('home', NFC_ID)).toEqual({ accepted: true });
    await vi.waitFor(() => expect(logger.warn).toHaveBeenCalledWith(
      'home-assistant-bridge.trigger.debounced',
      expect.objectContaining({ uniqueId: NFC_ID }),
    ));
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('works without a logger', async () => {
    const { bridge } = make({ handleEvent: async () => { throw new Error('tv off'); } });
    expect(await bridge.fireTrigger('home', NFC_ID)).toEqual({ accepted: true });
    await new Promise(resolve => setTimeout(resolve, 0));
  });

  it('refuses a second press of the same trigger within 2 s with 429, and allows it at 2001 ms', async () => {
    const { bridge, handleEvent, clock } = make();
    await bridge.fireTrigger('home', NFC_ID);
    clock.t += 1_999;
    const limited = bridge.fireTrigger('home', NFC_ID);
    await expect(limited).rejects.toBeInstanceOf(SemanticApplicationError);
    await expect(limited).rejects.toMatchObject({ name: 'RateLimitError', code: 'TRIGGER_RATE_LIMITED', retryAfterMs: 1 });
    await bridge.fireTrigger('home', 'trigger__home__state__bedtime');
    clock.t += 2;
    await bridge.fireTrigger('home', NFC_ID);
    expect(handleEvent).toHaveBeenCalledTimes(3);
  });
});

describe('HomeAssistantBridge.translateTriggerEvent', () => {
  const fired = (extra = {}) => ({ topic: 'trigger:livingroom:nfc', location: 'livingroom', modality: 'nfc', value: '04a1', action: 'play', target: 'livingroom-tv', dispatchId: 'd1', ok: true, receipt: 'accepted', effect: 'succeeded', type: 'trigger.fired', ...extra });

  it('returns the trigger message for an exposed outbound trigger, matching the canonical nfc uid', async () => {
    const { bridge } = make();
    expect(await bridge.translateTriggerEvent('home', 'trigger:livingroom:nfc', fired())).toEqual({
      type: 'trigger', uniqueId: NFC_ID,
      data: { location: 'livingroom', type: 'nfc', value: '04a1', action: 'play', target: 'livingroom-tv' },
    });
  });

  it('returns null when not exposed, not outbound, a failure, or fired from Home Assistant', async () => {
    const { bridge } = make();
    expect(await bridge.translateTriggerEvent('home', 'trigger:livingroom:nfc', fired({ value: 'ffff' }))).toBeNull();
    expect(await bridge.translateTriggerEvent('home', 'trigger:home:state', fired({ location: 'home', modality: 'state', value: 'bedtime' }))).toBeNull();
    expect(await bridge.translateTriggerEvent('home', 'trigger:livingroom:nfc', fired({ ok: false, error: 'tv off' }))).toBeNull();
    expect(await bridge.translateTriggerEvent('home', 'trigger:livingroom:nfc', fired({ dryRun: true }))).toBeNull();
    expect(await bridge.translateTriggerEvent('home', 'trigger:livingroom:nfc', fired({ type: 'trigger.noted' }))).toBeNull();
    expect(await bridge.translateTriggerEvent('home', 'trigger:livingroom:nfc', fired({ transport: 'home-assistant' }))).toBeNull();
    expect(await bridge.translateTriggerEvent('home', 'state-gates', fired())).toBeNull();
  });

  it('matches a voice trigger by keyword, the form device-dispatch broadcasts', async () => {
    const { bridge } = make({ raw: { triggers: [{ location: 'kitchen', type: 'voice', value: 'Play Jazz', name: 'Jazz', outbound: true }] } });
    expect(await bridge.translateTriggerEvent('home', 'trigger:kitchen:voice', fired({ location: 'kitchen', modality: 'voice', value: 'play_jazz' })))
      .toMatchObject({ uniqueId: 'trigger__kitchen__voice__play_jazz', data: { value: 'play_jazz' } });
  });

  it('still forwards a press from another transport', async () => {
    const { bridge } = make();
    expect(await bridge.translateTriggerEvent('home', 'trigger:livingroom:nfc', fired({ transport: 'phone' }))).toMatchObject({ uniqueId: NFC_ID });
  });
});

describe('HomeAssistantBridge.translateGateEvent', () => {
  const envelope = (kind, payload, hid = 'home') => ({
    schema: 'dayside.state-gates-event/v1', transitionId: `state-gates:${hid}:10:00000:${kind}:k`,
    householdRevision: 10, ordinal: 0, occurredAt: 5, kind, payload,
  });
  const REFRESH = { type: 'refresh', scope: 'gates' };

  it('returns refresh for a change to an exposed gate and subject', async () => {
    const { bridge } = make();
    expect(await bridge.translateGateEvent('home', envelope('GateStateChanged', { gateId: 'chores.done', subject: learner, from: 'unsatisfied', to: 'satisfied' }))).toEqual(REFRESH);
    expect(await bridge.translateGateEvent('home', envelope('StateObservation', { observationKind: 'gate', current: evaluation('chores.done', 'satisfied') }))).toEqual(REFRESH);
    expect(await bridge.translateGateEvent('home', envelope('StateRetired', { observationKind: 'gate', gateId: 'chores.done', subject: learner }))).toEqual(REFRESH);
  });

  it('returns refresh on a policy activation when any gate is exposed', async () => {
    expect(await make().bridge.translateGateEvent('home', envelope('PolicyGraphActivated', { policyRevision: 3 }))).toEqual(REFRESH);
    expect(await make({ raw: { triggers: RAW.triggers } }).bridge.translateGateEvent('home', envelope('PolicyGraphActivated', { policyRevision: 3 }))).toBeNull();
  });

  it('returns null otherwise', async () => {
    const { bridge } = make();
    const other = { kind: 'learner', id: 'user_5' };
    expect(await bridge.translateGateEvent('home', envelope('GateStateChanged', { gateId: 'other.gate', subject: learner }))).toBeNull();
    expect(await bridge.translateGateEvent('home', envelope('GateStateChanged', { gateId: 'chores.done', subject: other }))).toBeNull();
    expect(await bridge.translateGateEvent('home', envelope('StateObservation', { observationKind: 'entitlement', current: { capabilityId: 'chores.done', subject: learner } }))).toBeNull();
    expect(await bridge.translateGateEvent('home', envelope('GateStateChanged', { gateId: 'chores.done', subject: learner }, 'elsewhere'))).toBeNull();
    expect(await bridge.translateGateEvent('home', envelope('GateStateChanged', { gateId: 'chores.done', subject: learner }, 'home2'))).toBeNull();
    expect(await bridge.translateGateEvent('home', envelope('PolicyGraphActivated', { policyRevision: 3 }, 'home2'))).toBeNull();
    expect(await bridge.translateGateEvent('home', { ...envelope('GateStateChanged', { gateId: 'chores.done', subject: learner }), transitionId: undefined })).toBeNull();
    expect(await bridge.translateGateEvent('home', null)).toBeNull();
  });
});
