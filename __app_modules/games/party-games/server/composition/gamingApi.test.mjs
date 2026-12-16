import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { YamlClueHistory } from "../adapters/persistence/YamlClueHistory.mjs";
import { createGamingApiModule } from "./gamingApi.mjs";

const roots = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true })));
});

describe('gaming API composition', () => {
  it('wires one clue history store, keyed by experience, into the application', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gaming-api-'));
    roots.push(root);
    const module = createGamingApiModule({
      definitionStore: {}, manifestStore: {},
      snapshotsDir: path.join(root, 'snapshots'), journalsDir: path.join(root, 'journals'),
      effectsDir: path.join(root, 'effects'), drawingCheckpointsDir: path.join(root, 'drawings'),
      historyDir: path.join(root, 'history'),
    });
    expect(module.clueHistory).toBeInstanceOf(YamlClueHistory);
    expect(module.gamingApplication.clueHistory).toBe(module.clueHistory);
  });

  it('hands every registered rule module to the application, found by a definition\'s reference', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gaming-api-rules-'));
    roots.push(root);
    const module = createGamingApiModule({ definitionStore: {}, manifestStore: {}, snapshotsDir: path.join(root, 'snapshots'), journalsDir: path.join(root, 'journals') });
    const { gamingApplication: app } = module;
    expect(app.ruleModules.length).toBeGreaterThan(1);
    for (const ruleModule of app.ruleModules) expect(app.ruleModuleOf({ id: ruleModule.id, version: ruleModule.version })).toBe(ruleModule);
    expect(app.ruleModuleOf({ id: 'missing', version: 1 })).toBeNull();
    // A participant launch asks a definition's rules what it can present; some rule module declares it.
    expect(app.ruleModules.some(ruleModule => typeof ruleModule.checkParticipantPresentation === 'function')).toBe(true);
  });

  // The live history stays where it is: <historyDir>/<experience id>.yml, the file the
  // single-experience store wrote. A rename here would need a gaming data step.
  it('reads and writes the history already on disk at <historyDir>/<experience id>.yml', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gaming-api-history-'));
    roots.push(root);
    const historyDir = path.join(root, 'history');
    await fs.mkdir(historyDir, { recursive: true });
    await fs.writeFile(path.join(historyDir, 'experience-a.yml'), 'version: 1\ndefinitions:\n  game-a:set:\n    - key: old:0\n      clue_id: rabbit\n');
    const module = createGamingApiModule({
      definitionStore: {}, manifestStore: {},
      snapshotsDir: path.join(root, 'snapshots'), journalsDir: path.join(root, 'journals'),
      effectsDir: path.join(root, 'effects'), drawingCheckpointsDir: path.join(root, 'drawings'),
      historyDir,
    });
    await expect(module.clueHistory.list('experience-a', 'game-a:set')).resolves.toEqual([{ key: 'old:0', clue_id: 'rabbit' }]);
    await module.clueHistory.append('experience-a', 'game-a:set', { key: 'new:0', clue_id: 'duck' });
    expect(await fs.readdir(historyDir)).toEqual(['experience-a.yml']);
    expect(await fs.readFile(path.join(historyDir, 'experience-a.yml'), 'utf8')).toContain('clue_id: duck');
  });

  // The restart wire: the installed rule modules say which sessions restart. Dropping it
  // would refuse every restart, so it is pinned here through the real composition.
  it('restarts a session whose rule module is restartable, and refuses one whose is not', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gaming-api-restart-'));
    roots.push(root);
    const module = createGamingApiModule({
      definitionStore: {}, manifestStore: {},
      snapshotsDir: path.join(root, 'snapshots'), journalsDir: path.join(root, 'journals'),
      effectsDir: path.join(root, 'effects'), drawingCheckpointsDir: path.join(root, 'drawings'),
      historyDir: path.join(root, 'history'), restartsDir: path.join(root, 'restarts'),
    });
    const source = (rulesetId) => ({ header: { session_id: `game:${rulesetId}`, ruleset: { id: rulesetId }, artifacts: { rules_definition: { id: `${rulesetId}:pack` } }, seats: [{ id: 'red' }], participants: [] }, state: {} });
    const application = (rulesetId) => ({
      resumeSession: async (id) => (id === 'game:fresh' ? { header: { session_id: 'game:fresh' } } : source(rulesetId)),
      createSession: async () => ({ header: { session_id: 'game:fresh' } }),
    });
    await expect(module.gamingSessionRestarts.restart('game:jeopardy', application('jeopardy'), {})).resolves.toMatchObject({ header: { session_id: 'game:fresh' } });
    for (const rulesetId of ['dice', 'activity-party', 'unknown-rules']) {
      await expect(module.gamingSessionRestarts.restart(`game:${rulesetId}`, application(rulesetId), {})).rejects.toMatchObject({ code: 'invalid_session_setup' });
    }
  });
});

it('replays durable Jeopardy setup/presence events after JSONL and YAML serialization', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jeopardy-ready-journal-')); roots.push(root);
  const definition = { rounds: [{ mode: 'hosted', categories: [{ clues: [{ value: 100, clue: 'Question', answer: 'Answer' }] }] }] };
  const pinned = { definition, hash: 'a'.repeat(64) };
  const module = createGamingApiModule({
    definitionStore: { getCurrent: async () => pinned, pin: async () => pinned, getPinned: async () => definition }, manifestStore: {},
    snapshotsDir: path.join(root, 'snapshots'), journalsDir: path.join(root, 'journals'), effectsDir: path.join(root, 'effects'), drawingCheckpointsDir: path.join(root, 'drawings'), historyDir: path.join(root, 'history'),
  });
  const viewer = { role: 'host' };
  const created = await module.coordinator.create({ ruleset: { id: 'jeopardy', version: 1 }, definitionId: 'ready', seats: [{ id: 'red' }], viewer });
  const id = created.header.session_id;
  const envelope = (revision, command) => ({ command_id: `ready:${revision}`, actor_id: 'host', expected_revision: revision, logical_time: revision, command });
  await module.coordinator.dispatch(id, envelope(0, { type: 'BUZZER_SETUP', epoch: 'tv' }), viewer);
  expect((await module.coordinator.resume(id, viewer)).state.buzzerSetup.epoch).toBe('tv');
  await module.coordinator.dispatch(id, envelope(1, { type: 'BUZZER_PRESENCE', epoch: 'tv' }), viewer);
  expect((await module.coordinator.resume(id, viewer)).header.revision).toBe(2);
  const report = { type: 'BUZZER_REPORT', epoch: 'tv', teamId: 'red', generation: 0, slot: 'gamepad:0:Pad' };
  await module.coordinator.dispatch(id, envelope(2, { ...report, kind: 'assign' }), viewer);
  await module.coordinator.dispatch(id, envelope(3, { ...report, kind: 'test' }), viewer);
  await module.coordinator.dispatch(id, envelope(4, { type: 'START_ROUND' }), viewer);
  expect(await module.coordinator.resume(id, viewer)).toMatchObject({ header: { revision: 5 }, state: { phase: 'board' } });
});
