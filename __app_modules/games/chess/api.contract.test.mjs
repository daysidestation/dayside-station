import { expect, it } from 'vitest';
import { pianoChessFixture, gamesPrefix, pianoOwner } from '../../../tests/_lib/api-contract/pianoChessFixture.mjs';

it('reconciles native Chess shared actions and protects live games and participant reads', async () => {
  const { call, auth, session, nativeConfig, liveChess, compiled, validate, origin, station } = await pianoChessFixture();
  const root = gamesPrefix + '/chess';
  const patch = { default_rung: 'easy' };
  const config = await auth(call.put(root + '/config?user=player')).send(patch).expect(200);
  validate('put', root + '/config', patch, config);
  expect(nativeConfig.get('player')).toEqual(patch);
  await call.put(root + '/config?user=player').send({ default_rung: 'hard' }).expect(401);
  expect(nativeConfig.get('player')).toEqual(patch);
  const host = { host: { id: 'player', name: 'Player' }, deviceId: 'piano' };
  await call.post(root + '/live').send(host).expect(401);
  expect(liveChess.list()).toEqual([]);
  // A device proof in the catalog cannot bypass the dedicated station host's
  // route-specific admission. Even a room grant cannot open this mutation.
  station.grants.push({ action: 'room.view', scope: 'resource', resource: { type: 'app', id: 'piano-games' } });
  await call.post(root + '/live').set({ Host: 'station.example', Origin: origin,
    'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=station-fixture' }).send(host).expect(403);
  expect(liveChess.list()).toEqual([]);
  const offered = await auth(call.post(root + '/live')).send(host).expect(200);
  validate('post', root + '/live', host, offered);
  const gamePath = root + '/live/' + offered.body.game.id;
  const before = liveChess.list();
  await auth(call.post(gamePath + '/resign')).send({ by: 'stranger' }).expect(403);
  session.current = false;
  await auth(call.post(gamePath + '/leave')).send({ by: 'player' }).expect(403);
  session.current = true;
  expect(liveChess.list()).toEqual(before);
  const guest = { player: { id: 'other', name: 'Other' }, deviceId: 'tablet' };
  const joined = await auth(call.post(gamePath + '/join')).send(guest).expect(200);
  validate('post', root + '/live/{id}/join', guest, joined);
  const { host: hostSeat, guest: guestSeat } = joined.body.game;
  const white = hostSeat.color === 'w' ? hostSeat.id : guestSeat.id;
  const move = { by: white, ply: 0, from: 'e2', to: 'e4' };
  const moved = await auth(call.post(gamePath + '/move')).send(move).expect(200);
  validate('post', root + '/live/{id}/move', move, moved);
  expect(moved.body.game.moves).toHaveLength(1);
  const wrongTurn = await auth(call.post(gamePath + '/move')).send({ ...move, ply: 1, from: 'e4', to: 'e5' }).expect(409);
  validate('post', root + '/live/{id}/move', { ...move, ply: 1, from: 'e4', to: 'e5' }, wrongTurn);
  expect(liveChess.get(offered.body.game.id)).toEqual(moved.body.game);
  const restore = { ...host, restore: { id: 'live-restored', guest: guest.player, hostColor: 'w', moves: [{ from: 'e2', to: 'e4' }] } };
  const restored = await auth(call.post(root + '/live')).send(restore).expect(200);
  validate('post', root + '/live', restore, restored);
  expect(restored.body.game.moves).toHaveLength(1);
  const resumable = await auth(call.get(root + '/users/player/resumable')).expect(200);
  validate('get', root + '/users/{userId}/resumable', undefined, resumable);
  expect(resumable.body.game).toBeNull();
  await auth(call.head(root + '/users/other/resumable')).expect(403);
  expect(compiled.openApi.paths[root + '/config'].put['x-dayside-iam'].variants[''].permissionRef)
    .toEqual({ owner: pianoOwner, action: 'piano-games.write' });
}, 90000);
