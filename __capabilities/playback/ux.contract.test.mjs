import { playbackRequirements } from './ux.contract.mjs';
import { statSync } from 'node:fs';
import { expect, it } from 'vitest';
import { clip, playlist, contract, requirements, surfaces } from '../../tests/_lib/playback-ux/contract.mjs';

it('registers real implementations and assigns each profile a reachability rule', () => {
  expect(Object.keys(surfaces)).toEqual(expect.arrayContaining(['media.now', 'media.remote', 'feed.remote', 'android.now']));
  expect(Object.keys(contract.controls)).toEqual(['repeatItem', 'playbackRate', 'queue', 'queueEdit', 'seek']);
  for (const { directOrMenu, mayOpenSameSession } of Object.values(contract.controls)) {
    expect([...directOrMenu, ...mayOpenSameSession].sort()).toEqual([...contract.profiles].sort());
  }
  for (const [id, { profile, targets, source }] of Object.entries(surfaces)) {
    expect(statSync(new URL('../../' + source, import.meta.url)).isFile(), id).toBe(true);
    expect(targets.length, id).toBeGreaterThan(0);
    for (const target of targets) {
      for (const state of ['playing', 'paused']) {
        for (const queued of [false, true]) {
          const result = requirements(id, target, clip({ state, queued }));
          if (!surfaces[id].policy) {
            const mayDelegate = !['full', 'standard'].includes(profile);
            expect(result, id).toEqual({
              playbackRate: { mayDelegate }, seek: { mayDelegate },
              repeatItem: { enable: 'one', disable: 'off', mayDelegate },
            });
          }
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
    seek: { mayDelegate: false },
    queue: { mayDelegate: false, actions: ['jump'] },
    queueEdit: { mayDelegate: false, actions: ['reorder', 'remove', 'clear'] },
  });
  expect(Object.keys(resolve(playlist({ locked: ['queueEdit', 'rate'] })))).toEqual(['queue', 'seek']);
  expect(Object.keys(resolve(playlist(), { queue: false }))).toEqual(['playbackRate', 'seek']);
  expect(resolve(clip({ live: true }))).not.toHaveProperty('playbackRate');
  expect(resolve(clip(), { rate: false })).not.toHaveProperty('playbackRate');
  for (const kind of ['podcast', 'audiobook', 'talk']) {
    const snapshot = clip({ state: 'paused' });
    Object.assign(snapshot.currentItem, { format: 'audio', terms: { kind } });
    expect(resolve(snapshot)).toHaveProperty('playbackRate');
  }
});

it('requires named, scoped exceptions and keeps new controls mandatory by default', () => {
  const extended = { ...contract, controls: { ...contract.controls, newControl: contract.controls.seek } };
  const evaluate = surface => playbackRequirements(extended, surface, 'local', clip(), {
    seek: true, repeat: true, rate: true, queue: true, queueEdit: true,
  });
  for (const surface of Object.values(surfaces).filter(s => s.policy)) {
    expect(evaluate(surface)).toHaveProperty('newControl');
  }
  expect(() => evaluate({ ...surfaces['fitness.workout'], policy: 'typo' })).toThrow(/Unknown playback policy/);
  const used = new Set(Object.values(surfaces).map(s => s.policy).filter(Boolean));
  expect(used).toEqual(new Set(Object.keys(contract.policies)));
  for (const policy of Object.values(contract.policies)) {
    expect(policy.reason.trim()).toBeTruthy();
    const keys = [...policy.optional, ...Object.keys(policy.permission ?? {}), ...Object.keys(policy.via ?? {})];
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) expect(contract.controls).toHaveProperty(key);
  }
});

it('distinguishes a workout timeline, a course, an album and ordinary playback', () => {
  const local = (id, snap = clip(), support) => requirements(id, 'local', snap, support);
  expect(local('fitness.workout')).toEqual({ seek: { via: 'thumbnailTimeline', mayDelegate: true } });
  expect(local('fitness.workout', playlist())).toEqual(local('fitness.workout'));
  expect(local('fitness.workout', clip(), { seek: false })).toEqual({});
  expect(local('fitness.music', playlist({ music: true }))).toEqual({});
  expect(local('fitness.dance')).toEqual({});
  for (const id of ['school.audio', 'school.video']) {
    expect(local(id).seek.via).toBe('chapterTransport');
  }
  expect(local('school.lesson').seek.via).toBe('checkpointGate');
  expect(local('school.reading')).toEqual({});
  expect(local('piano.singalong')).not.toHaveProperty('playbackRate');
  expect(local('piano.music', playlist({ music: true }))).toEqual({
    queue: { mayDelegate: false, actions: ['jump'] }, seek: { mayDelegate: false },
  });
  for (const id of ['piano.video', 'piano.fullscreen']) {
    expect(local(id)).toEqual({ seek: { via: 'lessonTransport', mayDelegate: false } });
    const permitted = { permissions: { allowSpeed: true } };
    expect(local(id, clip(), permitted)).toHaveProperty('playbackRate');
    expect(local(id, playlist({ locked: ['rate'] }), permitted)).not.toHaveProperty('playbackRate');
  }
});
