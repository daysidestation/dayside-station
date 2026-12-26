import { statSync } from 'node:fs';
import { expect, it } from 'vitest';
import { clip, playlist, contract, requirements, surfaces } from '../../tests/_lib/playback-ux/contract.mjs';

it('registers real implementations and assigns each profile a reachability rule', () => {
  expect(Object.keys(surfaces)).toEqual(expect.arrayContaining(['media.now', 'media.remote', 'feed.remote', 'android.now']));
  expect(Object.keys(contract.controls)).toEqual(['repeatItem', 'playbackRate', 'queue', 'queueEdit']);
  for (const { directOrMenu, mayOpenSameSession } of Object.values(contract.controls)) {
    expect([...directOrMenu, ...mayOpenSameSession].sort()).toEqual([...contract.profiles].sort());
  }
  for (const [id, { profile, targets, source }] of Object.entries(surfaces)) {
    expect(statSync(new URL('../../' + source, import.meta.url)).isFile(), id).toBe(true);
    expect(targets.length, id).toBeGreaterThan(0);
    for (const target of targets) {
      for (const state of ['playing', 'paused']) {
        for (const queued of [false, true]) {
          expect(requirements(id, target, clip({ state, queued })), id).toEqual({
            playbackRate: { mayDelegate: !['full', 'standard'].includes(profile) },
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
    expect(requirements('media.remote', 'screen', snapshot)).not.toHaveProperty('repeatItem');
  }
  const other = { contentId: 'video:next' };
  for (const items of [[other], [clip().currentItem, other]]) {
    expect(requirements('media.now', 'local', { ...clip(), queue: { items } })).not.toHaveProperty('repeatItem');
  }
  expect(requirements('media.remote', 'screen', clip(), { repeat: false })).not.toHaveProperty('repeatItem');
  expect(() => requirements('media.now', 'screen', clip())).toThrow(/target/);
});

it('keeps queue navigation independent of edits and playback rate', () => {
  const resolve = (snapshot, support) => requirements('media.remote', 'screen', snapshot, support);
  expect(resolve(playlist({ music: true }))).toEqual({
    queue: { mayDelegate: false, actions: ['jump'] },
    queueEdit: { mayDelegate: false, actions: ['reorder', 'remove', 'clear'] },
  });
  expect(Object.keys(resolve(playlist({ locked: ['queueEdit', 'rate'] })))).toEqual(['queue']);
  expect(Object.keys(resolve(playlist(), { queue: false }))).toEqual(['playbackRate']);
  expect(resolve(clip({ live: true }))).not.toHaveProperty('playbackRate');
  expect(resolve(clip(), { rate: false })).not.toHaveProperty('playbackRate');
  for (const kind of ['podcast', 'audiobook', 'talk']) {
    const snapshot = clip({ state: 'paused' });
    Object.assign(snapshot.currentItem, { format: 'audio', terms: { kind } });
    expect(resolve(snapshot)).toHaveProperty('playbackRate');
  }
});
