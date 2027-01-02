import { expect, it } from 'vitest';
import { createGame, playMove } from '../../../__capabilities/gaming/portable/rulesets/chess/engine.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { pianoChessFixture, gamesPrefix, pianoOwner, chessOwner } from '../../../tests/_lib/api-contract/pianoChessFixture.mjs';
import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import { observeAccountRefusals } from '../../../tests/_lib/api-contract/observeAccountRefusals.mjs';

it('reconciles native Chess shared actions and protects live games and participant reads', async () => {
  const { call, auth, session, nativeConfig, liveChess, compiled, validate, validateSuccess, origin, station, app, runtime, operations } =
    await pianoChessFixture({ owner: chessOwner });
  await observeAccountRefusals({ app, runtime, operations });
  const root = gamesPrefix + '/chess';
  const patch = { default_rung: 'easy' };
  const config = await auth(call.put(root + '/config?user=player')).send(patch).expect(200);
  validateSuccess('put', root + '/config', patch, config);
  expect(nativeConfig.get('player')).toEqual(patch);
  await call.put(root + '/config?user=player').send({ default_rung: 'hard' }).expect(401);
  expect(nativeConfig.get('player')).toEqual(patch);
  const host = { host: { id: 'player', name: 'Player' }, deviceId: 'piano' };
  await call.post(root + '/live').send(host).expect(401);
  expect(liveChess.list()).toEqual([]);
  // A screen with only room.view may watch games but may not start one.
  station.grants = station.grants.filter(grant => grant.action === 'room.view');
  await call.post(root + '/live').set({ Host: 'station.example', Origin: origin,
    'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=station-fixture' }).send(host).expect(403);
  expect(liveChess.list()).toEqual([]);
  const offered = await auth(call.post(root + '/live')).send(host).expect(200);
  validateSuccess('post', root + '/live', host, offered);
  const gamePath = root + '/live/' + offered.body.game.id;
  const before = liveChess.list();
  const notPlaying = await auth(call.post(gamePath + '/resign')).send({ by: 'stranger' }).expect(409);
  validate('post', root + '/live/{id}/resign', { by: 'stranger' }, notPlaying);
  expect(notPlaying.body.error).toBe('not_a_player');
  session.current = false;
  await auth(call.post(gamePath + '/leave')).send({ by: 'player' }).expect(403);
  session.current = true;
  expect(liveChess.list()).toEqual(before);
  const guest = { player: { id: 'other', name: 'Other' }, deviceId: 'tablet' };
  const joined = await auth(call.post(gamePath + '/join')).send(guest).expect(200);
  validateSuccess('post', root + '/live/{id}/join', guest, joined);
  const { host: hostSeat, guest: guestSeat } = joined.body.game;
  const white = hostSeat.color === 'w' ? hostSeat.id : guestSeat.id;
  const move = { by: white, ply: 0, from: 'e2', to: 'e4' };
  const moved = await auth(call.post(gamePath + '/move')).send(move).expect(200);
  validateSuccess('post', root + '/live/{id}/move', move, moved);
  expect(moved.body.game.moves).toHaveLength(1);
  const wrongTurn = await auth(call.post(gamePath + '/move')).send({ ...move, ply: 1, from: 'e4', to: 'e5' }).expect(409);
  validate('post', root + '/live/{id}/move', { ...move, ply: 1, from: 'e4', to: 'e5' }, wrongTurn);
  expect(liveChess.get(offered.body.game.id)).toEqual(moved.body.game);
  const restore = { ...host, restore: { id: 'live-restored', guest: guest.player, hostColor: 'w', moves: [{ from: 'e2', to: 'e4' }] } };
  const restored = await auth(call.post(root + '/live')).send(restore).expect(200);
  validateSuccess('post', root + '/live', restore, restored);
  expect(restored.body.game.moves).toHaveLength(1);
  const resumable = await auth(call.get(root + '/users/player/resumable')).expect(200);
  validate('get', root + '/users/{userId}/resumable', undefined, resumable);
  expect(resumable.body.game).toBeNull();
  await auth(call.head(root + '/users/other/resumable')).expect(403);
  expect(compiled.openApi.paths[root + '/config'].put['x-dayside-iam'].variants[''].permissionRef)
    .toEqual({ owner: pianoOwner, action: 'piano-games.write' });
}, 90000);

it('shows a live game on a screen for a signed-in person, and asks before it replaces what is on', async () => {
  const { call, auth, liveChess, tv, validate, validateSuccess, compiled, operations } = await pianoChessFixture({ owner: chessOwner });
  const { id } = await liveChess.offer({ host: { id: 'player' } });
  const url = gamesPrefix + '/chess/live/' + id + '/screens';
  const documented = gamesPrefix + '/chess/live/{id}/screens';
  const examples = (method, status) => compiled.openApi.paths[documented][method].responses[status].content['application/json'].examples;
  const listed = await auth(call.get(url)).expect(200);
  validateSuccess('get', documented, undefined, listed);
  expect(listed.body).toEqual(examples('get', 200).sample.value);
  const checked = await auth(call.head(url)).expect(200);
  expect(checked.text).toBeFalsy();
  const head = operations.find(row => row.operation === 'HEAD ' + gamesPrefix + '/chess/live/:id/screens');
  observeOutcome(head.operationId, 'positive', checked);
  await call.get(url).expect(401);
  tv.inUse = true;
  await call.post(url).send({ screenId: 'tv', replace: true }).expect(401);
  expect(tv.shows).toBeNull();
  const busy = await auth(call.post(url)).send({ screenId: 'tv' }).expect(409);
  validate('post', documented, { screenId: 'tv' }, busy);
  expect(busy.body).toEqual(examples('post', 409).busy.value);
  expect(tv.shows).toBeNull();
  const taken = await auth(call.post(url)).send({ screenId: 'tv', replace: true }).expect(200);
  expect(tv.shows).toBe(id);
  validateSuccess('post', documented, { screenId: 'tv', replace: true }, taken);
  const missing = await auth(call.post(url)).send({ screenId: 'other' }).expect(404);
  validate('post', documented, { screenId: 'other' }, missing);
  await liveChess.leave(id, { by: 'player' });
  const over = await auth(call.post(url)).send({ screenId: 'tv' }).expect(409);
  expect(over.body).toEqual(examples('post', 409).over.value);
}, 90000);

it('lets a visitor into a live game only on the yes of the piano that offered it', async () => {
  const { call, auth, liveChess, validate, validateSuccess } = await pianoChessFixture({ owner: chessOwner });
  const key = 'piano-key-0123456789';
  const offer = { host: { id: 'player', name: 'Player' }, deviceId: 'piano', key };
  const offered = await auth(call.post(gamesPrefix + '/chess/live')).send(offer).expect(200);
  validate('post', gamesPrefix + '/chess/live', offer, offered);
  expect(JSON.stringify(offered.body)).not.toContain(key);
  const url = gamesPrefix + '/chess/live/' + offered.body.game.id;
  const documented = gamesPrefix + '/chess/live/{id}/answer';
  const visitor = { player: { id: 'visitor-1', name: 'Visitor', visitor: true, secret: 'visitor-secret-0123456789' } };
  const asked = await auth(call.post(url + '/join')).send(visitor).expect(200);
  validate('post', gamesPrefix + '/chess/live/{id}/join', visitor, asked);
  expect(asked.body.game).toMatchObject({ state: 'open', guest: null, asking: [{ id: 'visitor-1', name: 'Visitor' }] });
  expect(JSON.stringify(asked.body)).not.toContain(visitor.player.secret);
  // Another browser with the same id cannot take the request back, and another screen cannot take the offer over.
  const other = await auth(call.post(url + '/leave')).send({ by: 'visitor-1' }).expect(200);
  expect(other.body.game.asking).toHaveLength(1);
  const beat = { by: 'visitor-1', secret: visitor.player.secret };
  validateSuccess('post', gamesPrefix + '/chess/live/{id}/presence', beat, await auth(call.post(url + '/presence')).send(beat).expect(200));
  const second = { ...offer, key: 'another-key-0123456789' };
  const elsewhere = await auth(call.post(gamesPrefix + '/chess/live')).send(second).expect(409);
  validate('post', gamesPrefix + '/chess/live', second, elsewhere);
  expect(elsewhere.body.error).toBe('open_elsewhere');
  const yes = { key, visitor: 'visitor-1', yes: true };
  await call.post(url + '/answer').send(yes).expect(401);
  const forged = { ...yes, key: 'another-key-0123456789' };
  validate('post', documented, forged, await auth(call.post(url + '/answer')).send(forged).expect(409));
  await auth(call.post(url + '/answer')).send({ key, visitor: 'visitor-1' }).expect(400);
  await auth(call.post(gamesPrefix + '/chess/live/live-unknown/answer')).send(yes).expect(404);
  expect(liveChess.get(offered.body.game.id)).toMatchObject({ state: 'open', guest: null });
  const answered = await auth(call.post(url + '/answer')).send(yes).expect(200);
  validateSuccess('post', documented, yes, answered);
  expect(answered.body.game).toMatchObject({ state: 'playing', guest: { id: 'visitor-1', visitor: true }, asking: [] });
  const restore = { ...offer, restore: { id: 'live-restored', guest: visitor.player, hostColor: 'w', moves: [] } };
  const refused = await auth(call.post(gamesPrefix + '/chess/live')).send(restore).expect(409);
  validate('post', gamesPrefix + '/chess/live', restore, refused);
  expect(refused.body.error).toBe('approval_required');
}, 90000);

it('documents replayed dialogue and guest history/progress through native Chess', async () => {
  const { call, auth, compiled, validateSuccess, dialogueMode, archives, nativeSlots, nativeConfig, origin, station } = await pianoChessFixture({ owner: chessOwner });
  const root = gamesPrefix + '/chess';
  const game = playMove(playMove(createGame(), 'e4').game, 'e5').game;
  const quip = { gameId: 'match-1', ply: 2, level: 1, playerColor: 'w', game, dialogue: [] };
  const generated = await auth(call.post(root + '/quip?user=player')).send(quip).expect(200);
  expect(generated.body).toMatchObject({ eventId: 'match-1:2:chess-turn', source: 'ai', fallbackReason: null });
  validateSuccess('post', root + '/quip', quip, generated);
  const quipOp = compiled.openApi.paths[root + '/quip'].post;
  const quipResponse = quipOp.responses['200'].content['application/json'];
  expect(quipOp.requestBody.content['application/json'].examples.sample.value).toEqual(quip);
  expect(quipResponse.examples.sample.value).toEqual(generated.body);
  expect(validateApiPayload(quipResponse.schema, { ...generated.body, fallbackReason: false }, compiled.openApi)).not.toEqual([]);
  dialogueMode.enabled = false;
  const disabled = await auth(call.post(root + '/quip?user=player')).send(quip).expect(200);
  validateSuccess('post', root + '/quip', quip, disabled);
  expect(disabled.body.source).toBe('disabled');
  expect(quipResponse.examples.disabled.value).toEqual(disabled.body);
  dialogueMode.enabled = true;
  dialogueMode.fails = true;
  const fallback = await auth(call.post(root + '/quip?user=player')).send(quip).expect(200);
  expect(quipResponse.examples.fallback.value).toEqual(fallback.body);
  expect(fallback.body).toMatchObject({ source: 'fallback', fallbackReason: 'generation_error' });
  const calls = dialogueMode.calls;
  await auth(call.post(root + '/quip')).send({ ...quip, ply: 3 }).expect(400);
  expect(dialogueMode.calls).toBe(calls);
  const guest = { game_id: 'match-1', user_id: null, moves: game.moves, completed: false, result: null };
  const archived = await auth(call.post(root + '/history')).send(guest).expect(201);
  validateSuccess('post', root + '/history', guest, archived);
  expect(archives[0]).toMatchObject({ user: 'guest', record: guest });
  const progress = await auth(call.post(root + '/progress')).send(guest).expect(202);
  validateSuccess('post', root + '/progress', guest, progress);
  expect(progress.body).toEqual({ saved: false, reason: 'guest' });
  expect(nativeSlots.size).toBe(0);
  const unfinished = { ...guest, user_id: 'player', ended_by: 'in_progress' };
  const stored = await auth(call.post(root + '/progress')).send(unfinished).expect(201);
  validateSuccess('post', root + '/progress', unfinished, stored);
  expect(nativeSlots.size).toBe(1);
  const resumed = await auth(call.get(root + '/users/player/resumable')).expect(200);
  validateSuccess('get', root + '/users/{userId}/resumable', undefined, resumed);
  expect(resumed.body.game.record).toEqual(unfinished);
  const schema = compiled.openApi.paths[root + '/progress'].post.requestBody.content['application/json'].schema;
  expect(validateApiPayload(schema, { ...guest, moves: [] }, compiled.openApi)).not.toEqual([]);
  await auth(call.put(root + '/config')).send({ default_rung: 'easy' }).expect(400);
  expect(nativeConfig.size).toBe(0);
  expect(compiled.openApi.paths[root + '/config'].put.parameters.find(p => p.name === 'user').required).toBe(true);
  // A paired piano screen reads its games' settings. It cannot change them.
  await call.put(root + '/config').set({ Host: 'station.example', Origin: origin,
    'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=station-fixture' }).send({ default_rung: 'easy' }).expect(403);
  await call.get(root + '/config').set({ Host: 'station.example', Origin: origin,
    'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=station-fixture' }).expect(200);
}, 90000);

it('lets a piano screen start a live game only from its own origin with activity.record', async () => {
  const { call, origin, liveChess } = await pianoChessFixture();
  const headers = { Host: 'station.example', 'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=station-fixture' };
  const start = origin => call.post(gamesPrefix + '/chess/live').set({ ...headers, Origin: origin })
    .send({ host: { id: 'player', name: 'Player' }, deviceId: 'piano' });
  await start('https://other.example').expect(403);
  expect(liveChess.list()).toEqual([]);
  await start(origin).expect(200);
  expect(liveChess.list()).toHaveLength(1);
}, 90000);
