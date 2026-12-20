import { it, expect } from 'vitest';
import { createItemActionOwner } from './itemActionOwner.js';
import { createIdleSessionSnapshot } from '@shared-contracts/media/shapes.mjs';

it.each(['playNow', 'shuffle'])('forwards the selected song start to the screen renderer on %s', async kind => {
  const clips = [928, 2103].map((start, i) => ({
    contentId: 'plex:' + (42+i) + '#5', title: 'Carol ' + i, format: 'video',
    segment: { start, end: start + 100 }, surround: { id: 'hall' },
  }));
  let current = createIdleSessionSnapshot({ sessionId: 's', ownerId: 'tv' });
  const owner = createItemActionOwner({
    targetId: 'tv', capture: () => current, revision: () => 1,
    fetchImpl: async () => ({ok:true,json:async () => ({items:clips})}),
    apply: next => { current = next; return {ok:true}; },
  });
  const item = { contentId: 'query:tabernacle-songs', type: 'surround-segments' };
  const result = await owner.execute({kind,item,clearRest:true,operationId:'cast',tappedAt:Date.now()});
  expect(result.ok).toBe(true);
  expect(current.queue.items).toHaveLength(2);
  expect(current.position).toBe(current.currentItem.segment.start);
});
