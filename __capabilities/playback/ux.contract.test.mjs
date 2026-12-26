import { statSync } from 'node:fs';
import { expect, it } from 'vitest';
import { clip, contract, requirements, surfaces } from '../../tests/_lib/playback-ux/contract.mjs';

it('registers real implementations and assigns each profile a reachability rule', () => {
  expect(Object.keys(surfaces)).toEqual(expect.arrayContaining(['media.now', 'media.remote', 'feed.remote', 'android.now']));
  expect(Object.keys(contract.controls)).toEqual(['repeatItem']);
  const { directOrMenu, mayOpenSameSession } = contract.controls.repeatItem;
  expect([...directOrMenu, ...mayOpenSameSession].sort()).toEqual([...contract.profiles].sort());
  for (const [id, { profile, targets, source }] of Object.entries(surfaces)) {
    expect(statSync(new URL('../../' + source, import.meta.url)).isFile(), id).toBe(true);
    expect(targets.length, id).toBeGreaterThan(0);
    for (const target of targets) {
      for (const state of ['playing', 'paused']) {
        for (const queued of [false, true]) {
          expect(requirements(id, target, clip({ state, queued })), id).toEqual({
            repeatItem: { enable: 'one', disable: 'off', mayDelegate: !['full', 'standard'].includes(profile) },
          });
        }
      }
    }
  }
});

it('checks repeatability independently of presentation and device location', () => {
  for (const snapshot of [clip({ locked: true }), clip({ live: true }), clip({ state: 'idle' }),
    { ...clip(), currentItem: null }]) {
    expect(requirements('media.remote', 'screen', snapshot)).toEqual({});
  }
  const other = { contentId: 'video:next' };
  for (const items of [[other], [clip().currentItem, other]]) {
    expect(requirements('media.now', 'local', { ...clip(), queue: { items } })).toEqual({});
  }
  expect(requirements('media.remote', 'screen', clip(), false)).toEqual({});
  expect(() => requirements('media.now', 'screen', clip())).toThrow(/target/);
});
