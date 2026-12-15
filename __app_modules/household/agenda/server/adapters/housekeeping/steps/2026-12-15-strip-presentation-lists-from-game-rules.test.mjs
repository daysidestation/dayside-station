import { it, expect, afterEach } from 'vitest';
import step from './2026-12-15-strip-presentation-lists-from-game-rules.mjs';
import { programStepRig } from '../programStepRig.mjs';
import { contentDigest } from '../../../application/OccurrenceWriter.mjs';

const DEFINITION = 'gaming/games/game-a/rules.yml';
const BARE = 'gaming/games/game-b/rules.yml';
const MALFORMED = 'gaming/games/game-c/rules.yml';
// An invented item type's definitions keep a replay-only list under `named.lists`.
const WITH_LISTS = `# A family definition
rounds: 3   # three rounds
order:
- a
- b
named:
  # replay-only
  lists:
    - child-1
  keep: yes
music: quiet
`;
const ONLY_LISTS = `rounds: 1
named:
  lists: [child-1]
`;
const BARE_TEXT = '# untouched\nrounds: 2\n';

function itemTypes() {
  return {
    legacyPresentationPaths({ document }) {
      if (!document || typeof document !== 'object') throw Object.assign(new Error('bad'), { code: 'invalid_document' });
      return document.named && Object.hasOwn(document.named, 'lists') ? [['named', 'lists']] : [];
    },
  };
}

let rig;
afterEach(() => rig.cleanup());

async function seeded(files) {
  rig = await programStepRig(step, { listDigest: contentDigest, itemTypes: itemTypes() });
  for (const [rel, text] of Object.entries(files)) rig.write(rel, text);
}

it('strips the lists from each definition, keeps every comment, archives first; a second run is a noop', async () => {
  await seeded({ [DEFINITION]: WITH_LISTS, [BARE]: BARE_TEXT, 'gaming/games/game-d/rules.yml': ONLY_LISTS });
  const first = await rig.run();
  expect(first.outcome).toBe('done');
  expect(first.rewritten).toEqual([DEFINITION, 'gaming/games/game-d/rules.yml']);
  const after = rig.read(DEFINITION);
  for (const comment of ['# A family definition', '# three rounds', '# replay-only']) expect(after).toContain(comment);
  expect(after).not.toContain('lists');
  expect(after).toContain('keep: yes');
  // Only the removed lines change: alignment and sequence indentation are kept byte for byte.
  expect(after).toBe(WITH_LISTS.replace('  lists:\n    - child-1\n', ''));
  expect(rig.read('gaming/games/game-d/rules.yml')).toBe('rounds: 1\n');
  expect(rig.read(BARE)).toBe(BARE_TEXT);
  expect(rig.read(`agendas/_archive/${step.id}/${DEFINITION}`)).toBe(WITH_LISTS);
  expect(rig.exists(`agendas/_archive/${step.id}/${BARE}`)).toBe(false);

  const second = await rig.run();
  expect(second.outcome).toBe('noop');
  expect(rig.read(DEFINITION)).toBe(after);
});

it('a malformed definition fails the step before any file is touched', async () => {
  await seeded({ [DEFINITION]: WITH_LISTS, [MALFORMED]: 'named: [a\n' });
  const result = await rig.run();
  expect(result.outcome).toBe('failed');
  expect(rig.read(DEFINITION)).toBe(WITH_LISTS);
  expect(rig.read(MALFORMED)).toBe('named: [a\n');
});

it('refuses without the item-type port and touches nothing', async () => {
  rig = await programStepRig(step, { listDigest: contentDigest, itemTypes: {} });
  rig.write(DEFINITION, WITH_LISTS);
  const result = await rig.run();
  expect(result.outcome).toBe('failed');
  expect(rig.read(DEFINITION)).toBe(WITH_LISTS);
});
