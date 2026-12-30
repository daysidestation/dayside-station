// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { FilesystemEmulatorSaveRepository } from './FilesystemEmulatorSaveRepository.mjs';
import { FilesystemEmulatorCheckpointRepository } from './FilesystemEmulatorCheckpointRepository.mjs';

const key = { system: 'gb', gameId: 'example-quest', user: 'user_5' };
const provenance = { romHash: 'a'.repeat(64), core: { name: 'gambatte', bundleHash: 'b'.repeat(64), format: 1 } };
const capture = (label, expectedRevision = null, extra = {}) => ({
  expectedRevision, snapshot: Buffer.from(`state-${label}`), battery: Buffer.from(`battery-${label}`),
  provenance, captureId: `capture-${label}`, sessionId: 'session-one', sequence: 1, kind: 'save', ...extra,
});
let dir;
let repository;
const gameDir = () => path.join(dir, '_checkpoints', key.system, key.user, key.gameId);
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emulator-checkpoints-'));
  repository = new FilesystemEmulatorCheckpointRepository({ emulationDir: dir });
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(dir, { force: true, recursive: true }); });

describe('durable emulator checkpoints', () => {
  it('commits a complete bundle and reads the same verified bytes after process replacement', async () => {
    expect(await repository.read(key)).toBeNull();
    const committed = await repository.commit(key, capture('first'));
    const restarted = new FilesystemEmulatorCheckpointRepository({ emulationDir: dir });
    const actual = await restarted.read(key);
    expect(actual.revision).toBe(committed.revision);
    expect(actual.snapshot).toEqual(Buffer.from('state-first'));
    expect(actual.battery).toEqual(Buffer.from('battery-first'));
    expect(actual.provenance).toEqual(provenance);
  });

  it('rejects stale and concurrent writers across repository instances while preserving both accepted versions', async () => {
    const first = await repository.commit(key, capture('first'));
    const another = new FilesystemEmulatorCheckpointRepository({ emulationDir: dir });
    const results = await Promise.allSettled([
      repository.commit(key, capture('second', first.revision, { sequence: 2 })),
      another.commit(key, capture('stale', first.revision, { sequence: 2 })),
    ]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(r => r.status === 'rejected').reason.code).toBe('ECHECKPOINTCONFLICT');
    const head = await repository.read(key);
    expect(head.snapshot).toEqual(Buffer.from('state-second'));
    expect((await repository.history(key)).map(r => r.revision)).toEqual([head.revision, first.revision]);
    expect((await repository.readRevision(key, first.revision)).snapshot).toEqual(Buffer.from('state-first'));
  });

  it('keeps with a save when the person last saved inside the game', async () => {
    let head = null;
    const next = async (battery, sequence) => { head = await repository.commit(key, { ...capture(`c${sequence}`, head?.revision ?? null, { sequence }), battery: Buffer.from(battery) }); return head; };
    await next('one', 1);
    expect((await next('one', 2)).batteryAt).toBeUndefined();
    const saved = await next('two', 3);
    expect(saved.batteryAt).toBe(saved.createdAt);
    expect((await next('two', 4)).batteryAt).toBe(saved.createdAt);
    expect((await repository.read(key)).batteryAt).toBe(saved.createdAt);
  });

  it('deduplicates a retried acknowledgment but rejects capture ID reuse with different bytes', async () => {
    const first = await repository.commit(key, capture('first'));
    expect((await repository.commit(key, capture('first'))).revision).toBe(first.revision);
    await expect(repository.commit(key, { ...capture('first'), snapshot: Buffer.from('different') }))
      .rejects.toMatchObject({ code: 'ECHECKPOINTCONFLICT' });
    expect(await repository.history(key)).toHaveLength(1);
  });

  it('does not publish a partial bundle when the manifest/head update fails', async () => {
    const first = await repository.commit(key, capture('first'));
    const rename = fs.renameSync;
    vi.spyOn(fs, 'renameSync').mockImplementation((source, destination) => {
      if (destination === path.join(gameDir(), 'head.json')) throw new Error('simulated disk failure');
      return rename(source, destination);
    });
    await expect(repository.commit(key, capture('second', first.revision, { sequence: 2 }))).rejects.toThrow('simulated disk failure');
    expect((await repository.read(key)).snapshot).toEqual(Buffer.from('state-first'));
    expect(await repository.history(key)).toHaveLength(1);
  });

  it('surfaces corrupted artifacts rather than falling back to an older checkpoint', async () => {
    const first = await repository.commit(key, capture('first'));
    const second = await repository.commit(key, capture('second', first.revision, { sequence: 2 }));
    fs.writeFileSync(path.join(gameDir(), 'blobs', `${second.artifacts.snapshot.hash}.bin`), 'corrupted');
    await expect(repository.read(key)).rejects.toMatchObject({ code: 'ECHECKPOINTCORRUPT' });
    expect((await repository.readRevision(key, first.revision)).snapshot).toEqual(Buffer.from('state-first'));
  });

  it('detects missing heads and corrupt revision records instead of treating them as new games', async () => {
    await repository.commit(key, capture('first'));
    fs.unlinkSync(path.join(gameDir(), 'head.json'));
    await expect(repository.read(key)).rejects.toMatchObject({ code: 'ECHECKPOINTCORRUPT' });
  });

  it('reset retains prior progress and invalidates pre-reset saves', async () => {
    const first = await repository.commit(key, capture('first'));
    const reset = await repository.commit(key, { ...capture('reset', first.revision, { sequence: 2 }), kind: 'reset', snapshot: null, battery: null });
    expect((await repository.read(key)).kind).toBe('reset');
    expect((await repository.readRevision(key, first.revision)).battery).toEqual(Buffer.from('battery-first'));
    await expect(repository.commit(key, capture('late', first.revision, { sequence: 3 })))
      .rejects.toMatchObject({ code: 'ECHECKPOINTCONFLICT' });
    expect((await repository.read(key)).revision).toBe(reset.revision);
  });

  it('contains all paths and rejects invalid metadata before creating progress', async () => {
    await expect(repository.commit({ ...key, gameId: '../escape' }, capture('first'))).rejects.toThrow();
    await expect(repository.commit(key, { ...capture('first'), sequence: -1 })).rejects.toMatchObject({ code: 'ECHECKPOINTINVALID' });
    expect(await repository.read(key)).toBeNull();
  });
  it('legacy save/state writes and deletes cannot bypass an established checkpoint head', async () => {
    await repository.commit(key, capture('first'));
    const legacy = new FilesystemEmulatorSaveRepository({ emulationDir: dir });
    const data = { async *chunks() { yield Buffer.from('older'); } };
    await expect(legacy.storeSaveArtifact(key, data)).rejects.toMatchObject({ code: 'ECHECKPOINTREQUIRED' });
    await expect(legacy.storeStateArtifact({ ...key, slot: 'auto' }, data)).rejects.toMatchObject({ code: 'ECHECKPOINTREQUIRED' });
    await expect(legacy.deleteSave(key)).rejects.toMatchObject({ code: 'ECHECKPOINTREQUIRED' });
    await expect(legacy.deleteState({ ...key, slot: 'auto' })).rejects.toMatchObject({ code: 'ECHECKPOINTREQUIRED' });
    expect((await repository.read(key)).snapshot).toEqual(Buffer.from('state-first'));
  });

  it('discovers users whose progress exists only in the checkpoint store', async () => {
    await repository.commit(key, capture('first'));
    const legacy = new FilesystemEmulatorSaveRepository({ emulationDir: dir });
    expect(legacy.listUsers(key.system, key.gameId)).toEqual([key.user]);
  });

  it('legacy exports serve the current verified checkpoint while retaining original files', async () => {
    const legacy = new FilesystemEmulatorSaveRepository({ emulationDir: dir });
    await legacy.storeSaveArtifact(key, { async *chunks() { yield Buffer.from('original'); } });
    const first = await repository.commit(key, capture('first'));
    const bytes = async resource => { const chunks = []; for await (const chunk of resource.open()) chunks.push(chunk); return Buffer.concat(chunks); };
    expect(await bytes(legacy.getSaveResource(key))).toEqual(Buffer.from('battery-first'));
    expect(await bytes(legacy.getStateResource({ ...key, slot: 'auto' }))).toEqual(Buffer.from('state-first'));
    expect(fs.readFileSync(path.join(dir, 'gb/saves/user_5/example-quest.srm'), 'utf8')).toBe('original');
    await repository.commit(key, { ...capture('reset', first.revision, { sequence: 2 }), kind: 'reset', snapshot: null, battery: null });
    expect(() => legacy.getSaveResource(key)).toThrow(expect.objectContaining({ code: 'ENOENT' }));
  });

  it('retries a lost acknowledgment after head publication without making another revision', async () => {
    const first = await repository.commit(key, capture('first'));
    const rename = fs.renameSync;
    let failOnce = true;
    vi.spyOn(fs, 'renameSync').mockImplementation((source, destination) => {
      rename(source, destination);
      if (failOnce && destination === path.join(gameDir(), 'head.json')) { failOnce = false; throw new Error('acknowledgment lost after publication'); }
    });
    const next = capture('second', first.revision, { sequence: 2 });
    await expect(repository.commit(key, next)).rejects.toThrow('acknowledgment lost');
    const published = await repository.read(key);
    expect(published.snapshot).toEqual(Buffer.from('state-second'));
    expect((await repository.commit(key, next)).revision).toBe(published.revision);
    expect(await repository.history(key)).toHaveLength(2);
  });

});

describe('explicit damaged progress recovery', () => {
  it('inspects independently sealed revisions and repairs only the selected point with a matching damaged-head token', async () => {
    const first = await repository.commit(key, capture('first'));
    const second = await repository.commit(key, capture('second', first.revision, { sequence: 2 }));
    fs.writeFileSync(path.join(gameDir(), 'head.json'), 'damaged-pointer');
    await expect(repository.read(key)).rejects.toMatchObject({ code: 'ECHECKPOINTCORRUPT' });
    const inspection = await repository.inspectRecovery(key);
    expect(inspection.damagedHead).toBe(true);
    expect(inspection.checkpoints.filter(item => item.usable).map(item => item.revision)).toEqual(expect.arrayContaining([first.revision, second.revision]));
    await expect(repository.repairHead(key, { sourceRevision: first.revision, expectedHeadToken: 'wrong',
      provenance, captureId: 'repair-one', sessionId: 'repair-session', sequence: 1 })).rejects.toMatchObject({ code: 'ECHECKPOINTCONFLICT' });
    const recovered = await repository.repairHead(key, { sourceRevision: first.revision, expectedHeadToken: inspection.headToken,
      provenance, captureId: 'repair-one', sessionId: 'repair-session', sequence: 1 });
    expect(recovered.revision).not.toBe(first.revision);
    expect(recovered.snapshot).toEqual(first.snapshot);
    expect((await repository.read(key)).revision).toBe(recovered.revision);
    expect((await repository.readRecoveryRevision(key, second.revision)).snapshot).toEqual(second.snapshot);
    expect(fs.readFileSync(path.join(gameDir(), 'damaged', `head-${inspection.headToken}.json`), 'utf8')).toBe('damaged-pointer');
    await expect(repository.repairHead(key, { sourceRevision: first.revision, expectedHeadToken: inspection.headToken,
      provenance, captureId: 'repair-two', sessionId: 'repair-session', sequence: 2 })).rejects.toMatchObject({ code: 'ECHECKPOINTCONFLICT' });
  });
  it('does not accept a damaged revision merely because its filename is present', async () => {
    const first = await repository.commit(key, capture('first'));
    fs.unlinkSync(path.join(gameDir(), 'head.json'));
    fs.writeFileSync(path.join(gameDir(), 'revisions', `${first.revision}.json`), JSON.stringify({ ...first, createdAt: 'changed' }));
    const inspection = await repository.inspectRecovery(key);
    expect(inspection.damagedHead).toBe(true);
    expect(inspection.checkpoints.find(item => item.revision === first.revision).usable).toBe(false);
    await expect(repository.readRecoveryRevision(key, first.revision)).rejects.toMatchObject({ code: 'ECHECKPOINTCORRUPT' });
  });
  it('repairs a damaged content blob only from explicitly imported good bytes and retains the damage evidence', async () => {
    const first = await repository.commit(key, capture('first'));
    const descriptor = first.artifacts.snapshot;
    const file = path.join(gameDir(), 'blobs', `${descriptor.hash}.bin`);
    fs.writeFileSync(file, 'damaged-blob');
    await expect(repository.commit(key, capture('ordinary', first.revision, { snapshot: first.snapshot, sequence: 2 }))).rejects.toMatchObject({ code: 'ECHECKPOINTCORRUPT' });
    const repaired = await repository.commit(key, capture('repair', first.revision, { snapshot: first.snapshot, kind: 'import', sequence: 2 }));
    expect(repaired.snapshot).toEqual(first.snapshot);
    expect((await repository.readRevision(key, first.revision)).snapshot).toEqual(first.snapshot);
    const evidenceDir = path.join(gameDir(), 'damaged', 'blobs', descriptor.hash);
    expect(fs.readdirSync(evidenceDir)).toHaveLength(1);
    expect(fs.readFileSync(path.join(evidenceDir, fs.readdirSync(evidenceDir)[0]), 'utf8')).toBe('damaged-blob');
  });
});

it('can explicitly repair a damaged pointer from a durable local branch or reset without dropping prior recovery records', async () => {
  const first = await repository.commit(key, capture('first'));
  fs.unlinkSync(path.join(gameDir(), 'head.json'));
  const repaired = await repository.repairHead(key, { ...capture('local'), sourceRevision: null,
    expectedHeadToken: 'missing', intent: 'import' });
  expect(repaired.kind).toBe('import'); expect(repaired.snapshot.toString()).toBe('state-local');
  expect((await repository.readRecoveryRevision(key, first.revision)).snapshot).toEqual(first.snapshot);
  fs.writeFileSync(path.join(gameDir(), 'head.json'), 'damaged-again');
  const inspection = await repository.inspectRecovery(key);
  const reset = await repository.repairHead(key, { ...capture('reset'), snapshot: null, battery: null,
    sourceRevision: null, expectedHeadToken: inspection.headToken, intent: 'reset' });
  expect(reset.kind).toBe('reset'); expect(reset.snapshot).toBeNull();
  expect((await repository.readRecoveryRevision(key, repaired.revision)).snapshot.toString()).toBe('state-local');
});

describe('who played, and the way back to before someone else did', () => {
  const by = actor => ({ runtime: 'web', deviceId: 'office-tv', actor, madeBy: { core: 'gambatte', build: 'b'.repeat(64) } });
  let count;
  /** One accepted save on top of the current one. `actor` undefined: a save from before saves said who played. */
  async function save(actor, sessionId, extra = {}) {
    const head = await repository.read(key);
    count += 1;
    return repository.commit(key, capture(String(count), head?.revision ?? null, {
      sessionId, sequence: count, ...(actor ? { origin: by(actor) } : {}), ...extra }));
  }
  const goBackTo = (source, actor, sessionId) => save(actor, sessionId, {
    kind: 'recover', restoredFrom: source.revision, snapshot: source.snapshot, battery: source.battery });
  const point = async () => (await repository.read(key)).restorePoint ?? null;
  const pinned = async () => (await point())?.revision ?? null;
  beforeEach(() => { count = 0; });

  it('keeps where a save was played and who started it, and a repeated capture keeps its first answer', async () => {
    const first = await repository.commit(key, capture('first', null, { origin: by('user_5') }));
    expect(first.origin).toEqual(by('user_5'));
    const again = await repository.commit(key, capture('first', null, { origin: by('adult-a') }));
    expect(again.revision).toBe(first.revision);
    expect((await repository.history(key)).map(item => item.origin)).toEqual([by('user_5')]);
    expect(await pinned()).toBeNull();
  });

  it('the first save by someone else pins the save before it, and their next saves leave it', async () => {
    await save('user_5', 'own');
    const last = await save('User_5', 'own');
    expect(await pinned()).toBeNull();
    await save('adult-a', 'visit');
    expect(await point()).toEqual({ revision: last.revision, actor: 'adult-a' });
    await save('adult-a', 'visit');
    expect(await pinned()).toBe(last.revision);
  });

  it('a later sitting by anyone else leaves the pin until the player has played again', async () => {
    const before = await save('user_5', 'own');
    await save('adult-a', 'visit-1');
    await save('adult-a', 'visit-2');
    await save('adult-b', 'visit-3');
    expect(await point()).toMatchObject({ revision: before.revision, actor: 'adult-a' });
    const since = await save('user_5', 'own-again');
    expect(await pinned()).toBe(before.revision);
    await save('adult-b', 'visit-4');
    expect(await point()).toMatchObject({ revision: since.revision, actor: 'adult-b' });
  });

  it('a save from before saves said who played counts as the player\'s own', async () => {
    const old = await save(undefined, 'old');
    expect(old).not.toHaveProperty('origin');
    await save('adult-a', 'visit');
    expect(await pinned()).toBe(old.revision);
  });

  it('pins nothing when there was no save before', async () => {
    await save('adult-a', 'visit');
    await save('adult-a', 'visit');
    expect(await point()).toBeNull();
  });

  it('a late save belongs to whoever started its sitting, whoever is named by then', async () => {
    const before = await save('user_5', 'own');
    await save('adult-a', 'visit');
    const late = await save('user_5', 'visit');
    expect(late.origin.actor).toBe('adult-a');
    await save('adult-a', 'visit-2');
    expect(await pinned()).toBe(before.revision);
  });

  it('a late save of the player\'s own sitting pins nothing, and the save it left is what gets pinned', async () => {
    await save('user_5', 'own');
    const late = await save('adult-a', 'own');
    expect(late.origin.actor).toBe('user_5');
    expect(await pinned()).toBeNull();
    await save('adult-a', 'visit');
    expect(await pinned()).toBe(late.revision);
  });

  it('is done with once the player went back to it and played on', async () => {
    const before = await save('user_5', 'own');
    await save('adult-a', 'visit');
    await goBackTo(before, 'user_5', 'own-again');
    await save('user_5', 'own-again');
    expect(await point()).toBeNull();
    expect(await repository.history(key)).toHaveLength(4);
  });

  it('stays when the other person put the game back, or put back something older, and then played on', async () => {
    const older = await save('user_5', 'own');
    const before = await save('user_5', 'own');
    await goBackTo(older, 'adult-a', 'visit');
    await save('adult-a', 'visit');
    expect(await pinned()).toBe(before.revision);
    await goBackTo(before, 'adult-a', 'visit');
    await save('adult-a', 'visit');
    expect(await pinned()).toBe(before.revision);
  });

  it('pins a save before a reset by someone else', async () => {
    const before = await save('user_5', 'own');
    await save('adult-a', 'visit', { kind: 'reset', snapshot: null, battery: null });
    expect(await pinned()).toBe(before.revision);
  });

  it('pins although the answer to the save was lost', async () => {
    const before = await save('user_5', 'own');
    const rename = fs.renameSync;
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((source, destination) => {
      rename(source, destination);
      if (destination === path.join(gameDir(), 'head.json')) throw new Error('answer lost');
    });
    const visit = capture('visit', before.revision, { sessionId: 'visit', origin: by('adult-a') });
    await expect(repository.commit(key, visit)).rejects.toThrow('answer lost');
    spy.mockRestore();
    await repository.commit(key, visit);
    expect(await pinned()).toBe(before.revision);
  });

  it('a repair by someone else does not trade the pin for an older save', async () => {
    const older = await save('user_5', 'own');
    vi.useFakeTimers({ now: Date.now() + 60_000, toFake: ['Date'] });
    try {
      const before = await save('user_5', 'own');
      await save('adult-a', 'visit');
      const repair = async (source, captureId) => {
        fs.writeFileSync(path.join(gameDir(), 'head.json'), 'damaged');
        const { headToken } = await repository.inspectRecovery(key);
        return repository.repairHead(key, { sourceRevision: source.revision, expectedHeadToken: headToken, provenance,
          captureId, sessionId: captureId, sequence: 1, origin: by('adult-a') });
      };
      await repair(older, 'repair-1');
      expect(await pinned()).toBe(before.revision);
      vi.advanceTimersByTime(60_000);
      const since = await save('user_5', 'own-again');
      await repair(since, 'repair-2');
      expect(await pinned()).toBe(since.revision);
    } finally { vi.useRealTimers(); }
  });

  it.each(['revisions', 'seals', 'head.json'])('a visit whose write stops at %s leaves the old answer, and its next try the right one', async (stop) => {
    await save('user_5', 'own');
    await save('adult-a', 'visit-1');
    const recent = await save('user_5', 'own-again');
    const answer = await repository.read(key);
    const rename = fs.renameSync;
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((source, destination) => {
      if (destination.startsWith(path.join(gameDir(), stop))) throw new Error('stopped');
      return rename(source, destination);
    });
    await expect(save('adult-a', 'visit-2')).rejects.toThrow('stopped');
    spy.mockRestore();
    expect(await repository.read(key)).toEqual(answer);
    await save('adult-a', 'visit-2');
    expect(await pinned()).toBe(recent.revision);
  });

  it('keeps when a late save was captured, and dates the save in the game by it', async () => {
    vi.useFakeTimers({ now: Date.parse('2030-01-05T18:00:00.000Z'), toFake: ['Date'] });
    try {
      const played = (minute, battery) => save('user_5', 'own', { capturedAt: `2030-01-05T16:${minute}:00.000Z`, battery: Buffer.from(battery) });
      await played('00', 'older'); await played('10', 'older'); await played('20', 'newer');
      expect(await played('30', 'newer')).toMatchObject({ createdAt: '2030-01-05T18:00:00.000Z', capturedAt: '2030-01-05T16:30:00.000Z', batteryAt: '2030-01-05T16:20:00.000Z' });
      expect((await save('user_5', 'own', { capturedAt: '2031-01-01T00:00:00.000Z' })).capturedAt).toBe('2030-01-05T18:00:00.000Z');
      expect((await save('user_5', 'own', { capturedAt: '2020-01-01T00:00:00.000Z' })).capturedAt).toBe('2030-01-05T18:00:00.000Z');
    } finally { vi.useRealTimers(); }
  });

  it('knows what was played after the save in the game although a device with a slow clock gives it the same time', async () => {
    vi.useFakeTimers({ now: Date.parse('2030-01-05T18:00:00.000Z'), toFake: ['Date'] });
    try {
      const played = (sitting, capturedAt, battery) => save('user_5', sitting, { capturedAt: `2030-01-05T${capturedAt}:00.000Z`, battery: Buffer.from(battery) });
      await played('tv', '15:00', 'older'); await played('tv', '15:10', 'older');
      expect(await played('tv', '16:00', 'newer')).toMatchObject({ batteryIsNew: true, batteryAt: '2030-01-05T16:00:00.000Z' });
      const slow = await played('phone', '14:30', 'newer');
      expect(slow).toMatchObject({ capturedAt: '2030-01-05T16:00:00.000Z', batteryAt: '2030-01-05T16:00:00.000Z' });
      expect(slow).not.toHaveProperty('batteryIsNew');
    } finally { vi.useRealTimers(); }
  });

  it('a save by nobody known is not the player\'s own', async () => {
    const before = await save('user_5', 'own');
    await save(null, 'unknown', { origin: by(null) });
    expect(await point()).toEqual({ revision: before.revision, actor: null });
    await save('user_5', 'unknown');
    await save('adult-a', 'visit');
    expect(await pinned()).toBe(before.revision);
  });

  it('a repair with a damaged save among the records offers no way back rather than an older one', async () => {
    const older = await save('user_5', 'own');
    const recent = await save('user_5', 'own');
    fs.writeFileSync(path.join(gameDir(), 'revisions', `${recent.revision}.json`), 'damaged');
    const { headToken } = await repository.inspectRecovery(key);
    await repository.repairHead(key, { sourceRevision: older.revision, expectedHeadToken: headToken, provenance,
      captureId: 'repair', sessionId: 'repair', sequence: 1, origin: by('adult-a') });
    await save('adult-a', 'repair', { sequence: 99 });
    expect(await point()).toBeNull();
  });

  it('a fault while looking for the way back keeps the save and is logged once, without saying whose it was', async () => {
    const logger = { warn: vi.fn() };
    repository = new FilesystemEmulatorCheckpointRepository({ emulationDir: dir, logger });
    const older = await save(undefined, 'before-origin');
    await save(undefined, 'before-origin');
    expect(logger.warn).not.toHaveBeenCalled();
    fs.writeFileSync(path.join(gameDir(), 'revisions', `${older.revision}.json`), 'damaged');
    const saved = await save('adult-a', 'visit');
    expect((await repository.read(key)).revision).toBe(saved.revision);
    expect(await point()).toBeNull();
    expect(logger.warn.mock.calls).toEqual([['emulator.checkpoint.way_back_unknown',
      { system: key.system, gameId: key.gameId, code: 'ECHECKPOINTCORRUPT' }]]);
  });

  it('saves written by an older server in between say nothing about who played, so there is no way back', async () => {
    await save('user_5', 'own');
    await save('adult-a', 'visit');
    await save(undefined, 'older-server');
    // An older server does not carry the restore point on either.
    expect(await point()).toBeNull();
    await save(undefined, 'older-server');
    await save('adult-a', 'visit-2');
    expect(await point()).toBeNull();
    const since = await save('user_5', 'own-again');
    await save('adult-a', 'visit-3');
    expect(await pinned()).toBe(since.revision);
  });
});
