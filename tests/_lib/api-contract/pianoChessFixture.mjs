import express from 'express';
import request from 'supertest';
import { expect, onTestFinished, TestRunner } from 'vitest';
import { ungranted } from './observeAccountRefusals.mjs';
import { observeOutcome } from './observeOutcome.mjs';
import { DatabaseSync } from 'node:sqlite';
import { roomAccess, pianoStationResolver } from '#api/middleware/screenIdentityResolver.mjs';
import { ActivitySeats, HouseholdDelegation, PeopleDirectory } from '../../../__capabilities/household-identity/server/public.mjs';
import { ActivityReceipts } from '../../../__capabilities/household-identity/server/adapters/index.mjs';
import { ScreensQueryService } from '../../../__capabilities/screen-host/server/application/ScreensQueryService.mjs';
import { PianoGamesContainer } from '../../../__app_modules/learning/piano/server/application/game-platform/PianoGamesContainer.mjs';
import { OpponentDialogueService } from '../../../__app_modules/learning/piano/server/application/game-platform/OpponentDialogueService.mjs';
import { createChessResumeService } from '../../../__app_modules/games/chess/server/application/ChessResumeService.mjs';
import { chessCommentary } from '../../../__capabilities/gaming/portable/rulesets/chess/dialogueAdapter.mjs';
import { connectFourCommentary } from '../../../__capabilities/gaming/portable/rulesets/connect-four/commentary.mjs';
import { SheetMusicAdminService } from '../../../__app_modules/learning/piano/server/application/SheetMusicAdminService.mjs';
import { PianoLearnCoachService } from '../../../__app_modules/learning/piano/server/application/PianoLearnCoachService.mjs';
import { pianoCoachFixture } from '../pianoCoachFixture.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { validateApiDocument, validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { inventory } from '../../../scripts/access/api-inventory.mjs';
import { createAdminSheetMusicRouter } from '../../../__app_modules/learning/piano/server/api/admin/sheetMusic.mjs';
import { RoomRecordings } from '../../../__app_modules/learning/piano/server/application/RoomRecordings.mjs';
import { createPianoRouter } from '../../../__app_modules/learning/piano/server/api/piano.mjs';
import { createPianoGamesRouter } from '../../../__app_modules/learning/piano/server/api/pianoGames.mjs';
import * as producerRecords from '../../../__app_modules/learning/piano/server/application/producerRecords.mjs';
import { createChessRouter } from '../../../__app_modules/games/chess/server/api/chess.mjs';
import { createLiveChessRouter } from '../../../__app_modules/games/chess/server/api/liveChess.mjs';
import { createChessConfigService } from '../../../__app_modules/games/chess/server/application/ChessConfigService.mjs';
import { createTogetherRouter } from '../../../__app_modules/games/together/server/api/together.mjs';
import { lobbyFor } from '../../../__app_modules/games/together/server/application/lobbyModel.mjs';
import { InvitationService } from '../../../__app_modules/games/together/server/application/InvitationService.mjs';
import { ChessScreens } from '../../../__app_modules/games/chess/server/application/ChessScreens.mjs';
import { createLiveChessService } from '../../../__app_modules/games/chess/server/application/LiveChessService.mjs';
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';

export const pianoOwner = '__app_modules/learning/piano';
export const chessOwner = '__app_modules/games/chess';
export const togetherOwner = '__app_modules/games/together';
export const pianoPrefix = '/api/v1/piano';
export const gamesPrefix = '/api/v1/piano-games';
export const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export async function pianoChessFixture({ pairedPractice, owner } = {}) {
  const catalog = new ActionCatalog([]);
  const member = { householdId: 'home', personId: 'player', storageKey: 'player', accountId: 'account',
    ageClass: 'adult', roles: ['member'], active: true };
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members: [member, ungranted] }) } });
  const actions = ['piano.personal.read', 'piano.personal.write', 'piano.author.write', 'piano.pool.read', 'piano.pool.write',
    'piano.room-recording.read', 'piano.room-recording.write',
    'admin.sheet-music.read', 'admin.sheet-music.write', 'piano.control', 'piano.repair.write', 'piano.assessment.write', 'piano.read', 'piano-games.read', 'piano-games.write', 'piano-games.participant.read'];
  const grants = actions.map(action => ({
    id: action, action, effect: 'allow',
    scope: /personal|author|assessment|participant/.test(action) ? 'self' : 'household',
    grantee: { kind: 'account', id: 'account' },
  }));
  const session = { current: true };
  const runtime = { catalog, directory, routes: { enabledFor: () => true, isCurrent: () => session.current },
    sessionStore: { resolve: () => session.current }, accessService: new AccessService({
      catalog, memberships: directory, clock: () => 1, audit: () => true,
      policies: { read: () => ({ householdId: 'home', revision: 1, grants }) },
    }) };
  const logger = { info() {}, warn() {}, error() {} };
  const preferences = new Map();
  const removedRecordings = [];
  const roomRecordings = new RoomRecordings({ logger: { info() {}, error() {} }, store: {
    isMade: async () => true, made: async () => [{ id: '20260102-190000-ab12', title: 'Recital', startedAt: 1, durationMs: 2, reason: 'stopped' }],
    incoming: async () => [], rename: () => {}, remove: async (id) => { removedRecordings.push(id); },
  } });
  const attempts = [];
  const pianoAttemptStore = {
    save: (user, record) => {
      const value = { ...structuredClone(record), user_id: user };
      attempts.push(value);
      return value;
    },
    list: user => attempts.filter(attempt => attempt.user_id === user),
  };
  const records = new Map();
  const studioDatastore = {
    isKnownUser: user => ['player', 'other'].includes(user),
    getPreferences: user => structuredClone(preferences.get(user) || {}),
    savePreferences: (user, value) => preferences.set(user, structuredClone(value)),
    listProducer: family => [...records.values()].filter(r => r.family === family).map(({ data }) => ({ id: data.id, data })),
    getProducer: (family, id) => structuredClone(records.get(family + '/' + id)?.data ?? null),
    saveProducer: (family, id, data) => records.set(family + '/' + id, { family, data: structuredClone(data) }),
    deleteProducer: (family, id) => records.delete(family + '/' + id),
  };
  const config = new Map();
  const nativeConfig = new Map();
  const configService = createChessConfigService({ readHouseholdConfig: () => ({ default_rung: 'easy' }),
    readUserConfig: user => nativeConfig.get(user),
    readUserConfigForUpdate: user => ({ found: nativeConfig.has(user), value: structuredClone(nativeConfig.get(user) ?? null) }),
    writeUserConfig: (user, value) => nativeConfig.set(user, structuredClone(value)) });
  const liveChess = createLiveChessService({ idFactory: () => 'match-1', clock: () => 1000, logger,
    isHousehold: id => ['player', 'other'].includes(id) });
  // One screen, in use while `inUse` says so. It shows whatever it is sent.
  const tv = { inUse: false, shows: null };
  const chessScreens = new ChessScreens({ games: liveChess, scheduler: new NodeApplicationScheduler(), clock: () => 1000, logger,
    screens: { list: () => [{ id: 'tv', name: 'Television' }], isOff: () => false, showing: () => tv.shows,
      load: async (_id, gameId) => { tv.shows = gameId; return true; }, goHome() {} },
    busy: { playing: () => tv.inUse } });
  // Two screens that can be invited, one of them off, and a game start that records what it was given.
  const togetherStarts = [];
  const togetherScreens = { list: () => [{ id: 'piano', name: 'Piano' }, { id: 'office-tv', name: 'Office' }, { id: 'den', name: 'Den' }],
    nameOf: id => ({ piano: 'Piano', 'office-tv': 'Office', den: 'Den' })[id] ?? null,
    reach: async id => id === 'den' ? { ok: false, why: 'off' } : { ok: true } };
  let togetherIds = 0;
  const together = new InvitationService({ screens: togetherScreens, logger, idFactory: () => 'inv-' + (++togetherIds),
    announcer: { changed() {}, screenChanged() {} },
    games: { start: async start => { togetherStarts.push(start); return { gameId: 'live-together' }; } } });
  const gameRecords = [];
  const archives = [];
  const slots = new Map();
  const nativeSlots = new Map();
  const dialogueMode = { enabled: true, fails: false, calls: 0 };
  const dialogue = new OpponentDialogueService({
    dialogueGenerator: { available: true, generate: async () => {
      dialogueMode.calls += 1;
      if (dialogueMode.fails) throw new Error('fixture generator failure');
      return 'A clever turn!';
    } },
    adapters: { chess: chessCommentary, 'connect-four': connectFourCommentary },
    resolveOpponent: async game => ({ level: 1, position: 1, total: 1, rosterPack: game, opponent: { name: 'Pip' } }),
    readConfig: async () => ({ personality: { enabled: dialogueMode.enabled } }), logger,
  });
  const now = () => new Date('2026-01-01T12:00:00Z');
  const generic = new PianoGamesContainer({
    games: { 'connect-four': { opponents: [{ name: 'Pip' }] }, 'tiles-2048': { solo: true, resumable: true } },
    dialogue, logger, now,
    repository: {
      readConfig: (_game, user) => config.get(user) ?? { ladder: { roster_pack: 'connect-four' } },
      writeConfig: (_game, user, patch) => { config.set(user, structuredClone(patch)); return true; },
      saveRecord: (game, user, record) => { gameRecords.push({ game, user, record: structuredClone(record) }); return true; },
      saveArchive: (game, user, record) => { archives.push({ game, user, record: structuredClone(record) }); return true; },
      readResumeSlot: (game, user) => structuredClone(slots.get(game + '/' + user) ?? null),
      writeResumeSlot: (game, user, value) => slots.set(game + '/' + user, structuredClone(value)),
    },
  });
  const resumeService = createChessResumeService({
    readSlot: user => structuredClone(nativeSlots.get(user) ?? null),
    writeSlot: (user, value) => nativeSlots.set(user, structuredClone(value)), logger, now,
  });
  const repairCalls = [];
  const coachFixture = pianoCoachFixture();
  const coach = new PianoLearnCoachService(coachFixture);
  const db = new DatabaseSync(':memory:');
  onTestFinished(() => db.close());
  const seats = new ActivitySeats({
    people: new PeopleDirectory({ delegation: new HouseholdDelegation({
      store: { read: () => ({ revision: 1, homes: [{ householdId: 'home', personIds: [] }], shares: [] }) },
    }) }),
    receipts: new ActivityReceipts(db), screens: new ScreensQueryService({ screensRepository: {} }),
    gate: { check: () => ({ effect: 'allow' }) }, clock: () => 1,
  });
  seats.issueRoomSeat = () => null;
  const station = { kind: 'device', id: 'den', householdId: 'home', credentialId: 'station', version: 1,
    grants: ['room.view', 'activity.record'].map(action => ({ action, scope: 'resource', resource: { type: 'app', id: 'piano' } })) };
  const origin = 'https://station.example';
  const learnFiles = new Map();
  const scoreId = 'files:docs/sheet-music/classical/score.musicxml';
  const xml = '<score-partwise><work><work-title>Score</work-title></work><part-list/></score-partwise>';
  const sheetMusic = new SheetMusicAdminService({
    datastore: { getSheetMusicLearn: id => structuredClone(learnFiles.get(id) ?? null),
      saveSheetMusicLearn: (id, value) => learnFiles.set(id, structuredClone(value)),
      sheetMusicCover: () => null, getPractice: () => ({}) },
    scoreReader: { read: () => ({ xml, contentSha256: 'a'.repeat(64) }) },
    listScores: () => [{ id: scoreId, folder: 'classical', file: 'score.musicxml' }],
    listLearners: () => [], clock: () => new Date('2026-01-01T12:00:00Z'), logger,
  });
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const app = express().set('trust proxy', 'loopback');
      app.use(express.json(), (req, _res, next) => {
        req.householdId = 'home';
        if (req.get('Authorization') === 'Bearer account-fixture') {
          req.user = { sub: member.personId, hid: 'home', roles: member.roles };
          req.authIdentity = { householdId: 'home', membership: member, actor: { kind: 'account', id: 'account' },
            session: { id: 'session' }, evidence: [{ kind: 'session', ref: 'session', expiresAt: 100 }] };
        }
        next();
      });
      app.use('/api/v1', roomAccess({ sharedScreen: sharedScreenPolicy, registry: { verifyStation: token => token === 'station-fixture' ? station : null },
        scopedAuth: runtime, installationHousehold: 'home', activitySeats: seats }));
      const chess = createChessRouter({ configService, resumeService, logger,
        archiveStore: { save: (record, user) => { archives.push({ game: 'chess', user, record: structuredClone(record) }); return true; } },
        commentaryService: { react: ({ userId, gameId, ply, level, playerColor, game, dialogue: prior }) =>
          dialogue.react('chess', { userId, sessionId: gameId, ply, level, playerSide: playerColor, transcript: game, dialogue: prior }) },
      });
      chess.use('/live', createLiveChessRouter({ liveChess, screens: chessScreens, logger }));
      app.use('/api/v1/admin/sheet-music', createAdminSheetMusicRouter({ logger, service: sheetMusic }));
      app.use(pianoPrefix, createPianoRouter({ pairedPractice, pianoStation: pianoStationResolver(), roomRecordings, pianoContainer: { studioDatastore, composerSongStore: {} },
        producerRecords, idFactory: () => 'loop-1', logger, pianoLearnCoachService: coach, pianoAttemptStore,
        pianoSpeakerRepair: { start: device => { repairCalls.push(device); return { ok: true, episode: { phase: 'recovering' } }; },
          state: () => ({ ok: true, phase: 'recovering' }) } }));
      const togetherRouter = createTogetherRouter({ service: together, screens: togetherScreens, logger, lobbyFor,
        open: () => ['piano', 'office-tv'].map(id => together.forScreen(id).shown).filter(Boolean) });
      app.use(gamesPrefix, createPianoGamesRouter({ pianoGames: generic, nativeRouters: { chess, together: togetherRouter }, logger }));
      return app;
    } });
  const observations = inventory({ mounted: capture.mounted, registrations: catalog.inventory() });
  expect(observations.issues).toEqual([]);
  const rows = observations.rows.filter(row => [pianoOwner, chessOwner, togetherOwner].includes(row.sourceOwner));
  expect(rows.filter(row => row.sourceOwner === pianoOwner)).toHaveLength(162);
  expect(rows.filter(row => row.sourceOwner === chessOwner)).toHaveLength(28);
  expect(rows.filter(row => row.sourceOwner === togetherOwner)).toHaveLength(8);
  expect(rows.every(row => row.mountedBinding && row.observed)).toBe(true);
  const compiled = compileContracts({ catalog, manifests: loadContractManifests([pianoOwner, chessOwner, togetherOwner]), rows: observations.rows });
  expect(compiled.issues).toEqual([]);
  const selector = ({ surfaceId, channel, operation, variant }) => JSON.stringify([surfaceId, channel, operation, variant]);
  expect(compiled.operations.map(selector).sort()).toEqual(rows.map(selector).sort());
  expect(validateApiDocument(compiled.openApi)).toEqual([]);
  expect(compiled.permissions.filter(p => p.defaultRoles.length).map(p => p.id).sort())
    .toEqual(['piano.pool.read', 'piano.read', 'piano.shared.read']);
  // The assembly is shared. Each suite attests only its own mounted selectors.
  const operations = compiled.operations.filter(row => row.owner === owner);
  if (owner) {
    expect([pianoOwner, chessOwner, togetherOwner]).toContain(owner);
    expect(operations.map(selector).sort()).toEqual(rows.filter(row => row.sourceOwner === owner).map(selector).sort());
    TestRunner.getCurrentTest().meta.verifiedSelectors = operations.map(row => row.operationId + (row.variant ? '~' + row.variant : ''));
  }
  const validate = (method, path, body, response) => {
    const document = compiled.openApi;
    const op = document.paths[path][method];
    if (body !== undefined) {
      const schema = op.requestBody.content['application/json'].schema;
      expect(validateApiPayload(schema, body, document)).toEqual([]);
      expect(validateApiPayload(schema, null, document)).not.toEqual([]);
    }
    const schema = op.responses[response.status].content['application/json'].schema;
    expect(validateApiPayload(schema, response.body, document)).toEqual([]);
    expect(validateApiPayload(schema, false, document)).not.toEqual([]);
    return op.operationId;
  };
  const validateSuccess = (method, path, body, response) => {
    const id = validate(method, path, body, response);
    expect(operations.some(row => row.operationId === id), id).toBe(true);
    expect([200, 201, 202]).toContain(response.status);
    observeOutcome(id, 'positive', response);
  };
  return { call: request(capture.result), auth: req => req.set({ Authorization: 'Bearer account-fixture', Host: 'browser.example', Origin: 'https://browser.example', 'X-Forwarded-Proto': 'https' }),
    app: capture.result, runtime, operations, member, session, config, nativeConfig, preferences, records, attempts, liveChess, tv, repairCalls, together, togetherStarts,
    compiled, validate, validateSuccess, coachFixture, station, seats, origin, db, scoreId, learnFiles, dialogueMode, archives, gameRecords, slots, nativeSlots, removedRecordings };
}
