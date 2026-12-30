// @vitest-environment node
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDisplayNames } from './displayNames.mjs';
import { EmulatorCheckpointService, savesHere } from './EmulatorCheckpointService.mjs';
import { FilesystemEmulatorCheckpointRepository } from '../adapters/FilesystemEmulatorCheckpointRepository.mjs';
import { FilesystemEmulatorAssetRepository } from '../adapters/FilesystemEmulatorAssetRepository.mjs';
import { FilesystemEmulatorSaveRepository } from '../adapters/FilesystemEmulatorSaveRepository.mjs';
const key = { system: 'gb', gameId: 'example-quest', user: 'user_5' };
const resource = bytes => ({ open: () => Readable.from([bytes]) });
let root, repository, saves, service, assets, config;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'emulator-checkpoint-policy-'));
  repository = new FilesystemEmulatorCheckpointRepository({ emulationDir: root });
  saves = new FilesystemEmulatorSaveRepository({ emulationDir: root });
  config = { systems: { gb: { core: 'gb' } }, games: [{ id: key.gameId, system: 'gb', saveMode: 'battery', saveOwner: 'user_5' }] };
  assets = { getRomResource: () => resource(Buffer.from('rom-one')), getResourceDigest: FilesystemEmulatorAssetRepository.prototype.getResourceDigest, getEngineResource: () => resource(Buffer.from('core-one')) };
  service = new EmulatorCheckpointService({ checkpointRepository: repository, saveRepository: saves, assetRepository: assets, loadConfig: () => config, makeId: randomUUID,
    names: createDisplayNames({ personName: id => ({ 'adult-a': 'Adult A' }[id] ?? id), deviceName: async id => ({ 'office-tv': 'Office TV' }[id] ?? null) }) });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
const input = (description, extra = {}) => ({
  expectedRevision: description.head?.revision ?? null, provenance: description.provenance,
  captureId: 'capture-one', sessionId: 'session-one', sequence: 1,
  snapshot: Buffer.from('new-state'), battery: Buffer.from('new-battery'), ...extra,
});
describe('checkpoint application policy', () => {
  it('hashes the side-by-side protected contract bundle for the selected variant', async () => {
    let requested;
    assets.getEngineResource = pathname => { requested = pathname; return resource(Buffer.from('protected-core')); };
    await service.read(key, { variant: 'legacy-wasm' });
    expect(requested).toBe('cores/gambatte-legacy-wasm.protected-v1.data');
  });
  it('imports the legacy baseline without changing or deleting source files', async () => {
    const artifact = text => ({ async *chunks() { yield Buffer.from(text); } });
    await saves.storeStateArtifact({ ...key, slot: 'auto' }, artifact('legacy-state'));
    await saves.storeSaveArtifact(key, artifact('legacy-battery'));
    const baseline = await service.read(key);
    expect(baseline.head.kind).toBe('baseline');
    expect(baseline.head.snapshot.toString()).toBe('legacy-state');
    expect(fs.readFileSync(path.join(root, 'gb/saves/user_5/example-quest.srm'), 'utf8')).toBe('legacy-battery');
    const next = await service.commit(key, input(baseline));
    expect(next.snapshot.toString()).toBe('new-state');
    expect(await repository.history(key)).toHaveLength(2);
  });
  it('says when and where the game was last played', async () => {
    const empty = await service.read(key);
    expect(empty).toMatchObject({ lastPlayedAt: null, lastDevice: null });
    const own = await service.commit(key, input(empty, { playedBy: { actor: 'user_5', deviceId: 'office-tv' } }));
    expect(await service.read(key)).toMatchObject({ lastPlayedAt: own.createdAt, lastDevice: { id: 'office-tv', name: 'Office TV' } });
    await service.reset(key, input({ ...empty, head: own }, { captureId: 'again', sequence: 2 }));
    expect(await service.read(key)).toMatchObject({ lastPlayedAt: null, lastDevice: null });
  });
  it('says of a migrated save when its files were written, not when somebody first looked', async () => {
    const artifact = text => ({ async *chunks() { yield Buffer.from(text); } });
    await saves.storeSaveArtifact(key, artifact('legacy-battery'));
    const written = new Date('2020-01-02T03:04:05.000Z');
    fs.utimesSync(path.join(root, 'gb/saves/user_5/example-quest.srm'), written, written);
    expect(await service.read(key)).toMatchObject({ lastPlayedAt: written.toISOString(), lastDevice: null,
      head: { capturedAt: written.toISOString(), batteryAt: written.toISOString() } });
  });
  it('knows no time for a migrated save whose files say nothing about it any more', async () => {
    await repository.protect(key);
    await repository.commit(key, { ...input({ head: null, provenance: (await service.read({ ...key })).provenance }), kind: 'baseline' });
    const read = await service.read(key);
    expect(read.lastPlayedAt).toBeNull();
    expect(read.head).not.toHaveProperty('capturedAt');
    expect((await service.savedGame(key, 'battery')).at).toBeNull();
  });
  it('dates the way back to an old save that a parent was the first to open by the save itself, or not at all', async () => {
    await saves.storeSaveArtifact(key, { async *chunks() { yield Buffer.from('legacy-battery'); } });
    const file = path.join(root, 'gb/saves/user_5/example-quest.srm'), written = new Date('2020-01-02T03:04:05.000Z');
    fs.utimesSync(file, written, written);
    const old = await service.read(key);
    await service.commit(key, input(old, { captureId: 'visit', playedBy: { actor: 'adult-a', deviceId: 'office-tv' } }));
    expect((await service.read(key)).restorePoint).toEqual({ revision: old.head.revision, actor: 'adult-a', actorName: 'Adult A', resumes: 'save', at: written.toISOString() });
  });
  it('refuses another player and a mismatched system even if the game ID exists', async () => {
    await expect(service.read({ ...key, user: 'user_4' })).rejects.toMatchObject({ code: 'ESAVEOWNER' });
    await expect(service.read({ ...key, system: 'gba' })).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('requires all normal capture bytes, actual provenance and an explicit parent', async () => {
    const empty = await service.read(key);
    expect(empty.head).toBeNull();
    await expect(service.commit(key, input(empty, { battery: null }))).rejects.toMatchObject({ code: 'ECHECKPOINTINVALID' });
    await expect(service.commit(key, input(empty, { provenance: { ...empty.provenance, romHash: 'c'.repeat(64) } })))
      .rejects.toMatchObject({ code: 'ECHECKPOINTCOMPAT' });
    await expect(service.commit(key, input(empty, { expectedRevision: undefined }))).rejects.toMatchObject({ code: 'ECHECKPOINTINVALID' });
    expect(await repository.read(key)).toBeNull();
  });
  it('never migrates an older battery when reading a preferred legacy snapshot fails', async () => {
    saves.getStateResource = () => { throw Object.assign(new Error('disk read failed'), { code: 'EIO' }); };
    saves.getSaveResource = () => resource(Buffer.from('older-battery'));
    await expect(service.read(key)).rejects.toMatchObject({ code: 'EIO' });
    expect(await repository.read(key)).toBeNull();
  });
  it('preserves resets and explicit recovery as new revisions and rejects prior writers', async () => {
    const first = await service.commit(key, input(await service.read(key)));
    const reset = await service.reset(key, { ...input({ head: first, provenance: first.provenance }), captureId: 'reset-one', sequence: 2 });
    expect(reset.kind).toBe('reset');
    await expect(service.commit(key, input({ head: first, provenance: first.provenance }, { captureId: 'late', sequence: 3 })))
      .rejects.toMatchObject({ code: 'ECHECKPOINTCONFLICT' });
    const recovered = await service.recover(key, { ...input({ head: reset, provenance: reset.provenance }), captureId: 'recover-one', sequence: 3, sourceRevision: first.revision });
    expect(recovered.kind).toBe('recover');
    expect(recovered.snapshot).toEqual(first.snapshot);
    expect(recovered.restoredFrom).toBe(first.revision);
    expect(await repository.history(key)).toHaveLength(3);
  });
  it('marks a changed ROM/core as requiring explicit recovery and blocks routine overwrites', async () => {
    const first = await service.commit(key, input(await service.read(key)));
    assets.getEngineResource = () => resource(Buffer.from('different-core'));
    const changed = await service.read(key);
    expect(changed.compatible).toBe(false);
    await expect(service.commit(key, input(changed, { captureId: 'overwrite', sequence: 2 })))
      .rejects.toMatchObject({ code: 'ECHECKPOINTCOMPAT' });
    expect((await repository.read(key)).revision).toBe(first.revision);
  });
  it('allows explicit recovery when current artifact bytes are damaged, without silently falling back', async () => {
    const empty = await service.read(key);
    const first = await service.commit(key, input(empty));
    const second = await service.commit(key, input({ ...empty, head: first }, { captureId: 'capture-two', sequence: 2, snapshot: Buffer.from('second') }));
    fs.writeFileSync(path.join(root, '_checkpoints/gb/user_5/example-quest/blobs', `${second.artifacts.snapshot.hash}.bin`), 'damaged');
    await expect(service.read(key)).rejects.toMatchObject({ code: 'ECHECKPOINTCORRUPT' });
    const recovered = await service.recover(key, input({ ...empty, head: second }, { captureId: 'recover-corrupt', sequence: 3, sourceRevision: first.revision }));
    expect(recovered.snapshot).toEqual(first.snapshot);
    expect((await repository.history(key)).map(item => item.revision)).toContain(second.revision);
  });
  it('says where each save was played, who started it and which core made it; a migrated save says nothing', async () => {
    await saves.storeSaveArtifact(key, { async *chunks() { yield Buffer.from('legacy-battery'); } });
    const baseline = await service.read(key);
    expect(baseline.head).not.toHaveProperty('origin');
    const saved = await service.commit(key, input(baseline, { playedBy: { actor: 'user_5', deviceId: 'office-tv' } }));
    expect(saved.origin).toEqual({ runtime: 'web', deviceId: 'office-tv', actor: 'user_5',
      madeBy: { core: 'gambatte', build: baseline.provenance.core.bundleHash } });
  });
  it('offers the way back to before someone else played, except to a player who is already there', async () => {
    const as = (actor, sessionId) => ({ sessionId, playedBy: { actor, deviceId: 'office-tv' } });
    const empty = await service.read(key);
    expect(empty.restorePoint).toBeNull();
    const own = await service.commit(key, input(empty, as('user_5', 'own')));
    const visit = await service.commit(key, input({ ...empty, head: own }, { captureId: 'visit', snapshot: Buffer.from('visit-state'), ...as('adult-a', 'visit') }));
    const { restorePoint } = await service.read(key);
    expect(restorePoint).toEqual({ revision: own.revision, actor: 'adult-a', actorName: 'Adult A', resumes: 'moment', at: own.capturedAt });
    const ownRecord = path.join(root, '_checkpoints/gb/user_5/example-quest/revisions', `${own.revision}.json`);
    const kept = fs.readFileSync(ownRecord);
    fs.writeFileSync(ownRecord, 'damaged');
    expect(await service.read(key)).toMatchObject({ head: { revision: visit.revision }, restorePoint: null });
    fs.writeFileSync(ownRecord, kept);
    const back = await service.recover(key, input({ ...empty, head: visit }, { captureId: 'back', sourceRevision: restorePoint.revision, ...as('user_5', 'own-again') }));
    expect(back.snapshot).toEqual(own.snapshot);
    expect(back.origin.actor).toBe('user_5');
    expect((await service.read(key)).restorePoint).toBeNull();
    // It is the same capture, so its moment still belongs to its save, with the times both had.
    expect(back).toMatchObject({ kind: 'recover', oneCapture: true, capturedAt: own.capturedAt });
    expect(await service.savedGame(key, 'battery')).toMatchObject({ has: { save: true, moment: true } });
    expect(await service.history(key)).toHaveLength(3);
  });
  it('leads back to the save in the game, at its own time, when the moment was made by another core', async () => {
    const as = (actor, id, extra) => ({ sessionId: id, captureId: id, playedBy: { actor, deviceId: 'office-tv' }, ...extra });
    let latest = await service.read(key);
    const save = async (...args) => { latest = { ...latest, head: await service.commit(key, input(latest, as(...args))) }; return latest.head; };
    await save('user_5', 'one', { battery: Buffer.from('older') }); await save('user_5', 'two', { battery: Buffer.from('older') });
    const saved = await save('user_5', 'three', { battery: Buffer.from('newer') });
    const own = await save('user_5', 'four', { battery: Buffer.from('newer') });
    assets.getEngineResource = () => resource(Buffer.from('core-two'));
    latest = await service.read(key);
    latest.head = await service.recover(key, input(latest, as('adult-a', 'visit', { sourceRevision: own.revision })));
    expect(latest.head).not.toHaveProperty('oneCapture');
    await save('adult-a', 'played');
    expect((await service.read(key)).restorePoint).toMatchObject({ revision: own.revision, resumes: 'save', at: saved.capturedAt });
  });

});

describe('savesHere', () => {
  const gb = { core: 'gb' };
  it.each([
    ['a Game Boy game with a battery', { saveMode: 'battery' }, gb, true],
    ['a game kept as a moment', { saveMode: 'state' }, { core: 'segaMD' }, true],
    ['a game with its own core', { saveMode: 'battery', core: 'gba' }, gb, true],
    ['a game that keeps nothing', { saveMode: 'none' }, gb, false],
    ['a game that says nothing', {}, gb, false],
    ['an NES game', { saveMode: 'state' }, { core: 'nes' }, false],
    ['an SNES game', { saveMode: 'battery' }, { core: 'snes' }, false],
    ['a core id the browser core list does not have', { saveMode: 'battery' }, { core: 'gbc' }, false],
    ['a game of no known system', { saveMode: 'battery' }, undefined, false],
  ])('%s: %#', (_name, game, system, expected) => expect(savesHere(game, system)).toBe(expected));

  it.each([['battery', 'gb'], ['none', 'gb'], ['battery', 'snes']])('agrees with the service: %s on %s', async (saveMode, core) => {
    config.systems.gb.core = core;
    config.games[0].saveMode = saveMode;
    const read = await service.read(key).then(() => true, (err) => { expect(err.code).toBe('ECHECKPOINTINVALID'); return false; });
    expect(savesHere(config.games[0], config.systems.gb)).toBe(read);
  });
});
