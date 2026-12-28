import { expect, it } from 'vitest';
import { listHostScreens } from './listHostScreens.mjs';

it('exposes only screen targets and fresh party sessions', () => {
  const devices = ['tv', 'hall', 'den', 'phone'].map(id => ({ id, capabilities: { screen: id !== 'phone' } }));
  const tracker = { current: id => id === 'den' ? null : {
    scene: { app: { id: id === 'tv' ? 'party-games' : 'other', sessionId: 'one', title: 'Quiz' } },
  } };
  expect(listHostScreens(devices, tracker, { isFresh: () => false })).toEqual([
    { id: 'tv', name: 'tv', online: true, game: { sessionId: 'one', title: 'Quiz' } },
    { id: 'hall', name: 'hall', online: true, game: null },
    { id: 'den', name: 'den', online: false, game: null },
  ]);
});
