import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { YamlGamingExperienceManifestStore } from "./YamlGamingExperienceManifestStore.mjs";

const dirs = [];
function fixture() { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gaming-manifests-')); dirs.push(dir); return dir; }
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

describe('YamlGamingExperienceManifestStore', () => {
  it('loads only mounted manifests and validates their independent contract', () => {
    const dir = fixture();
    fs.writeFileSync(path.join(dir, 'dice.yml'), 'schema_version: 2\nid: dice\nversion: 1\ntheme: { id: table }\nsurfaces:\n  - id: party-games\n    presenter: dice-table\n    authority_modes: [remote]\n    inputs: [keyboard, remote]\nresult_schema: gaming-result/v1\n');
    const store = new YamlGamingExperienceManifestStore({ manifestsDir: dir });
    expect(store.list()).toEqual([{ schema_version: 2, id: 'dice', version: 1, theme: { id: 'table' }, surfaces: [{ id: 'party-games', presenter: 'dice-table', authority_modes: ['remote'], inputs: ['keyboard', 'remote'] }], result_schema: 'gaming-result/v1', hash: expect.stringMatching(/^[a-f0-9]{64}$/) }]);
    expect(store.get('dice')).toMatchObject({ version: 1 });
    expect(store.get('../dice')).toBeNull();
  });

  // One malformed manifest degrades only its own game: the others still list, and it is
  // reported once (per file and content) until it changes.
  const logged = () => {
    const lines = [];
    return { lines, logger: { warn: (event, data) => lines.push({ event, data }) } };
  };
  const GOOD = 'schema_version: 2\nid: dice\nversion: 1\nsurfaces: [{ id: party-games, presenter: dice-table, authority_modes: [remote], inputs: [remote] }]\nresult_schema: gaming-result/v1\n';

  it.each([
    ['a bad id', 'id: Bad Name\nversion: 0\n', 'manifest id is invalid'],
    ['a bad setup kind', 'schema_version: 2\nid: other\nversion: 1\nsurfaces: [{ id: party-games, presenter: dice-table, authority_modes: [remote], inputs: [remote] }]\nresult_schema: gaming-result/v1\nsetup: { kind: maybe }\n', 'setup kind is invalid'],
    ['bad renderer embeddings', 'schema_version: 2\nid: other\nversion: 1\nsurfaces: [{ id: party-games, presenter: dice-table, authority_modes: [remote], inputs: [remote], renderer_embeddings: [{ id: Bad, optional: yes }] }]\nresult_schema: gaming-result/v1\n', 'renderer embeddings are invalid'],
    ['YAML that does not parse', 'id: [other\n', ''],
    ['a duplicate key', 'id: other\nid: other\n', ''],
  ])('leaves out a manifest with %s, keeps the others, and warns once', (_label, text, message) => {
    const dir = fixture();
    fs.writeFileSync(path.join(dir, 'dice.yml'), GOOD);
    fs.writeFileSync(path.join(dir, 'bad.yml'), text);
    const { lines, logger } = logged();
    const store = new YamlGamingExperienceManifestStore({ manifestsDir: dir, logger });
    expect(store.list().map((manifest) => manifest.id)).toEqual(['dice']);
    expect(store.get('dice')).toMatchObject({ id: 'dice' });
    store.list();
    expect(lines).toEqual([{ event: 'gaming.manifest.invalid', data: { file: 'bad.yml', message: expect.stringContaining(message) } }]);
    fs.writeFileSync(path.join(dir, 'bad.yml'), `${text}# changed\n`);
    store.list();
    expect(lines).toHaveLength(2);
  });

  describe('capabilities', () => {
    const BASE = 'schema_version: 2\nid: game-a\nversion: 1\nsurfaces: [{ id: party-games, presenter: stage-a, authority_modes: [remote], inputs: [remote] }]\nresult_schema: gaming-result/v1\n';
    const load = (capabilities) => {
      const dir = fixture();
      fs.writeFileSync(path.join(dir, 'game-a.yml'), `${BASE}capabilities: ${capabilities}\n`);
      return new YamlGamingExperienceManifestStore({ manifestsDir: dir }).list()[0];
    };

    it('loads the declared capabilities as part of the manifest (and its hash)', () => {
      const declared = '{ history_policy: { legacy_setup_field: old_policy }, clue_history: { setup_field: played_ids }, per_participant_presentation: { setup_field: picks, schema: picks/v1, modes: [plain, spoken] }, setup_versions: { flow_version: 2 } }';
      const manifest = load(declared);
      expect(manifest.capabilities).toEqual({
        history_policy: { legacy_setup_field: 'old_policy' },
        clue_history: { setup_field: 'played_ids' },
        per_participant_presentation: { setup_field: 'picks', schema: 'picks/v1', modes: ['plain', 'spoken'] },
        setup_versions: { flow_version: 2 },
      });
      expect(load('{ history_policy: true }').capabilities).toEqual({ history_policy: true });
      expect(load('{}').hash).not.toBe(manifest.hash);
    });

    it('reads capabilities: null as absent', () => {
      expect(load('null').capabilities).toBeNull();
      expect(load('~').capabilities).toBeNull();
    });

    it('leaves a capability it does not know to a newer reader', () => {
      expect(load('{ later_capability: { any: shape } }').capabilities).toEqual({ later_capability: { any: 'shape' } });
    });

    it('keeps a manifest whose capabilities are malformed, as authored, for its reader to treat as none', () => {
      const manifest = load('{ clue_history: true }');
      expect(manifest).toMatchObject({ id: 'game-a', capabilities: { clue_history: true } });
    });
  });
});
