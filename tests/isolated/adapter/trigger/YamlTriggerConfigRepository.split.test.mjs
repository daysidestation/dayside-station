import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { YamlTriggerConfigRepository } from "../../../../__capabilities/device-dispatch/server/adapters/YamlTriggerConfigRepository.mjs";
import { createTriggerApiRouter } from '../../../../__capabilities/device-dispatch/server/composition/triggerApi.mjs';
import { HouseholdYamlDocumentStore } from '#adapters/persistence/yaml/HouseholdYamlDocumentStore.mjs';
import { YamlObservedStateStore } from '#adapters/persistence/yaml/YamlObservedStateStore.mjs';

function harness(files = {}) {
  const disk = {
    'triggers/sources': { livingroom: { modality: 'nfc', target: 'livingroom-tv', action: 'play-next' } },
    'triggers/bindings/nfc': {},
    'triggers/responses': {},
    'triggers/endpoints': {},
    'triggers/nfc.observed': {},
    ...files,
  };
  const loadFile = (p) => disk[p];
  const saveFile = (p, d) => { disk[p] = d; };
  const observedStore = new YamlObservedStateStore({ loadFile, saveFile });
  observedStore.load();
  const repo = new YamlTriggerConfigRepository({ saveFile, observedStore });
  repo.loadRegistry({ loadFile });
  return { repo, disk };
}

describe('YamlTriggerConfigRepository split writes', () => {
  it('recordObserved writes to history, never to bindings', async () => {
    const { repo, disk } = harness();
    const r = await repo.recordObserved('aa', '2026-07-11 10:00:00');
    expect(r.created).toBe(true);
    expect(disk['triggers/nfc.observed'].aa.count).toBe(1);
    expect(disk['triggers/bindings/nfc'].aa).toBeUndefined();
  });

  it('setNfcNote writes note to bindings (config) and timestamp to history', async () => {
    const { repo, disk } = harness();
    const r = await repo.setNfcNote('bb', 'Pinocchio', '2026-07-11 10:00:00');
    expect(r.created).toBe(true);
    expect(disk['triggers/bindings/nfc'].bb.note).toBe('Pinocchio');
    expect(disk['triggers/bindings/nfc'].bb.scanned_at).toBeUndefined();
    expect(disk['triggers/nfc.observed'].bb.last_seen).toBe('2026-07-11 10:00:00');
  });

  it('reports and broadcasts a saved note while surfacing a separate history failure', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nfc-note-'));
    try {
      const files = new HouseholdYamlDocumentStore({ householdDirectory: root });
      files.save('triggers/sources', { desk: { modality: 'nfc', target: 'desk-tv', action: 'play' } });
      const history = path.join(root, 'triggers/nfc.observed.yml');
      const damaged = 'private: [unfinished';
      fs.writeFileSync(history, damaged);
      const logger = { error: vi.fn() };
      const broadcast = vi.fn();
      const { triggerDispatchService, tagRegistry } = createTriggerApiRouter({
        deviceServices: { deviceService: {} }, wakeAndLoadService: {}, broadcast, logger,
        contentIdResolver: { resolve: id => id }, loadFile: files.load, saveFile: files.save,
        loadForUpdate: files.loadForUpdate,
      });
      const result = await triggerDispatchService.setNote('desk', 'nfc', 'aa', 'Library');
      expect(files.load('triggers/bindings/nfc').aa.note).toBe('Library');
      expect(fs.readFileSync(history, 'utf8')).toBe(damaged);
      expect(result).toEqual({ ok: true, location: 'desk', modality: 'nfc', value: 'aa', note: 'Library', created: true });
      expect(broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: 'trigger.note_set', note: 'Library' }));
      expect(logger.error).toHaveBeenCalledWith('trigger.observed_recorded.failed',
        expect.objectContaining({ location: 'desk', uid: 'aa', code: 'YAML_MALFORMED' }));
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(logger.error.mock.calls)).not.toContain(damaged);
      await expect(tagRegistry.recordObserved('aa', 'later')).rejects.toMatchObject({ code: 'YAML_MALFORMED' });
      expect(fs.readFileSync(history, 'utf8')).toBe(damaged);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
