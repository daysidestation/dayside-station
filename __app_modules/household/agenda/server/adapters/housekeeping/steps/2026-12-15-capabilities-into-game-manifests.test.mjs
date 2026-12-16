import { it, expect, afterEach } from 'vitest';
import step from './2026-12-15-capabilities-into-game-manifests.mjs';
import { programStepRig } from '../programStepRig.mjs';
import { contentDigest } from '../../../application/OccurrenceWriter.mjs';

const MANIFEST_A = 'gaming/manifests/game-a.yml';
const MANIFEST_B = 'gaming/manifests/game-b.yml';
const OTHER = 'gaming/manifests/game-z.yml';
const MALFORMED = 'gaming/manifests/game-c.yml';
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
const OTHER_TEXT = '# no capabilities for this one\nid: game-z\nversion: 1\n';

// An invented item type: it has capabilities for game-a and game-b, none for others.
const CAPABILITIES = {
  'game-a': { history_policy: { legacy_setup_field: 'old_policy' }, per_participant_presentation: { setup_field: 'picks', schema: 'picks/v1', modes: ['plain', 'spoken'] } },
  'game-b': { setup_versions: { flow_version: 2 } },
};
function itemTypes() {
  return {
    legacyExperienceCapabilities({ document }) {
      if (!document || typeof document !== 'object' || Array.isArray(document)) throw Object.assign(new Error('bad'), { code: 'invalid_document' });
      return CAPABILITIES[document.id] ? structuredClone(CAPABILITIES[document.id]) : null;
    },
  };
}

let rig;
afterEach(() => rig.cleanup());

async function seeded(files, ports = itemTypes()) {
  rig = await programStepRig(step, { listDigest: contentDigest, itemTypes: ports });
  for (const [rel, text] of Object.entries(files)) rig.write(rel, text);
}

it('adds the capabilities to each manifest the item type names, keeps every byte, archives first; a second run is a noop', async () => {
  await seeded({ [MANIFEST_A]: WITH_COMMENTS, [MANIFEST_B]: B_TEXT, [OTHER]: OTHER_TEXT, 'gaming/manifests/notes.txt': 'not a manifest' });
  const first = await rig.run();
  expect(first.outcome).toBe('done');
  expect(first.rewritten).toEqual([MANIFEST_A, MANIFEST_B]);
  const after = rig.read(MANIFEST_A);
  // Only the new pair is added, after everything that was there.
  expect(after.startsWith(`${WITH_COMMENTS}\n`)).toBe(true);
  expect(after.slice(WITH_COMMENTS.length + 1)).toBe(`capabilities:
  history_policy:
    legacy_setup_field: old_policy
  per_participant_presentation:
    setup_field: picks
    schema: picks/v1
    modes:
      - plain
      - spoken
`);
  expect(rig.read(MANIFEST_B)).toBe(`${B_TEXT}capabilities:\n  setup_versions:\n    flow_version: 2\n`);
  expect(rig.read(OTHER)).toBe(OTHER_TEXT);
  expect(rig.read(`agendas/_archive/${step.id}/${MANIFEST_A}`)).toBe(WITH_COMMENTS);
  expect(rig.read(`agendas/_archive/${step.id}/${MANIFEST_B}`)).toBe(B_TEXT);
  expect(rig.exists(`agendas/_archive/${step.id}/${OTHER}`)).toBe(false);
  const rewrites = rig.logs.filter((line) => line.event === 'agenda.housekeeping.step' && line.data.action === 'rewrite').map((line) => line.data.path);
  expect(rewrites).toEqual([MANIFEST_A, MANIFEST_B]);

  const second = await rig.run();
  expect(second.outcome).toBe('noop');
  expect(second.rewritten).toEqual([]);
  expect(rig.read(MANIFEST_A)).toBe(after);
});

it('leaves a manifest that already declares other capabilities as it is, and says so', async () => {
  const own = 'id: game-b\nversion: 2\ncapabilities:\n  setup_versions:\n    flow_version: 9\n';
  await seeded({ [MANIFEST_B]: own });
  const result = await rig.run();
  expect(result.outcome).toBe('noop');
  expect(rig.read(MANIFEST_B)).toBe(own);
  expect(rig.logs).toContainEqual({ level: 'warn', event: 'agenda.housekeeping.skip', data: expect.objectContaining({ path: MANIFEST_B, reason: 'capabilities_present' }) });
});

it('reaches a manifest spelled .yaml or in capitals, as the manifest store loads it', async () => {
  await seeded({ 'gaming/manifests/game-a.yaml': B_TEXT.replace('game-b', 'game-a'), 'gaming/manifests/Game-B.YML': B_TEXT });
  const result = await rig.run();
  expect(result.outcome).toBe('done');
  expect(result.rewritten).toEqual(['gaming/manifests/Game-B.YML', 'gaming/manifests/game-a.yaml']);
  expect(rig.read('gaming/manifests/game-a.yaml')).toContain('capabilities:\n  history_policy:');
});

it('reaches every manifest file the store loads, whatever its name', async () => {
  const names = ['Game A.yml', '_draft.yml', '.hidden.yaml', 'game b.v2.YAML'];
  await seeded(Object.fromEntries(names.map((name) => [`gaming/manifests/${name}`, B_TEXT])));
  const result = await rig.run();
  expect(result.outcome).toBe('done');
  expect([...result.rewritten].sort()).toEqual(names.map((name) => `gaming/manifests/${name}`).sort());
});

it('keeps a comment on the capabilities: null line when filling it', async () => {
  const text = 'id: game-b\nversion: 2\ncapabilities: null # filled by housekeeping\nresult_schema: gaming-result/v1\n';
  await seeded({ [MANIFEST_B]: text });
  expect((await rig.run()).outcome).toBe('done');
  expect(rig.read(MANIFEST_B)).toBe('id: game-b\nversion: 2\ncapabilities: # filled by housekeeping\n  setup_versions:\n    flow_version: 2\nresult_schema: gaming-result/v1\n');
});

it('fills a hand-written capabilities: null, which the store reads as absent', async () => {
  const text = '# kept\nid: game-b\nversion: 2\ncapabilities: null\n';
  await seeded({ [MANIFEST_B]: text });
  const result = await rig.run();
  expect(result.outcome).toBe('done');
  const after = rig.read(MANIFEST_B);
  expect(after).toContain('# kept');
  expect(after).toContain('capabilities:\n  setup_versions:\n    flow_version: 2');
  expect(rig.read(`agendas/_archive/${step.id}/${MANIFEST_B}`)).toBe(text);
  expect((await rig.run()).outcome).toBe('noop');
});

it('a malformed manifest fails the step before any file is touched', async () => {
  await seeded({ [MANIFEST_A]: WITH_COMMENTS, [MALFORMED]: 'id: [game-c\n' });
  const result = await rig.run();
  expect(result.outcome).toBe('failed');
  expect(rig.read(MANIFEST_A)).toBe(WITH_COMMENTS);
  expect(rig.exists(`agendas/_archive/${step.id}`)).toBe(false);
});

it('refuses without the item-type port and touches nothing', async () => {
  await seeded({ [MANIFEST_A]: WITH_COMMENTS }, {});
  const result = await rig.run();
  expect(result.outcome).toBe('failed');
  expect(rig.read(MANIFEST_A)).toBe(WITH_COMMENTS);
});

it('may touch only the manifest folder\'s manifests among household files', async () => {
  const refused = [];
  const probe = {
    id: '2026-12-15-probe',
    async run(ctx) {
      for (const rel of ['gaming/manifests/../games.yml', 'gaming/manifests/sub/game-a.yml', 'gaming/manifests/..', 'gaming/manifests/a\0.yml', 'gaming/games.yml', 'gaming/manifests/game-a.json']) {
        try { ctx.householdFiles.addYamlKey(rel, 'capabilities', {}); } catch (error) { refused.push(error.code); }
      }
      return { outcome: 'noop' };
    },
  };
  rig = await programStepRig(probe, { listDigest: contentDigest });
  rig.write('gaming/games.yml', 'id: x\n');
  await rig.run();
  expect(refused).toEqual(Array(6).fill('path_refused'));
  expect(rig.read('gaming/games.yml')).toBe('id: x\n');
});
