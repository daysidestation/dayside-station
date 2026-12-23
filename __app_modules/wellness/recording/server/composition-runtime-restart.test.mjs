import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createReceiverAcquisitionClient } from '../../fitness/server/composition-receiver-acquisition.mjs';
import { createFitnessReceiverControl } from '../../fitness/services/fitness-controller/src/receiverControl.mjs';
import { createRecordingGrantFile } from './adapters/RecordingGrantFile.mjs';
import { createRecordingGrantStore } from './application/RecordingGrantStore.mjs';
import { publishRecordingReceiverTopology } from './composition.mjs';
import { provisionRecordingRuntime } from './composition-runtime.mjs';

let fixture;
afterEach(async () => {
  if (!fixture) return;
  const { base, children, receiver } = fixture;
  for (const child of children) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
  }
  await receiver?.close();
  rmSync(base, { recursive: true, force: true });
  fixture = undefined;
});

/** The recording runtime alone in its own process, with a clock this test moves. */
async function launch(root, now) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    const { createRecordingRuntime, listenRecordingRuntime } = await import(process.argv[1]);
    let clock = Number(process.argv[3]);
    process.on('message', time => { clock = time; });
    const recording = { mode: 'synthetic', root: process.argv[2], participantId: 'popeye' };
    const runtime = createRecordingRuntime({ recording, now: () => clock });
    await listenRecordingRuntime({ recording, runtime, instanceId: 'demo' });
    process.stdout.write('ready\\n');
  `, new URL('./composition-runtime.mjs', import.meta.url).href, root, String(now)], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  fixture.children.push(child);
  let error = '';
  const exited = once(child, 'exit');
  child.stderr.on('data', chunk => { error += chunk; });
  const ready = await Promise.race([once(child.stdout, 'data').then(([data]) => data.toString().trim()), exited.then(() => error)]);
  if (ready !== 'ready') throw new Error(ready || 'Recording fixture exited without binding');
  return { child, exited };
}

function sampleStatus(socketPath, body) {
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, method: 'POST', headers: {
      'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload),
    } }, res => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end(payload);
  });
}

it.each([
  ['an expired grant on process restart', 1001, 'expired'],
  ['an unexpired grant on process restart', 999, 'restart'],
  ['an expired grant without incoming requests', null, 'expired'],
])('fences selected input for %s', { timeout: 15000 }, async (_case, restartAt, reason) => {
  const base = realpathSync(mkdtempSync('/tmp/rr-'));
  fixture = { base, children: [] };
  const root = path.join(base, 'recording');
  mkdirSync(root, { mode: 0o700 });
  provisionRecordingRuntime({ mode: 'synthetic', root }, { instanceId: 'demo', generation: 'generation-one' });
  const samples = path.join(root, 'samples.sock');
  const initial = await launch(root, 999);
  const client = createReceiverAcquisitionClient(root);
  await publishRecordingReceiverTopology(root, Buffer.from(JSON.stringify({
    version: 1, collectors: { collector: { 'ant:0': 'receiver' } },
    sources: { strap: [{ transport: 'ant', deviceId: 101 }] },
  })), client);
  fixture.receiver = createFitnessReceiverControl({ root, collectorId: 'collector', now: () => 1001 });
  const grant = {
    id: 'grant', takeId: 'take', instanceId: 'demo', generation: 'generation-one', participantId: 'popeye',
    roomId: 'room', programId: 'program', screenId: 'screen', controllerId: 'controller',
    sourceIds: ['strap'], receiverIds: ['receiver'], routes: [{ sourceId: 'strap', kind: 'heart-rate', receiverIds: ['receiver'] }],
    sources: [{ sourceId: 'strap', alias: 'sensor-one', kind: 'heart-rate' }],
    state: 'recording', expiresAt: 1000,
  };
  grant.acquisition = { ...client.captureFence(grant), grantId: grant.id, status: 'acquired',
    stops: [{ sourceId: 'strap', id: 'receiver', endpoint: 'collector', registrationId: 'prior' }] };
  const reopen = () => createRecordingGrantStore(createRecordingGrantFile(root));
  await reopen().reserve(grant, persist => persist(grant));
  expect(fixture.receiver.allowsHome({ transport: 'ant', deviceId: 101 })).toBe(false);
  if (restartAt !== null) {
    await expect(launch(root, restartAt)).rejects.toThrow('FILE_LOCK_HELD');
    expect(reopen().list()[0].state).toBe('recording');
    initial.child.kill('SIGKILL');
    expect(await initial.exited).toEqual([null, 'SIGKILL']);
    expect(existsSync(samples)).toBe(true);
    await launch(root, restartAt);
  } else {
    initial.child.send(1001);
    await vi.waitFor(() => expect(reopen().list()[0].state).toBe('interrupted'), { timeout: 5_000 });
  }
  expect(reopen().list()[0]).toMatchObject({ state: 'interrupted', interruption: { reason, at: restartAt ?? 1001 },
    acquisition: { status: 'blocked', sourceKeys: ['ant:101'] } });
  const queued = { grantId: grant.id, instanceId: 'demo', participantId: 'popeye', endpoint: 'collector',
    receiverId: 'receiver', registrationId: 'prior', ant: { binding: 0, counter: 1 },
    event: { alias: 'sensor-one', generation: 'generation-one', takeId: 'take', kind: 'heart-rate', measuredAt: 999, values: { bpm: 145 } } };
  expect(await Promise.all([sampleStatus(samples, queued), sampleStatus(samples, queued)])).toEqual([404, 404]);
  expect(fixture.receiver.allowsHome({ transport: 'ant', deviceId: 101 })).toBe(false);
  expect(fixture.receiver.allowsHome({ transport: 'ant', deviceId: 102 })).toBe(true);
});
