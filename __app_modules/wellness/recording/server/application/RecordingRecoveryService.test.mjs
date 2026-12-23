import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRecordingGrantFile, provisionRecordingGrantFile } from '../adapters/RecordingGrantFile.mjs';
import { fanoutRecordingEvent } from './RecordingFanout.mjs';
import { createRecordingGrantStore } from './RecordingGrantStore.mjs';
import { createRecordingRecoveryService } from './RecordingRecoveryService.mjs';

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function reopenGrant() {
  const root = realpathSync(mkdtempSync('/tmp/recording-restart-'));
  roots.push(root);
  provisionRecordingGrantFile(root);
  const open = () => createRecordingGrantStore(createRecordingGrantFile(root));
  const grant = {
    takeId: 'take', instanceId: 'demo', generation: 'generation-old', participantId: 'popeye',
    roomId: 'room', programId: 'program', screenId: 'screen', controllerId: 'controller',
    sourceIds: ['strap'], receiverIds: ['receiver'], routes: [{ sourceId: 'strap', kind: 'heart-rate', receiverIds: ['receiver'] }],
    sources: [{ sourceId: 'strap', alias: 'sensor-one', kind: 'heart-rate' }],
    state: 'recording', expiresAt: 1000,
    acquisition: { grantId: 'grant', status: 'acquired', sourceKeys: ['ant:101'], topologyDigest: 'a'.repeat(64),
      stops: [{ sourceId: 'strap', id: 'receiver', endpoint: 'collector', registrationId: 'receiver-boot' }] },
  };
  await open().reserve(grant, persist => persist(grant));
  return open;
}

it('fences queued events after restart', async () => {
  const open = await reopenGrant();
  const display = { showing: true };
  const recovery = createRecordingRecoveryService({ store: open(), neutralize() { display.showing = false; } });
  const receipt = await recovery.interruptTake({ grantId: 'grant', reason: 'expired', now: 1001 });
  expect(receipt).toEqual({ takeId: 'take', generation: 'generation-old', blocked: true, sessionStatus: 'interrupted' });
  expect(display.showing).toBe(false);
  const [durable] = open().list();
  expect(durable).toMatchObject({ state: 'interrupted', interruption: { reason: 'expired', at: 1001 },
    acquisition: { grantId: 'grant', status: 'blocked', sourceKeys: ['ant:101'] } });
  expect(durable.acquisition).not.toHaveProperty('stops');

  const published = [];
  const bus = { now: () => 999, publishToTake(...args) { published.push(args); return true; } };
  const delayed = { generation: 'generation-old', takeId: 'take', alias: 'sensor-one', kind: 'heart-rate',
    measuredAt: 998, values: { bpm: 145 } };
  for (const event of [delayed, delayed, { ...delayed, generation: 'generation-earlier' }]) {
    expect(await fanoutRecordingEvent(event, durable, bus)).toEqual({ delivered: 0, discarded: 1, homeDelivered: 0 });
  }
  expect(published).toEqual([]);
  expect(await recovery.interruptTake({ grantId: 'grant', reason: 'restart', now: 1002 })).toEqual(receipt);
  expect(open().list()).toEqual([durable]);
});

it('interrupts a reopened unexpired grant before serving new requests', async () => {
  const open = await reopenGrant();
  const recovery = createRecordingRecoveryService({ store: open() });
  await recovery.recoverAfterRestart('demo', 999);
  expect(open().list()[0]).toMatchObject({ expiresAt: 1000, state: 'interrupted', interruption: { reason: 'restart', at: 999 } });
});
