import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ANTPlusManager } from '../../../fitness/services/fitness-controller/src/ant.mjs';
import { BLEManager } from '../../../fitness/services/fitness-controller/src/ble.mjs';
import { createDataPathHealth, createFitnessDataBroadcaster } from '../../../fitness/services/fitness-controller/src/dataPathHealth.mjs';
import { withReceiverDeadline } from '../../../fitness/services/fitness-controller/src/receiverControl.mjs';
import { createSourceAcquisitionService } from './SourceAcquisitionService.mjs';

const grant = {
  instanceId: 'station', generation: 'generation', takeId: 'take-1',
  sourceIds: ['strap', 'crank'], receiverIds: ['rx1', 'rx2'],
  routes: [
    { sourceId: 'strap', receiverIds: ['rx1', 'rx2'] },
    { sourceId: 'crank', receiverIds: ['rx2'] },
  ],
};
const receiver = id => ({ id, endpoint: 'controller', registrationId: `listener-${id}` });

async function sensors(allowsHome) {
  const health = createDataPathHealth({ bootId: 'test' });
  const frames = [];
  const logs = [];
  const broadcast = createFitnessDataBroadcaster({
    health, openState: 1, allowsHome,
    getSocket: () => ({ readyState: 1, send(frame, done) { frames.push(JSON.parse(frame)); done(); } }),
    logEvent: (...event) => logs.push(event),
  });
  const ant = new ANTPlusManager(broadcast, { allowsHome, logEvent: (...event) => logs.push(event) });
  const ble = new BLEManager(broadcast, { allowsHome });
  function channel() {
    return Object.assign(new EventEmitter(), { async startScanner() { return true; } });
  }
  const first = channel();
  const second = channel();
  await ant.setupSensorScanning({ getChannel: () => first }, 0, {});
  await ant.setupSensorScanning({ getChannel: () => second }, 1, {});
  const selected = () => {
    first.emit('detect', 'HR', 101);
    first.emit('data', 'HR', 101, { ComputedHeartRate: 250 });
    second.emit('data', 'HR', 101, { ComputedHeartRate: 250 });
    second.emit('data', 'CAD', 102, { CalculatedCadence: 93 });
    ble._handleHRMessage({ type: 'hr_data', address: '00:00:00:00:00:01', data: [0, 140] });
  };
  ble.hrMatched.set('00:00:00:00:00:01', 'fixture');
  return { ant, ble, frames, health, logs, selected, first, second, broadcast };
}

afterEach(() => vi.restoreAllMocks());

describe('source acquisition ordering', () => {
  async function fixture({ timeout, extra, changed, wrongAck } = {}) {
    const trace = [];
    const blocked = new Set();
    const stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { selected, ...dataPath } = await sensors(origin => !(
      blocked.has('strap') && (origin?.deviceId === 101 || origin?.address === '00:00:00:00:00:01')
      || blocked.has('crank') && origin?.deviceId === 102
    ));
    stdout.mockClear();
    const held = [];
    let enumerations = 0;
    const service = createSourceAcquisitionService({
      timeoutMs: 30,
      withDeadline: withReceiverDeadline,
      fenceSources(currentGrant) {
        for (const sourceId of currentGrant.sourceIds) blocked.add(sourceId);
        return 'acquisition-1';
      },
      assertCurrent() {},
      async enumerateReceivers(sourceId) {
        if (sourceId === 'crank') return [receiver('rx2')];
        enumerations += 1;
        return [receiver('rx1'), receiver('rx2'), ...(extra || changed && enumerations > 1 ? [receiver('rx3')] : [])];
      },
      async stopHomeDelivery(target, sourceId, request) {
        selected();
        if (target.id === 'rx2' && timeout) await new Promise(resolve => held.push(resolve));
        trace.push(`stop:${sourceId}:${target.id}`);
        return { ...request, stopped: true, ...(wrongAck && { generation: 'other-generation' }) };
      },
      confirmSources() {
        trace.push('acquired');
      },
    });
    return { service, trace, blocked, selected, stdout, held, ...dataPath };
  }

  it('stops every receiver before fanout', async () => {
    const { service, trace, selected, frames, health, logs, stdout, first } = await fixture();
    selected();
    expect(health.snapshot().receivedCount).toBeGreaterThan(0);
    frames.length = 0;
    logs.length = 0;
    stdout.mockClear();
    const count = health.snapshot().receivedCount;

    const receipt = await service.acquireSources(grant);
    trace.push('publish');
    expect(trace).toEqual(['stop:strap:rx1', 'stop:strap:rx2', 'stop:crank:rx2', 'acquired', 'publish']);
    expect(receipt).toMatchObject({ grantId: 'acquisition-1', stoppedReceivers: ['rx1', 'rx2'], blockedSources: [] });
    selected();
    expect(frames).toEqual([]);
    expect(logs).toEqual([]);
    expect(stdout).not.toHaveBeenCalled();
    expect(health.snapshot().receivedCount).toBe(count);

    first.emit('data', 'CAD', 103, { CalculatedCadence: 94 });
    expect(frames).toHaveLength(1);
    expect(frames[0].deviceId).toBe(103);
  });

  it.each([
    ['times out after one stop', { timeout: true }, ['stop:strap:rx1']],
    ['sees an extra receiver', { extra: true }, []],
    ['detects a receiver added during handoff', { changed: true }, ['stop:strap:rx1', 'stop:strap:rx2', 'stop:crank:rx2']],
    ['refuses an acknowledgement from another generation', { wrongAck: true }, ['stop:strap:rx1']],
  ])('blocks all selected input when it %s', async (_name, options, stops) => {
    const { service, trace, blocked, selected, frames, health, logs, stdout, held } = await fixture(options);
    await expect(service.acquireSources(grant)).rejects.toMatchObject({
      code: 'ACQUISITION_BLOCKED', blockedSources: ['strap', 'crank'],
    });
    expect(trace).toEqual(stops);
    for (const release of held) release();
    await Promise.resolve();
    selected();
    expect([...blocked]).toEqual(['strap', 'crank']);
    expect(frames).toEqual([]);
    expect(logs).toEqual([]);
    expect(stdout).not.toHaveBeenCalled();
    expect(health.snapshot().receivedCount).toBe(0);
  });

  it('blocks the shared broadcaster before counting or queuing a selected sample', async () => {
    const { broadcast, frames, health, logs } = await sensors(() => false);
    broadcast({ type: 'ant', deviceId: 101, data: { ComputedHeartRate: 250 } }, { deviceId: 101 });
    expect(frames).toEqual([]);
    expect(logs).toEqual([]);
    expect(health.snapshot().receivedCount).toBe(0);
  });
});
