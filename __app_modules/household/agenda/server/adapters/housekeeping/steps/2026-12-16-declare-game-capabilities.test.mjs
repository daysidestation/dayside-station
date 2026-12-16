import { it, expect, afterEach } from 'vitest';
import yaml from 'js-yaml';
import step from './2026-12-16-declare-game-capabilities.mjs';
import retired from './2026-12-15-capabilities-into-game-manifests.mjs';
import { housekeepingSteps } from './index.mjs';
import { stepRig } from '../stepRig.mjs';

const MANIFEST_A = 'item-type-a/manifests/game-a.yml';
const MANIFEST_B = 'item-type-a/manifests/game-b.yml';
const DECLARED = 'item-type-a/manifests/game-z.yml';
const MALFORMED = 'item-type-a/manifests/game-c.yml';
// Comments, an anchor and an alias, and indented sequences: every byte must survive.
const WITH_COMMENTS = `# Game A's manifest
id: game-a
version: 1   # pinned by sessions
surfaces:
  - id: stage
    presenter: stage-a
    authority_modes:
      - remote
    inputs: &inputs
      - keyboard
  - id: other
    presenter: stage-a
    authority_modes: [remote]
    inputs: *inputs
# trailing note
result_schema: gaming-result/v1`;
const B_TEXT = 'id: game-b\nversion: 2\nresult_schema: gaming-result/v1\n';
const DECLARED_TEXT = '# declares its own\nid: game-z\nversion: 1\ncapabilities:\n  setup_versions:\n    flow_version: 9\n';

// An invented item type, shaped as the port is: a manifest with no capabilities (or
// null) declares none; one with any keeps its own.
function itemTypes() {
  return {
    declaredExperienceCapabilities({ document }) {
      if (!document || typeof document !== 'object' || Array.isArray(document)) throw Object.assign(new Error('bad'), { code: 'invalid_document' });
      return document.capabilities == null ? {} : null;
    },
  };
}

let rig;
afterEach(() => rig?.cleanup());

async function seeded(files, ports = itemTypes()) {
  rig = await stepRig(step, { itemTypes: ports });
  for (const [rel, text] of Object.entries(files)) rig.write(rel, text);
}
// The step waits on the retired one; on a household where it ran, the ledger says so.
const run = () => rig.run({ completed: [retired.id] });

it('declares no capabilities on each manifest with none, keeps every byte, archives first; a second run is a noop', async () => {
  await seeded({ [MANIFEST_A]: WITH_COMMENTS, [MANIFEST_B]: B_TEXT, [DECLARED]: DECLARED_TEXT, 'item-type-a/manifests/notes.txt': 'not a manifest' });
  const first = await run();
  expect(first.outcome).toBe('done');
  expect(first.rewritten).toEqual([MANIFEST_A, MANIFEST_B]);
  // Only the new pair is added, after everything that was there.
  expect(rig.read(MANIFEST_A)).toBe(`${WITH_COMMENTS}\ncapabilities: {}\n`);
  expect(rig.read(MANIFEST_B)).toBe(`${B_TEXT}capabilities: {}\n`);
  expect(rig.read(DECLARED)).toBe(DECLARED_TEXT);
  expect(rig.read(`agendas/_archive/${step.id}/${MANIFEST_A}`)).toBe(WITH_COMMENTS);
  expect(rig.read(`agendas/_archive/${step.id}/${MANIFEST_B}`)).toBe(B_TEXT);
  expect(rig.exists(`agendas/_archive/${step.id}/${DECLARED}`)).toBe(false);
  const rewrites = rig.logs.filter((line) => line.event === 'agenda.housekeeping.step' && line.data.action === 'rewrite').map((line) => line.data.path);
  expect(rewrites).toEqual([MANIFEST_A, MANIFEST_B]);

  const after = rig.read(MANIFEST_A);
  const second = await run();
  expect(second.outcome).toBe('noop');
  expect(second.rewritten).toEqual([]);
  expect(rig.read(MANIFEST_A)).toBe(after);
});

it('waits, pending and touching nothing, until the step that wrote the inferred capabilities is recorded', async () => {
  await seeded({ [MANIFEST_B]: B_TEXT });
  const result = await rig.run();
  expect(result.outcome).toBe('pending');
  expect(rig.read(MANIFEST_B)).toBe(B_TEXT);
  expect(rig.logs).toContainEqual({ level: 'info', event: 'agenda.housekeeping.pending', data: expect.objectContaining({ stepId: step.id, waitsFor: retired.id }) });
});

it('reaches a manifest spelled .yaml or in capitals, as the manifest store loads it', async () => {
  await seeded({ 'item-type-a/manifests/game-a.yaml': B_TEXT.replace('game-b', 'game-a'), 'item-type-a/manifests/Game-B.YML': B_TEXT });
  const result = await run();
  expect(result.outcome).toBe('done');
  expect(result.rewritten).toEqual(['item-type-a/manifests/Game-B.YML', 'item-type-a/manifests/game-a.yaml']);
  expect(rig.read('item-type-a/manifests/game-a.yaml')).toContain('capabilities: {}');
});

it('reaches every manifest file the store loads, whatever its name', async () => {
  const names = ['Game A.yml', '_draft.yml', '.hidden.yaml', 'game b.v2.YAML'];
  await seeded(Object.fromEntries(names.map((name) => [`item-type-a/manifests/${name}`, B_TEXT])));
  const result = await run();
  expect(result.outcome).toBe('done');
  expect([...result.rewritten].sort()).toEqual(names.map((name) => `item-type-a/manifests/${name}`).sort());
});

it('fills capabilities: null in place, keeping a comment on its line', async () => {
  const text = '# kept\nid: game-b\nversion: 2\ncapabilities: null # filled by housekeeping\nresult_schema: gaming-result/v1\n';
  await seeded({ [MANIFEST_B]: text });
  expect((await run()).outcome).toBe('done');
  const after = rig.read(MANIFEST_B);
  expect(after).toBe('# kept\nid: game-b\nversion: 2\ncapabilities: # filled by housekeeping\n  {}\nresult_schema: gaming-result/v1\n');
  expect(yaml.load(after).capabilities).toEqual({});
  expect(rig.read(`agendas/_archive/${step.id}/${MANIFEST_B}`)).toBe(text);
  expect((await run()).outcome).toBe('noop');
});

it('a malformed manifest fails the step before any file is touched', async () => {
  await seeded({ [MANIFEST_A]: WITH_COMMENTS, [MALFORMED]: 'id: [game-c\n' });
  const result = await run();
  expect(result.outcome).toBe('failed');
  expect(rig.read(MANIFEST_A)).toBe(WITH_COMMENTS);
  expect(rig.exists(`agendas/_archive/${step.id}`)).toBe(false);
});

it('refuses without the item-type port and touches nothing', async () => {
  await seeded({ [MANIFEST_A]: WITH_COMMENTS }, {});
  const result = await run();
  expect(result.outcome).toBe('failed');
  expect(rig.read(MANIFEST_A)).toBe(WITH_COMMENTS);
});

it('runs after the retired step it waits on, appended last', () => {
  const ids = housekeepingSteps.map((entry) => entry.id);
  expect(ids.indexOf(step.id)).toBeGreaterThan(ids.indexOf(retired.id));
  expect(ids.at(-1)).toBe(step.id);
});

it('may touch only the manifest folder\'s manifests among household files', async () => {
  const refused = [];
  const probe = {
    id: '2026-12-16-probe',
    async run(ctx) {
      for (const rel of ['item-type-a/manifests/../games.yml', 'item-type-a/manifests/sub/game-a.yml', 'item-type-a/manifests/..', 'item-type-a/manifests/a\0.yml', 'item-type-a/definitions.yml', 'item-type-a/manifests/game-a.json']) {
        try { ctx.householdFiles.addYamlKey(rel, 'capabilities', {}); } catch (error) { refused.push(error.code); }
      }
      return { outcome: 'noop' };
    },
  };
  rig = await stepRig(probe);
  rig.write('item-type-a/definitions.yml', 'id: x\n');
  await rig.run();
  expect(refused).toEqual(Array(6).fill('path_refused'));
  expect(rig.read('item-type-a/definitions.yml')).toBe('id: x\n');
});
