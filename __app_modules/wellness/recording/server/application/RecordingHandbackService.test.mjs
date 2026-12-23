import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { expect, it, vi } from 'vitest';
import { createRecordingHandbackService } from './RecordingHandbackService.mjs';
import { createRecordingGrantStore } from './RecordingGrantStore.mjs';
import { createRecordingGrantFile, provisionRecordingGrantFile } from '../adapters/RecordingGrantFile.mjs';

const scope = { instanceId: 'demo', generation: 'generation-one' };
const input = { grantId: 'grant-one', operatorConfirmed: true, receivers: ['collector-one', 'collector-two'] };

function fixture(state = 'ended') {
  const receivers = [{ id: 'collector-one', endpoint: 'first', registrationId: 'one' },
    { id: 'collector-two', endpoint: 'second', registrationId: 'two' }];
  const routes = { home: false, queuedImports: [], homePackets: [], homeSessions: [] };
  const delayed = [{ delivery: 'take-only' }];
  const grant = {
    ...scope, id: input.grantId, takeId: 'take-one', state,
    receiverIds: [...input.receivers], routes: [{ sourceId: 'strap', receiverIds: [...input.receivers] }],
    acquisition: { status: 'blocked', grantId: input.grantId, sourceKeys: ['ant:123'] },
  };
  let completed;
  const receiverPort = {
    enumerateReceivers: vi.fn(async () => receivers),
    closeRecordingDelivery: vi.fn(async (_receiver, request) => ({
      ...request, quiet: true, discardedEvents: delayed.splice(0).length,
    })),
    withDeadline: (_timeout, operation) => operation(new AbortController().signal),
    withFencedIdentities: (_grant, operation) => operation(['ant:123'], () => {}),
  };
  const neutralize = vi.fn();
  const closeTake = vi.fn();
  const service = createRecordingHandbackService({
    receiverPort, neutralize, now: () => 100,
    store: {
      update: (_ref, operation) => operation(grant, changes => Object.assign(grant, changes), () => {}),
      handback: (_ref, operation) => operation(completed ? null : grant, completed, release => {
        expect(delayed).toHaveLength(0);
        routes.homeSessions.push(release.id);
        routes.home = true;
        completed = release;
        return true;
      }, () => {}, Boolean(completed), () => true),
    },
    withTakeHandback: (_scope, _takeId, operation) => operation({ assertCurrent() {}, closeTake }),
  });
  return { service, routes, receiverPort, neutralize, grant, closeTake };
}

it('restores home only after explicit clean-boundary confirmation', async () => {
  const { service, routes, receiverPort } = fixture();
  await expect(service.handbackToHome(scope, { ...input, operatorConfirmed: false })).resolves.toMatchObject({ restored: false });
  expect(routes.home).toBe(false);
  expect(receiverPort.closeRecordingDelivery).not.toHaveBeenCalled();
  await expect(service.handbackToHome(scope, input)).resolves.toMatchObject({
    restored: true, discardedEvents: 1, homeSessionFresh: true, quietReceivers: input.receivers,
  });
  expect(routes.home).toBe(true);
});

it('reuses the same clean-boundary receipt without replay, imports or a second home session', async () => {
  const { service, routes, receiverPort } = fixture();
  const receipt = await service.handbackToHome(scope, input);
  expect(receipt.restored).toBe(true);
  await expect(service.handbackToHome(scope, input)).resolves.toEqual(receipt);
  expect(routes.homeSessions).toHaveLength(1);
  expect(receiverPort.closeRecordingDelivery).toHaveBeenCalledTimes(2);
  expect(routes.homePackets).toEqual([]);
  expect(routes.queuedImports).toEqual([]);
});

it('blocks an incomplete receiver list and retains acknowledged receivers when one stays unquiet', async () => {
  const { service, routes, receiverPort } = fixture('interrupted');
  await expect(service.handbackToHome(scope, { ...input, receivers: ['collector-one'] }))
    .resolves.toMatchObject({ restored: false });
  expect(receiverPort.closeRecordingDelivery).not.toHaveBeenCalled();
  receiverPort.closeRecordingDelivery.mockResolvedValueOnce({ quiet: false });
  await expect(service.handbackToHome(scope, input)).resolves.toMatchObject({
    restored: false, homeSessionFresh: false, quietReceivers: ['collector-two'],
  });
  expect(routes.home).toBe(false);
});

it('ends the demo and keeps the fence while rejecting handback of an active take', async () => {
  const { service, routes, receiverPort, neutralize, grant } = fixture('recording');
  await expect(service.handbackToHome(scope, input)).resolves.toMatchObject({ restored: false });
  expect(receiverPort.closeRecordingDelivery).not.toHaveBeenCalled();
  await expect(service.endTake(scope, grant.takeId, 'operator-ended')).resolves.toMatchObject({ blocked: true, sessionStatus: 'ended' });
  expect(neutralize).toHaveBeenCalledOnce();
  expect(routes.home).toBe(false);
  expect(grant.acquisition.status).toBe('blocked');
});
it('keeps selected inputs blocked when a receiver changes after acknowledging quiet', async () => {
  const { service, routes, receiverPort } = fixture();
  const original = receiverPort.enumerateReceivers.getMockImplementation();
  receiverPort.enumerateReceivers.mockImplementation(async (sourceId, { observeCurrent }) => {
    observeCurrent(() => { throw new Error('fixture receiver changed'); });
    return original(sourceId);
  });
  await expect(service.handbackToHome(scope, input)).resolves.toMatchObject({ restored: false, quietReceivers: [] });
  expect(routes.home).toBe(false);
});

it('retries workspace cleanup after publication without starting another home session', async () => {
  const { service, routes, closeTake } = fixture();
  closeTake.mockImplementationOnce(() => { throw new Error('fixture workspace cleanup failed'); });
  await expect(service.handbackToHome(scope, input)).resolves.toMatchObject({
    restored: true, verificationRequired: true,
  });
  expect(routes.homeSessions).toHaveLength(1);
  await expect(service.handbackToHome(scope, input)).resolves.toMatchObject({ restored: true, homeSessionFresh: true });
  expect(closeTake).toHaveBeenCalledTimes(2);
  expect(routes.homeSessions).toHaveLength(1);
});
it('reports visible handback publication as needing verification and retries the same release after restart', async () => {
  const root = fs.realpathSync(fs.mkdtempSync('/tmp/recording-handback-'));
  const id = fs.statSync(root).ino;
  const realSync = fs.fsyncSync;
  const { grant, receiverPort, closeTake } = fixture();
  Object.assign(grant, {
    roomId: 'room', controllerId: 'controller', screenId: 'screen', programId: 'program', participantId: 'popeye',
    sourceIds: ['strap'], expiresAt: 2000, end: { reason: 'operator-ended', at: 99 },
  });
  grant.acquisition.topologyDigest = 'a'.repeat(64);
  const open = () => createRecordingGrantStore(createRecordingGrantFile(root));
  const service = store => createRecordingHandbackService({
    store, receiverPort, now: () => 100,
    withTakeHandback: (_scope, _takeId, operation) => operation({ assertCurrent() {}, closeTake }),
  });
  try {
    provisionRecordingGrantFile(root);
    const store = open();
    await store.reserve(grant, publish => publish(grant));
    const before = fs.readFileSync(root + '/reservations.json');
    const stagingSync = vi.spyOn(fs, 'fsyncSync').mockImplementation(descriptor => {
      if (fs.fstatSync(descriptor).isFile()) throw new Error('fixture staging sync failed');
      return realSync(descriptor);
    });
    try {
      const blocked = await service(store).handbackToHome(scope, input);
      expect(blocked).toMatchObject({ restored: false });
      expect(blocked.verificationRequired).toBeUndefined();
      expect(fs.readFileSync(root + '/reservations.json')).toEqual(before);
      expect(closeTake).not.toHaveBeenCalled();
    } finally { stagingSync.mockRestore(); }
    const sync = vi.spyOn(fs, 'fsyncSync').mockImplementation(descriptor => {
      if (fs.fstatSync(descriptor).ino === id) throw new Error('fixture directory sync failed');
      return realSync(descriptor);
    });
    try {
      await expect(service(store).handbackToHome(scope, input)).resolves.toMatchObject({
        restored: true, verificationRequired: true, homeSessionFresh: true,
      });
      expect(store.list()).toEqual([]);
      expect(closeTake).not.toHaveBeenCalled();
      const published = store.completedHandback({ ...scope, takeId: grant.takeId });
      expect(published).toBeDefined();
      await expect(service(open()).handbackToHome(scope, input)).resolves.toMatchObject({
        restored: true, verificationRequired: true, homeSessionId: published.id,
      });
      expect(closeTake).not.toHaveBeenCalled();
    } finally { sync.mockRestore(); }
    const published = open().completedHandback({ ...scope, takeId: grant.takeId });
    const other = {
      ...grant, id: 'other-grant', instanceId: 'other-instance', takeId: 'other-take',
      screenId: 'other-screen', controllerId: 'other-controller', sourceIds: ['other-source'],
      receiverIds: ['other-receiver'], routes: [{ sourceId: 'other-source', receiverIds: ['other-receiver'] }],
      state: 'preparing', end: undefined, acquisition: undefined,
    };
    await open().reserve(other, publish => publish(other));
    const latest = fs.readFileSync(root + '/reservations.json');
    const child = `
      const [serviceUrl, storeUrl, fileUrl, root, scopeJson, inputJson] = process.argv.slice(1);
      const { createRecordingHandbackService } = await import(serviceUrl);
      const { createRecordingGrantStore } = await import(storeUrl);
      const { createRecordingGrantFile } = await import(fileUrl);
      const store = createRecordingGrantStore(createRecordingGrantFile(root));
      let closed = 0;
      const service = createRecordingHandbackService({
        store,
        receiverPort: { withFencedIdentities() { throw new Error('Reopening a completed grant must not contact receivers'); } },
        withTakeHandback: (_scope, _takeId, operation) => operation({ closeTake() { closed += 1; } }),
      });
      const receipt = await service.handbackToHome(JSON.parse(scopeJson), JSON.parse(inputJson));
      process.stdout.write(JSON.stringify({ receipt, closed }));
    `;
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', child,
      new URL('./RecordingHandbackService.mjs', import.meta.url).href,
      new URL('./RecordingGrantStore.mjs', import.meta.url).href,
      new URL('../adapters/RecordingGrantFile.mjs', import.meta.url).href,
      root, JSON.stringify(scope), JSON.stringify(input),
    ]);
    const result = JSON.parse(output);
    expect(result).toMatchObject({ receipt: { restored: true, homeSessionId: published.id }, closed: 1 });
    expect(result.receipt.verificationRequired).toBeUndefined();
    expect(receiverPort.closeRecordingDelivery).toHaveBeenCalledTimes(4);
    expect(fs.readFileSync(root + '/reservations.json')).toEqual(latest);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
