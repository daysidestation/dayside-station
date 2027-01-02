import { beforeEach, expect, it } from 'vitest';
import { LiveChessError, LiveChessService } from '../../server/application/LiveChessService.mjs';
import { startGame } from './startGame.js';

const alex = { id: 'alex', name: 'Alex' }, robin = { id: 'robin', name: 'Robin' }, coach = { id: 'jordan', name: 'Jordan' };
let service, api;
beforeEach(() => {
  let next = 0;
  service = new LiveChessService({ idFactory: () => String(next += 1), isHousehold: (id) => ['alex', 'robin', 'jordan'].includes(id) });
  // The routes, without HTTP: a refusal carries the board.
  const answer = async run => { try { return { game: await run(), error: null }; } catch (error) { if (!(error instanceof LiveChessError)) throw error; return { game: error.game, error: error.code }; } };
  api = { list: async () => ({ games: service.list() }), offer: body => answer(() => service.offer(body)), join: (id, body) => answer(() => service.join(id, body)), leave: (id, body) => answer(() => service.leave(id, body)) };
});
const start = person => startGame(api, { person, caller: coach });

it('seats the two at once, with the child on White', async () => {
  const { game, joined } = await start(alex);
  expect(joined).toBe(true);
  expect(game).toMatchObject({ state: 'playing', host: { id: 'alex', color: 'w' }, guest: { id: 'jordan', color: 'b' } });
});

it('comes back to the game that was put away, and takes an offer made at the piano', async () => {
  const { game } = await start(alex);
  expect(await start(alex)).toMatchObject({ joined: false, game: { id: game.id } });
  const offer = await service.offer({ host: robin, deviceId: 'den-tablet' });
  expect(await start(robin)).toMatchObject({ joined: true, game: { id: offer.id } });
});

it('comes back to a game that the caller offered', async () => {
  const { id } = await service.offer({ host: coach });
  await service.join(id, { player: alex });
  expect(await start(alex)).toMatchObject({ joined: false, game: { id } });
});

it('leaves a game with somebody else alone', async () => {
  const { id } = await service.offer({ host: alex });
  await service.join(id, { player: robin });
  expect((await start(alex)).problem).toBe('Alex is already playing against Robin.');
  expect((await start(robin)).problem).toBe('Robin is already playing against Alex.');
  expect(service.list()).toHaveLength(1);
});

it.each([['their own offer', undefined], ['an offer made at the piano', 'piano-key-0123456789']])('leaves nothing behind for a caller from outside the household: %s', async (_what, key) => {
  if (key) await service.offer({ host: alex, key });
  const { game, problem } = await startGame(api, { person: alex, caller: { id: 'stranger', name: 'Sam' } });
  expect(game).toBeUndefined();
  expect(problem).toBe('Only people of this household can play chess in a call.');
  expect(service.list()).toMatchObject([{ state: key ? 'open' : 'ended', guest: null, asking: [] }]);
});

it('leaves alone an offer that the piano makes at the same moment', async () => {
  const offer = api.offer;
  api.offer = async body => { await service.offer({ host: alex, deviceId: 'den-tablet', key: 'piano-key-0123456789' }); return offer(body); };
  const { problem } = await startGame(api, { person: alex, caller: { id: 'stranger', name: 'Sam' } });
  expect(problem).toBe('Only people of this household can play chess in a call.');
  expect(service.list()).toMatchObject([{ state: 'open', asking: [] }]);
});

it('takes back its offer when the seat cannot be taken', async () => {
  api.join = async () => ({ game: null, error: 'network' });
  expect((await start(alex)).problem).toBeTruthy();
  expect(service.list()[0].state).toBe('ended');
});

it('comes back to a paused game of the two, and leaves one with somebody else alone', async () => {
  const { game } = await start(alex);
  await service.pause(game.id);
  expect(await start(alex)).toMatchObject({ joined: false, game: { id: game.id, state: 'paused' } });
  await service.resume(game.id);
  await service.leave(game.id, { by: 'alex' });
  const { id } = await service.offer({ host: alex });
  await service.join(id, { player: robin });
  await service.pause(id);
  expect((await start(alex)).problem).toBe('Alex is already playing against Robin.');
});
