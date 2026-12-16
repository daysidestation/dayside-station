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

  it('fails closed on malformed mounted artifacts', () => {
    const dir = fixture();
    fs.writeFileSync(path.join(dir, 'bad.yml'), 'id: Bad Name\nversion: 0\n');
    expect(() => new YamlGamingExperienceManifestStore({ manifestsDir: dir }).list()).toThrow('manifest id is invalid');
  });

  it('fails closed on malformed setup and optional renderer contracts', () => {
    const dir = fixture();
    fs.writeFileSync(path.join(dir, 'bad.yml'), 'schema_version: 2\nid: dice\nversion: 1\nsurfaces: [{ id: party-games, presenter: dice-table, authority_modes: [remote], inputs: [remote] }]\nresult_schema: gaming-result/v1\nsetup: { kind: maybe }\n');
    expect(() => new YamlGamingExperienceManifestStore({ manifestsDir: dir }).list()).toThrow('setup kind is invalid');
    fs.writeFileSync(path.join(dir, 'bad.yml'), 'schema_version: 2\nid: dice\nversion: 1\nsurfaces: [{ id: party-games, presenter: dice-table, authority_modes: [remote], inputs: [remote], renderer_embeddings: [{ id: Bad, optional: yes }] }]\nresult_schema: gaming-result/v1\n');
    expect(() => new YamlGamingExperienceManifestStore({ manifestsDir: dir }).list()).toThrow('renderer embeddings are invalid');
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

    it('reads capabilities: null as absent, not as malformed', () => {
      expect(load('null').capabilities).toBeNull();
      expect(load('~').capabilities).toBeNull();
    });

    it('leaves a capability it does not know to a newer reader', () => {
      expect(load('{ later_capability: { any: shape } }').capabilities).toEqual({ later_capability: { any: 'shape' } });
    });

    it.each([
      ['not a map', '[history_policy]'],
      ['a history policy that is neither true nor a field', '{ history_policy: yes-please }'],
      ['a clue history without its field', '{ clue_history: true }'],
      ['a presentation without modes', '{ per_participant_presentation: { setup_field: picks, schema: picks/v1, modes: [] } }'],
      ['a presentation with a repeated mode', '{ per_participant_presentation: { setup_field: picks, schema: picks/v1, modes: [a, a] } }'],
      ['a presentation without a schema', '{ per_participant_presentation: { setup_field: picks, modes: [a] } }'],
      ['a setup version that is not a positive integer', '{ setup_versions: { flow_version: 1.5 } }'],
      ['a setup version on a bad field', '{ setup_versions: { "Flow Version": 1 } }'],
    ])('fails closed on %s', (_label, capabilities) => {
      expect(() => load(capabilities)).toThrow('capabilities are invalid');
    });
  });
});
