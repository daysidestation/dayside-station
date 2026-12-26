import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { playbackRequirements } from '../../../__capabilities/playback/ux.contract.mjs';

function load(name) {
  return parse(readFileSync(new URL(`../../../__capabilities/playback/ux.${name}.yml`, import.meta.url), 'utf8'));
}
export const contract = load('contract');
export const surfaces = load('surfaces');

export function requirements(id, target, snapshot, support = {}) {
  return playbackRequirements(contract, surfaces[id], target, snapshot, {
    seek: true, repeat: true, rate: true, queue: true, queueEdit: true, ...support,
  });
}

export function clip({ state = 'playing', queued = false, locked = false, live = false } = {}) {
  const currentItem = { contentId: 'video:clip', format: 'video', title: 'Garden', duration: 35, isLive: live };
  return {
    state, currentItem, position: 5,
    config: { shuffle: false, repeat: 'off', locked: locked ? ['repeat'] : [], volume: 70 },
    queue: { items: queued ? [{ ...currentItem, queueItemId: 'q1' }] : [], currentIndex: queued ? 0 : -1, upNextCount: 0 },
  };
}

export function playlist({ music = false, locked = [] } = {}) {
  const snapshot = clip({ queued: true });
  snapshot.config.locked = locked;
  if (music) Object.assign(snapshot.currentItem, { format: 'audio', terms: { kind: 'music' } });
  snapshot.queue.items = ['Garden', 'Second', 'Third'].map((title, i) => ({
    ...snapshot.currentItem, title, contentId: i ? 'item:' + i : snapshot.currentItem.contentId, queueItemId: 'q' + (i + 1),
  }));
  return snapshot;
}
