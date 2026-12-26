import { expect, it, vi } from 'vitest';
import { ShareRouter } from './ShareRouter.mjs';

const routed = async (input) => {
  const accept = vi.fn(async () => ({ kind: 'video' }));
  const router = new ShareRouter({ logger: { info() {}, warn() {} }, handlers: [{ kind: 'media', matches: () => true, holds: async (address) => !address.includes('gone'), accept }] });
  await router.route({ text: 'https://music.example/7', target: 'den-tv', username: null, ...input });
  return accept.mock.calls[0][0];
};

it('sends the web choices after the taken one along, ending with the page', async () => {
  const play = ['url:https://m.example/gone.mp4', 'url:https://m.example/7.mp4', 'immich:abc', 'url:https://m.example/7.mp3'];
  expect(await routed({ play, details: { title: 'Seven' } })).toMatchObject({
    url: 'url:https://m.example/7.mp4',
    details: { title: 'Seven', others: ['url:https://m.example/7.mp3', 'url:https://music.example/7'] },
  });
});
it('a plain link and a library item carry nothing extra', async () => {
  expect(await routed({})).not.toHaveProperty('details');
  expect(await routed({ play: ['immich:abc'] })).not.toHaveProperty('details');
});
