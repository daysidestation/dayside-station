// One provisioned recording root with one simulated collector: the real scanner
// class and private sockets, a fake radio. No device is opened.
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { ANTPlusManager } from '../../../__app_modules/wellness/fitness/services/fitness-controller/src/ant.mjs';
import { createFitnessReceiverControl } from '../../../__app_modules/wellness/fitness/services/fitness-controller/src/receiverControl.mjs';
import { provisionRecordingRuntime, publishRecordingRuntimeInputs } from '../../../__app_modules/wellness/recording/server/composition-runtime.mjs';

export const STRAP = 48101;
export const BIKE = 48102;

export async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1');
  await new Promise(resolve => probe.once('listening', resolve));
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}

/** `cleanups` collects what the test has to undo, in order of creation. */
export async function simulatedStudio(cleanups, { participantId = 'popeye' } = {}) {
  // The path of a private socket is short, so this cannot use the long macOS temp folder.
  const base = realpathSync(mkdtempSync('/tmp/rs-'));
  cleanups.push(() => rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'control');
  mkdirSync(root, { mode: 0o700 });
  const config = { mode: 'synthetic', root, participantId, instanceId: 'studio', screenId: 'studio-screen', displayPort: await freePort() };
  provisionRecordingRuntime(config, { instanceId: 'studio', generation: 'generation-1' });
  const input = (name, value) => {
    const file = path.join(base, name);
    writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
    return file;
  };
  const rooms = [{
    id: 'studio-room', healthy: true, activeHomeWorkoutIds: [], receiverIds: ['receiver-1'],
    controller: { id: 'controller-1', paired: true },
    screen: { id: 'studio-screen', confirmed: true, instanceId: 'studio', generation: 'generation-1' },
    sources: [{ id: 'strap', kind: 'heart-rate', receiverIds: ['receiver-1'] }, { id: 'bike', kind: 'cadence', receiverIds: ['receiver-1'] }],
  }];
  const programs = [{ id: 'bike-ride', title: 'Synthetic ride', durationSeconds: 1200, approved: true }];
  const equipmentInput = () => input('equipment.json', { version: 1, mode: 'synthetic', rooms });
  const programsInput = () => input('programs.json', { version: 1, programs });
  await publishRecordingRuntimeInputs(config, {
    equipmentFile: equipmentInput(),
    topologyFile: input('topology.json', { version: 1,
      collectors: { first: { 'ant:0': 'receiver-1' } }, sources: { strap: [{ transport: 'ant', deviceId: STRAP }], bike: [{ transport: 'ant', deviceId: BIKE }] } }),
    programsFile: programsInput(),
  });

  const control = createFitnessReceiverControl({ root, collectorId: 'first' });
  cleanups.push(() => control.close());
  await control.listen();
  const homeFrames = [];
  const channel = Object.assign(new EventEmitter(), { async startScanner() { return true; } });
  const ant = new ANTPlusManager(frame => homeFrames.push(frame), { ...control, acquireHomeSource: () => () => {} });
  await ant.setupSensorScanning({ getChannel: () => channel }, 0, {});

  const ref = { generation: 'generation-1', takeId: 'take-1' };
  let count = 0;
  return {
    base, root, config, ref, homeFrames,
    /** Changes the lists in place and publishes them, as whoever looks after the station would. */
    async publish(change) {
      change({ rooms, programs });
      await publishRecordingRuntimeInputs(config, { equipmentFile: equipmentInput(), programsFile: programsInput() });
    },
    /** The receiver goes away, as when its collector stops. */
    disconnect: () => control.close(),
    feed({ bpm, rpm }) {
      count += 1;
      channel.emit('data', 'HR', STRAP, { ComputedHeartRate: bpm, BeatCount: count % 256 });
      channel.emit('data', 'CAD', BIKE, { CalculatedCadence: rpm, CumulativeCadenceRevolutionCount: count });
    },
    ledger: () => JSON.parse(readFileSync(path.join(root, 'reservations.json'), 'utf8')),
    listening: () => existsSync(path.join(root, 'samples.sock')),
    selection: reportDigest => ({ action: 'reserve-recording', ...ref, participantId, roomId: 'studio-room', programId: 'bike-ride',
      controllerId: 'controller-1', screenId: 'studio-screen', sourceIds: ['strap', 'bike'], receiverIds: ['receiver-1'],
      presentationConfirmation: { affirmed: true, reportDigest } }),
  };
}
