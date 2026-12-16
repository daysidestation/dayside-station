import { it, expect, afterEach } from 'vitest';
import step from './2026-12-15-capabilities-into-game-manifests.mjs';
import { stepRig } from '../stepRig.mjs';

// Retired in Phase 11 PR B: it no longer knows what a manifest without capabilities
// was meant to have, so it writes nothing, ever.
const DECLARED = '# own\nid: game-a\nversion: 1\ncapabilities:\n  setup_versions:\n    flow_version: 2\n';
const NONE = 'id: game-b\nversion: 1\ncapabilities: {}\n';

let rig;
afterEach(() => rig?.cleanup());
async function seeded(files) {
  rig = await stepRig(step);
  for (const [rel, text] of Object.entries(files)) rig.write(rel, text);
}

it('completes, touching nothing, where every manifest declares its capabilities or there are none', async () => {
  await seeded({ 'item-type-a/manifests/game-a.yml': DECLARED, 'item-type-a/manifests/game-b.yml': NONE });
  const result = await rig.run();
  expect(result).toMatchObject({ outcome: 'noop', rewritten: [], archived: [] });
  expect(rig.read('item-type-a/manifests/game-a.yml')).toBe(DECLARED);
  await seeded({});
  expect((await rig.run()).outcome).toBe('noop');
});

it('stays pending, logged per manifest and touching nothing, where a manifest has no capabilities or null', async () => {
  const keyless = 'id: game-c\nversion: 1\n';
  const nulled = 'id: game-d\nversion: 1\ncapabilities: null\n';
  await seeded({ 'item-type-a/manifests/game-a.yml': DECLARED, 'item-type-a/manifests/game-c.yml': keyless, 'item-type-a/manifests/game-d.yml': nulled });
  const result = await rig.run();
  expect(result).toMatchObject({ outcome: 'pending', rewritten: [], archived: [] });
  expect(rig.read('item-type-a/manifests/game-c.yml')).toBe(keyless);
  expect(rig.read('item-type-a/manifests/game-d.yml')).toBe(nulled);
  const pending = rig.logs.filter((line) => line.event === 'agenda.housekeeping.pending' && line.data.stepId === step.id).map((line) => [line.level, line.data.path, line.data.reason]);
  expect(pending).toEqual([['warn', 'item-type-a/manifests/game-c.yml', 'capabilities_unknown'], ['warn', 'item-type-a/manifests/game-d.yml', 'capabilities_unknown']]);
  expect(rig.exists(`agendas/_archive/${step.id}`)).toBe(false);
});
