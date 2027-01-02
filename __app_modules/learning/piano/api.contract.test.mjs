import { expect, it } from 'vitest';
import { observeAccountRefusals, ungranted } from '../../../tests/_lib/api-contract/observeAccountRefusals.mjs';
import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { pianoChessFixture, pianoPrefix, gamesPrefix, pianoOwner, chessOwner } from '../../../tests/_lib/api-contract/pianoChessFixture.mjs';

it('reconciles Piano and native game mounts and preserves personal and administrative effects', async () => {
  const { call, auth, member, session, preferences, repairCalls, config, compiled, validateSuccess, coachFixture, station, seats, origin, db,
    records, scoreId, learnFiles, attempts, app, runtime, operations } = await pianoChessFixture({ owner: pianoOwner });
  // roomAccess blocks /piano before dispatch. Only these two mounts reach
  // the operation-specific check without a room grant.
  const accountRoutes = operations.filter(row => row.action.startsWith('admin.sheet-music.') || row.action.startsWith('piano-games.'));
  expect(accountRoutes).toHaveLength(26);
  await observeAccountRefusals({ app, runtime, operations: accountRoutes,
    prepare(call, { action }) {
      if (action.startsWith('admin.sheet-music.')) call.query({ id: scoreId });
      else call.query({ user: ungranted.storageKey });
    },
  });
  const path = pianoPrefix + '/users/player/preferences';
  const template = pianoPrefix + '/users/{userId}/preferences';
  const body = { voice: 'grand-piano' };
  const response = await auth(call.put(path)).send(body).expect(200);
  validateSuccess('put', template, body, response);
  expect(preferences.get('player')).toEqual(body);
  await call.put(path).send({ voice: 'organ' }).expect(401);
  observeOutcome('piano.piano.users.userId.preferences.put', 'denied',
    await auth(call.put(pianoPrefix + '/users/other/preferences')).send(body).expect(403));
  session.current = false;
  await auth(call.put(path)).send({ voice: 'organ' }).expect(401);
  session.current = true;
  expect([...preferences]).toEqual([['player', body]]);
  const attemptPath = pianoPrefix + '/users/player/attempts';
  const attemptTemplate = pianoPrefix + '/users/{userId}/attempts';
  const aborted = { attempt_id: 'abort-1', activity_id: 'sheet:score:measure-1:rh', purpose: 'practice', status: 'aborted' };
  const recorded = await auth(call.post(attemptPath)).send(aborted).expect(201);
  validateSuccess('post', attemptTemplate, aborted, recorded);
  expect(attempts).toHaveLength(1);
  const beforeAttempts = structuredClone(attempts);
  observeOutcome('piano.piano.users.userId.attempts.post', 'denied',
    await auth(call.post(pianoPrefix + '/users/other/attempts')).send(aborted).expect(403));
  await auth(call.post(attemptPath)).send({ ...aborted, score: 1 }).expect(400);
  expect(attempts).toEqual(beforeAttempts);
  const repair = pianoPrefix + '/speaker/repair';
  observeOutcome('piano.piano.speaker.repair.post', 'denied',
    await auth(call.post(repair)).send({ deviceId: 'piano' }).expect(403));
  expect(repairCalls).toEqual([]);
  member.roles = ['admin'];
  const accepted = await auth(call.post(repair)).send({ deviceId: 'piano' }).expect(202);
  validateSuccess('post', repair, { deviceId: 'piano' }, accepted);
  expect(repairCalls).toEqual(['piano']);
  await auth(call.post(repair)).send({ deviceId: '../piano' }).expect(400);
  expect(repairCalls).toEqual(['piano']);
  const game = gamesPrefix + '/connect-four/config?user=player';
  const patch = { ladder: { roster_pack: 'connect-four' } };
  const saved = await auth(call.put(game)).send(patch).expect(200);
  validateSuccess('put', gamesPrefix + '/{gameId}/config', patch, saved);
  await auth(call.put(game)).send({ ...patch, householdId: 'foreign' }).expect(403);
  expect(config.get('player')).toEqual(patch);
  const learnPath = '/api/v1/admin/sheet-music/learn';
  const draft = { action: 'draft', expectedDraftRevision: null, measureCount: 4, segments: [{ id: 's1', start: 0, end: 3 }] };
  member.roles = ['member'];
  await auth(call.put(learnPath)).query({ id: scoreId }).send(draft).expect(403);
  expect(learnFiles.size).toBe(0);
  member.roles = ['admin'];
  const drafted = await auth(call.put(learnPath)).query({ id: scoreId }).send(draft).expect(200);
  validateSuccess('put', learnPath, draft, drafted);
  const beforeApproval = structuredClone([...learnFiles]);
  await auth(call.put(learnPath)).query({ id: scoreId }).send(draft).expect(409);
  expect([...learnFiles]).toEqual(beforeApproval);
  const approve = { action: 'approve', measureCount: 4, expectedDraftRevision: drafted.body.draftRevision };
  const approved = await auth(call.put(learnPath)).query({ id: scoreId }).send(approve).expect(200);
  validateSuccess('put', learnPath, approve, approved);
  expect(learnFiles.get(scoreId).segments).toEqual(draft.segments);
  const revert = await auth(call.put(learnPath)).query({ id: scoreId }).send({ action: 'revert' }).expect(200);
  validateSuccess('put', learnPath, { action: 'revert' }, revert);
  expect(learnFiles.get(scoreId).segments).toBeUndefined();
  const loopPath = pianoPrefix + '/producer/loops';
  const loop = { author: 'player', kind: 'melody', notes: [{ ticks: 0, durationTicks: 480, midi: 60, velocity: 90 }],
    ppq: 480, lengthBars: 1 };
  const created = await auth(call.post(loopPath)).send(loop).expect(201);
  validateSuccess('post', loopPath, loop, created);
  const savedLoop = structuredClone([...records]);
  observeOutcome('piano.piano.producer.loops.post', 'denied',
    await auth(call.post(loopPath)).send({ ...loop, author: 'other' }).expect(403));
  await auth(call.post(loopPath)).send({ ...loop, notes: [] }).expect(400);
  expect([...records]).toEqual(savedLoop);
  const seatId = seats.issue({ hostId: 'home', stationId: 'den', activityId: 'piano', eventId: 'event', expiresAt: 100 });
  const record = () => call.post(pianoPrefix + '/activity').set({ Host: 'station.example', Origin: origin,
    'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=station-fixture' }).send({ seatId, eventId: 'event' });
  const activityGrant = station.grants.pop();
  observeOutcome('piano.piano.activity.post', 'denied', await record().expect(403));
  expect(db.prepare('SELECT * FROM activity_group').all()).toHaveLength(0);
  station.grants.push(activityGrant);
  observeOutcome('piano.piano.activity.post', 'invalid-context', await record().unset('Origin').expect(403));
  expect(db.prepare('SELECT * FROM activity_group').all()).toHaveLength(0);
  const receipt = await record().expect(200);
  validateSuccess('post', pianoPrefix + '/activity', { seatId, eventId: 'event' }, receipt);
  await record().expect(200, receipt.body);
  expect(db.prepare('SELECT * FROM activity_group').all()).toHaveLength(1);
  // A failed coaching write leaves its durable pending receipt. GET and HEAD
  // must still pass the existing subject guard before recovery can write.
  member.personId = member.storageKey = 'learner4';
  const coachPath = pianoPrefix + '/users/learner4/practice/files-test-musicxml/coach';
  const event = coachFixture.outcome('attempt-one');
  coachFixture.failNextSave();
  await auth(call.post(coachPath)).send(event).expect(500);
  expect(coachFixture.pending.size).toBe(1);
  await call.head(coachPath).expect(401);
  expect(coachFixture.pending.size).toBe(1);
  const recovered = await auth(call.get(coachPath)).expect(200);
  validateSuccess('get', pianoPrefix + '/users/{userId}/practice/{scoreKey}/coach', undefined, recovered);
  expect(recovered.body.revision).toBeGreaterThan(0);
  expect(coachFixture.pending.size).toBe(0);
  expect(coachFixture.records.size).toBe(1);
  for (const id of ['piano-games.read', 'piano-games.participant.read', 'piano-games.write']) {
    const permission = compiled.permissions.find(p => p.id === id);
    expect(permission.owner).toBe(pianoOwner);
    expect(permission.sharedWith).toEqual(id === 'piano-games.participant.read' ? [chessOwner] : [chessOwner, '__app_modules/games/together']);
  }
  expect(compiled.permissions.find(p => p.id === 'piano.personal.read').effects).toContain('write');
}, 90000);

it('documents the mounted game and required-query variants', async () => {
  const { call, auth, member, compiled, validateSuccess, dialogueMode, gameRecords, archives, slots, config, origin, station, learnFiles, scoreId, repairCalls } = await pianoChessFixture({ owner: pianoOwner });
  const path = gamesPrefix + '/{gameId}';
  const document = compiled.openApi;
  const dialogue = { sessionId: 'match-1', ply: 2, level: 1, playerSide: 1, transcript: { moves: [3, 2] }, dialogue: [] };
  const dialoguePath = gamesPrefix + '/connect-four/dialogue?user=player';
  const generated = await auth(call.post(dialoguePath)).send(dialogue).expect(200);
  expect(generated.body).toMatchObject({ eventId: 'match-1:2:connect-four-turn', source: 'ai', fallbackReason: null });
  validateSuccess('post', path + '/dialogue', dialogue, generated);
  const dialogueOp = document.paths[path + '/dialogue'].post;
  const dialogueResponse = dialogueOp.responses['200'].content['application/json'];
  expect(dialogueOp.requestBody.content['application/json'].examples.sample.value).toEqual({ ...dialogue, sessionId: '[redacted]' });
  expect(dialogueResponse.examples.sample.value).toEqual(generated.body);
  expect(validateApiPayload(dialogueResponse.schema, { ...generated.body, fallbackReason: 3 }, document)).not.toEqual([]);
  dialogueMode.enabled = false;
  const disabled = await auth(call.post(dialoguePath)).send(dialogue).expect(200);
  expect(disabled.body).toMatchObject({ source: 'disabled', fallbackReason: 'disabled' });
  validateSuccess('post', path + '/dialogue', dialogue, disabled);
  expect(dialogueResponse.examples.disabled.value).toEqual(disabled.body);
  dialogueMode.enabled = true;
  dialogueMode.fails = true;
  const fallback = await auth(call.post(dialoguePath)).send(dialogue).expect(200);
  expect(dialogueResponse.examples.fallback.value).toEqual(fallback.body);
  expect(fallback.body).toMatchObject({ source: 'fallback', fallbackReason: 'generation_error' });
  const calls = dialogueMode.calls;
  await auth(call.post(dialoguePath)).send({ ...dialogue, ply: 3 }).expect(400);
  expect(dialogueMode.calls).toBe(calls);
  const run = { game_id: 'run-1', moves: ['left', 'up'], result: 'win', level: 1, ranked: false, completed: true, played_on: '2026-01-01', score: 12, best_tile: 8 };
  const tiles = gamesPrefix + '/tiles-2048';
  const saved = await auth(call.post(tiles + '/games?user=player')).send(run).expect(201);
  validateSuccess('post', path + '/games', run, saved);
  expect(gameRecords[0].record).toEqual(run);
  const guest = { ...run, user_id: null, completed: false };
  const history = await auth(call.post(tiles + '/history')).send(guest).expect(201);
  validateSuccess('post', path + '/history', guest, history);
  expect(archives[0]).toMatchObject({ game: 'tiles-2048', user: 'guest', record: guest });
  const progress = await auth(call.post(tiles + '/progress')).send(guest).expect(202);
  validateSuccess('post', path + '/progress', guest, progress);
  expect(progress.body).toEqual({ saved: false, reason: 'guest' });
  const before = new Map(slots);
  await call.post(tiles + '/progress').send({ ...guest, user_id: 'player' }).expect(401);
  expect(slots).toEqual(before);
  const unfinished = { ...guest, game_id: 'run-2', user_id: 'player', ended_by: 'in_progress' };
  const acceptedProgress = await auth(call.post(tiles + '/progress')).send(unfinished).expect(201);
  validateSuccess('post', path + '/progress', unfinished, acceptedProgress);
  const resumed = await auth(call.get(tiles + '/users/player/resumable')).expect(200);
  validateSuccess('get', path + '/users/{userId}/resumable', undefined, resumed);
  expect(resumed.body.game.record).toEqual(unfinished);
  const requestSchema = document.paths[path + '/games'].post.requestBody.content['application/json'].schema;
  expect(validateApiPayload(requestSchema, { ...run, moves: true }, document)).not.toEqual([]);
  for (const [url, method, parameter] of [
    [path + '/config', 'put', 'user'], [path + '/games', 'post', 'user'], [gamesPrefix + '/day/current', 'get', 'user'],
    [pianoPrefix + '/speaker/repair', 'get', 'deviceId'], [pianoPrefix + '/speaker/repair', 'head', 'deviceId'],
    ...[['/learn', 'get'], ['/learn', 'head'], ['/learn', 'put'], ['/learn/draft-impact', 'get'], ['/learn/draft-impact', 'head'],
      ['/learn/fingerings', 'put'], ['/impact', 'post'], ['/poster', 'post'], ['/propose', 'post']].map(([suffix, verb]) => ['/api/v1/admin/sheet-music' + suffix, verb, 'id']),
  ]) {
    const required = document.paths[url][method].parameters.find(p => p.name === parameter);
    expect(required.required).toBe(true);
    expect(validateApiPayload(required.schema, '', document)).not.toEqual([]);
    expect(validateApiPayload(required.schema, required.example, document)).toEqual([]);
  }
  await auth(call.put(gamesPrefix + '/connect-four/config')).send({ ladder: {} }).expect(400);
  expect(config.size).toBe(0);
  member.roles = ['admin'];
  await auth(call.get(pianoPrefix + '/speaker/repair')).expect(400);
  expect(repairCalls).toEqual([]);
  await auth(call.get('/api/v1/admin/sheet-music/learn')).expect(400);
  await auth(call.put('/api/v1/admin/sheet-music/learn')).send({ action: 'revert' }).expect(400);
  await auth(call.get('/api/v1/admin/sheet-music/learn').query({ id: scoreId })).expect(200);
  expect(learnFiles.size).toBe(0);
  // A paired piano screen reads its games' settings.
  await call.get(gamesPrefix + '/connect-four/config').set({ Host: 'station.example', Origin: origin,
    'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=station-fixture' }).expect(200);
  for (const [url, entry] of Object.entries(document.paths)) {
    if (url.startsWith(gamesPrefix + '/')) {
      for (const operation of Object.values(entry)) expect(operation.security).toEqual([{ session: [] }, { sessionCookie: [] }]);
    }
  }
}, 90000);

it('lets a member play and name room recordings, and only an administrator delete one', async () => {
  const { call, auth, member, validateSuccess, removedRecordings } = await pianoChessFixture({ owner: pianoOwner });
  const rooms = pianoPrefix + '/room-recordings';
  const one = rooms + '/20260102-190000-ab12';
  await call.get(rooms).expect(401);
  member.roles = ['member'];
  observeOutcome('piano.piano.room.recordings.id.delete', 'denied', await auth(call.delete(one)).expect(403));
  expect(removedRecordings).toEqual([]);
  member.roles = ['admin'];
  const listed = await auth(call.get(rooms)).expect(200);
  validateSuccess('get', rooms, undefined, listed);
  const named = await auth(call.patch(one)).send({ title: 'Winter recital' }).expect(200);
  validateSuccess('patch', rooms + '/{id}', { title: 'Winter recital' }, named);
  const finish = { startedAt: 1, endedAt: 2, pieces: 1, durationMs: 1, reason: 'stopped' };
  validateSuccess('post', rooms + '/{id}/finish', finish, await auth(call.post(one + '/finish')).send(finish).expect(200));
  validateSuccess('delete', rooms + '/{id}', undefined, await auth(call.delete(one)).expect(200));
  expect(removedRecordings).toEqual(['20260102-190000-ab12']);
}, 90000);
