import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import { createReceiverAcquisitionClient } from '../src/receiverControl.mjs';
import { createRecordingGrantFile } from '../../../../recording/server/adapters/RecordingGrantFile.mjs';
import { createRecordingGrantStore } from '../../../../recording/server/application/RecordingGrantStore.mjs';
import { provisionRecordingGrantControl, publishRecordingReceiverTopology } from '../../../../recording/server/composition.mjs';

const selected = { transport: 'ant', deviceId: 101 };
const ordinary = { transport: 'ant', deviceId: 102 };
const childProgram = `
  if (process.argv[4] === 'replace-during-probe') {
    const { default: net } = await import('node:net');
    const { syncBuiltinESMExports } = await import('node:module');
    const { renameSync, writeFileSync } = await import('node:fs');
    const connect = net.createConnection;
    net.createConnection = address => {
      const socket = connect(address);
      socket.prependOnceListener('error', () => {
        renameSync(address, address + '.prior');
        writeFileSync(address, 'replacement', { mode: 0o600 });
      });
      return socket;
    };
    syncBuiltinESMExports();
  }
  const { createFitnessReceiverControl } = await import(process.argv[1]);
  const { createDataPathHealth, createFitnessDataBroadcaster } = await import(process.argv[2]);
  const receiver = createFitnessReceiverControl({
    root: process.argv[3], collectorId: 'collector', now: () => 1000,
    recordingSamples: { project() {}, accept() {} },
  });
  let ready = true;
  try { await receiver.listen(); }
  catch (error) {
    ready = false;
    process.send({ ready: false, code: error.code }, () => process.disconnect());
  }
  if (ready) {
    const registration = receiver.registerReceiver({ transport: 'ant', key: 'ant:0' });
    process.on('message', async ([action, selected, ordinary]) => {
      if (action === 'close') {
        await receiver.close();
        process.disconnect();
        return;
      }
      const health = createDataPathHealth({ bootId: 'fixture' });
      let homeFrames = 0;
      let selectedReads = 0;
      const broadcast = createFitnessDataBroadcaster({ health, openState: 1, allowsHome: receiver.allowsHome,
        getSocket: () => ({ readyState: 1, send(_frame, done) { homeFrames += 1; done(); } }) });
      broadcast({ type: 'ant', deviceId: selected.deviceId }, selected);
      receiver.projectRecordingSample(registration, selected, () => { selectedReads += 1; });
      broadcast({ type: 'ant', deviceId: ordinary.deviceId }, ordinary);
      process.send({ homeFrames, selectedReads, selectedHome: receiver.allowsHome(selected),
        ordinaryHome: receiver.allowsHome(ordinary), homeReceipts: health.snapshot().receivedCount });
    });
    process.send({ ready: true });
  }
`;

async function fixture(t) {
  const root = realpathSync(mkdtempSync('/tmp/rr-'));
  const children = [];
  t.after(async () => {
    for (const { child, exited } of children) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await exited;
    }
    rmSync(root, { recursive: true, force: true });
  });
  provisionRecordingGrantControl(root);
  const client = createReceiverAcquisitionClient(root);
  const modules = ['receiverControl.mjs', 'dataPathHealth.mjs'].map(name => new URL(`../src/${name}`, import.meta.url).href);
  await publishRecordingReceiverTopology(root, Buffer.from(JSON.stringify({
    version: 1, collectors: { collector: { 'ant:0': 'receiver' } },
    sources: { selected: [selected], ordinary: [ordinary] },
  })), client);
  async function launch(mode = '', env) {
    const child = spawn(process.execPath, ['--input-type=module', '-e', childProgram, ...modules, root, mode], {
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'], env,
    });
    const exited = once(child, 'exit');
    children.push({ child, exited });
    const message = once(child, 'message', { signal: AbortSignal.timeout(5_000) });
    const result = await Promise.race([message, exited.then(status => { throw new Error(`Collector exited before startup: ${status}`); })]);
    return { child, exited, ...result[0] };
  }
  return { root, client, launch, socket: path.join(root, 'rx-collector.sock') };
}

test('a crashed receiver socket is reclaimed once and unrelated input resumes across a new registration', { timeout: 12_000 }, async t => {
  const { root, client, launch, socket } = await fixture(t);
  const first = await launch();
  assert.equal(first.ready, true);
  const [original] = await client.enumerateReceivers('selected', {});
  const initialSocket = lstatSync(socket, { bigint: true });
  const duplicate = await launch();
  assert.equal(duplicate.ready, false);
  assert.equal(lstatSync(socket, { bigint: true }).ino, initialSocket.ino);
  assert.deepEqual(await client.enumerateReceivers('selected', {}), [original]);

  const grant = {
    id: 'grant', takeId: 'take', instanceId: 'demo', generation: 'generation', participantId: 'popeye',
    roomId: 'room', programId: 'program', screenId: 'screen', controllerId: 'controller',
    sourceIds: ['selected'], receiverIds: ['receiver'], routes: [{ sourceId: 'selected', kind: 'cadence', receiverIds: ['receiver'] }],
    state: 'recording', expiresAt: 10_000,
  };
  grant.acquisition = { ...client.captureFence(grant), grantId: grant.id, status: 'acquired',
    stops: [{ sourceId: 'selected', ...original }] };
  const store = createRecordingGrantStore(createRecordingGrantFile(root));
  await store.reserve(grant, persist => persist(grant));
  const ledger = readFileSync(path.join(root, 'reservations.json'));

  first.child.kill('SIGKILL');
  assert.deepEqual(await first.exited, [null, 'SIGKILL']);
  assert(lstatSync(socket).isSocket());
  await assert.rejects(client.enumerateReceivers('selected', {}), { code: 'ECONNREFUSED' });

  const attempts = await Promise.all([launch(), launch()]);
  assert.equal(attempts.filter(attempt => attempt.ready).length, 1);
  const replacement = attempts.find(attempt => attempt.ready);
  const [current] = await client.enumerateReceivers('selected', {});
  assert.notEqual(current.registrationId, original.registrationId);
  const counts = once(replacement.child, 'message');
  replacement.child.send(['exercise', selected, ordinary]);
  assert.deepEqual((await counts)[0], { homeFrames: 1, homeReceipts: 1, selectedReads: 0, selectedHome: false, ordinaryHome: true });
  assert.deepEqual(readFileSync(path.join(root, 'reservations.json')), ledger);
  replacement.child.send(['close']);
  assert.deepEqual(await replacement.exited, [0, null]);
  assert.throws(() => lstatSync(socket), { code: 'ENOENT' });
});

test('receiver restart leaves unmanaged live sockets and invalid entries intact', { timeout: 12_000 }, async t => {
  const { root, launch, socket } = await fixture(t);
  const foreign = createServer(connection => connection.end());
  t.after(() => { if (foreign.listening) foreign.close(); });
  foreign.listen(socket);
  await once(foreign, 'listening');
  chmodSync(socket, 0o600);
  const live = lstatSync(socket, { bigint: true });
  assert.equal((await launch()).ready, false);
  assert.equal(lstatSync(socket, { bigint: true }).ino, live.ino);
  await new Promise(resolve => foreign.close(resolve));

  writeFileSync(socket, 'unrelated local file', { mode: 0o600 });
  assert.equal((await launch()).ready, false);
  assert.equal(readFileSync(socket, 'utf8'), 'unrelated local file');
  const target = path.join(root, 'keep');
  writeFileSync(target, 'unrelated local file', { mode: 0o600 });
  rmSync(socket);
  symlinkSync(target, socket);
  assert.equal((await launch()).ready, false);
  assert.equal(readlinkSync(socket), target);
  assert.equal(readFileSync(target, 'utf8'), 'unrelated local file');
});

test('a competing directory entry installed during the stale probe is preserved', { timeout: 12_000 }, async t => {
  const { launch, socket } = await fixture(t);
  const first = await launch();
  assert.equal(first.ready, true);
  first.child.kill('SIGKILL');
  assert.deepEqual(await first.exited, [null, 'SIGKILL']);

  const replacement = await launch('replace-during-probe');
  assert.equal(replacement.ready, false);
  assert.equal(readFileSync(socket, 'utf8'), 'replacement');
  assert(lstatSync(socket + '.prior').isSocket());
});


test('collector startup bounds an unresponsive socket lock helper and reaps it', { timeout: 12_000 }, async t => {
  const { root, launch, socket } = await fixture(t);
  const bin = path.join(root, 'bin');
  const pidFile = path.join(root, 'fixture-helper.pid');
  mkdirSync(bin, { mode: 0o700 });
  writeFileSync(path.join(bin, 'python3'), [
    '#!/bin/sh',
    'echo "$$" > "$RC06_FIXTURE_HELPER_PID"',
    'exec /bin/sleep 30',
    '',
  ].join('\n'), { mode: 0o700 });
  try {
    const failed = await launch('', { ...process.env, PATH: bin, RC06_FIXTURE_HELPER_PID: pidFile });
    assert.equal(failed.ready, false);
    assert.deepEqual(await failed.exited, [0, null]);
    assert.throws(() => lstatSync(socket), { code: 'ENOENT' });
    assert.throws(() => process.kill(Number(readFileSync(pidFile)), 0), { code: 'ESRCH' });
  } finally {
    try { process.kill(Number(readFileSync(pidFile)), 'SIGKILL'); }
    catch (error) { if (!['ESRCH', 'ENOENT'].includes(error.code)) throw error; }
  }
});
