// A gathering with chess in it, as the station composes them, and a lesson that no app has yet.
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { expect, it, onTestFinished } from 'vitest';
import { gatheringAsHome } from '../../_lib/gatheringAsHome.mjs';
import { createLiveChessRuntime } from '../../../__app_modules/games/chess/server/composition/runtime.mjs';
import { createGatheringsModule } from '../../../__capabilities/gathering/server/composition.mjs';
import { gatheringActivity } from '../../../__capabilities/gathering/server/public.mjs';

const silent = { info() {}, warn() {}, error() {} };
let ids = 0;
const lesson = () => gatheringActivity({ kind: 'lesson', parts: [{ id: 'student', capacity: 1, leads: false, watches: false }],
  open: ({ activityId }) => activityId, view: ({ part }) => ({ screen: part && { open: 'score', contentId: 'files:song' } }),
  act() {}, assign() {}, pause() {}, resume() {}, close() {}, release() {}, save: () => null, onChange() {} });

function station(directory) {
  const said = [], days = [];
  const live = createLiveChessRuntime({ eventBus: null, rootLogger: { child: () => silent }, boardGameDay: { record: day => days.push(day) },
    isHousehold: id => !id.startsWith('visitor-'), sealSecret: 'the station', idFactory: () => `c${ids += 1}` });
  const { service, start } = createGatheringsModule({ activities: [live.activity, lesson()], directory: () => directory, publish: message => said.push(message),
    scheduleEvery: () => () => {}, fromHome: () => true, now: Date.now, newId: () => `n${ids += 1}`, logger: silent });
  return { chess: live.service, service: gatheringAsHome(service), start, said, days };
}

/**
 * A player at the piano and a visitor as their opponent, with the exercise played and one move made. `pianoKey` is what the
 * gathering gave the piano's screen, with which the piano hands the game back after a restart.
 */
async function playing() {
  const directory = mkdtempSync(path.join(tmpdir(), 'chess-gathering-'));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  const on = station(directory);
  const { gathering: { id }, visit: piano } = await on.service.start({ attendee: { person: 'alex', name: 'Alex' }, screen: { id: 'piano' } });
  const { visit: page } = await on.service.join(id, { attendee: { name: 'Robin' }, screen: { id: 'page' } });
  const game = (await on.service.openActivity(id, { visit: page, kind: 'chess' })).activity.id;
  await on.service.takePart(id, { visit: piano, activityId: game, part: 'host' });
  await on.service.takePart(id, { visit: page, activityId: game, part: 'guest' });
  const act = (visit, action) => on.service.act(id, { visit, activityId: game, action });
  await act(piano, { type: 'paid' });
  await act(piano, { type: 'move', ply: 0, from: 'f2', to: 'f3' });
  const openLesson = async () => (await on.service.openActivity(id, { visit: page, kind: 'lesson' })).activity.id;
  return { ...on, directory, id, piano, page, game, act, openLesson, screen: (from = on) => from.service.viewFor(id, piano).screen,
    gameId: on.chess.list()[0].id, pianoKey: on.service.viewFor(id, piano).screen.key, file: () => yaml.load(readFileSync(path.join(directory, `${id}.yml`), 'utf8')) };
}

it('the piano opens the game the gathering names, once', async () => {
  const { screen, act, page, piano, gameId, service, id } = await playing();
  const first = screen();
  expect(first).toMatchObject({ open: 'chess-live', gameId, learnerId: 'alex', number: expect.any(Number) });
  await act(page, { type: 'move', ply: 1, from: 'e7', to: 'e5' });
  await service.seen(id, { visit: piano, input: true, ready: true });
  expect(screen()).toEqual(first);
  expect(service.viewFor(id, page).screen).toBeNull();
});

it('chess is paused before the piano leaves it', async () => {
  const { service, id, page, piano, game, chess, gameId, said, openLesson } = await playing();
  const seen = [];
  said.push = () => { seen.push([service.viewFor(id, piano).activity?.kind, chess.get(gameId).state]); };
  const lessonId = await openLesson();
  await service.takePart(id, { visit: piano, activityId: lessonId, part: 'student' });
  expect(seen).toContainEqual(['lesson', 'paused']);
  expect(seen).not.toContainEqual(['lesson', 'playing']);
  expect(service.viewFor(id, piano).screen).toMatchObject({ open: 'score', contentId: 'files:song' });
  await service.closeActivity(id, { visit: page, activityId: lessonId });
  expect(chess.get(gameId).state).toBe('playing');
  expect(service.viewFor(id, piano)).toMatchObject({ activity: { id: game, view: { state: 'playing', game: { moves: [{ san: 'f3' }] } } } });
});

it('a reload of the piano comes back with no second exercise', async () => {
  const { service, id, piano, gameId, screen, said } = await playing();
  const { number } = screen();
  const { gathering, visit } = await service.join(id, { attendee: { person: 'alex' }, screen: { id: 'piano' } });
  expect(gathering.screen).toEqual({ open: 'chess-live', gameId, learnerId: 'alex', paid: true, key: expect.stringMatching(/^[\w-]{16,64}$/), number });
  expect(() => service.viewFor(id, piano)).toThrow(expect.objectContaining({ code: 'no_such_visit' }));
  expect(service.viewFor(id, visit).screen.paid).toBe(true);
  expect(JSON.stringify(said)).not.toContain('paid');
});

it('coming back while school is not done waits, then opens the game', async () => {
  const { service, id, page, piano, openLesson, screen } = await playing();
  const lessonId = await openLesson();
  await service.closeActivity(id, { visit: page, activityId: lessonId });
  const back = screen();
  const ready = () => service.viewFor(id, page).attendees.find(({ person }) => person === 'alex').ready;
  await service.seen(id, { visit: piano, ready: false });
  expect(ready()).toBe(false);
  await service.seen(id, { visit: piano, ready: true });
  expect(ready()).toBe(true);
  expect(screen()).toEqual(back);
});

it('a restart restores people, parts and the waiting game', async () => {
  for (const pianoFirst of [false, true]) {
    const before = await playing();
    await before.openLesson();
    const seen = before.service.viewFor(before.id, before.page);
    const later = station(before.directory);
    const handBack = () => later.chess.offer({ host: { id: 'alex' }, key: before.pianoKey, restore: { id: before.gameId, hostColor: 'w',
      guest: before.chess.get(before.gameId).guest, moves: [{ from: 'f2', to: 'f3' }] } }, { fromRequest: true });
    if (pianoFirst) await handBack();
    await later.start();
    if (!pianoFirst) await handBack();
    const after = later.service.viewFor(before.id, before.page);
    expect({ ...after, number: 0 }).toEqual({ ...seen, number: 0 });
    expect(later.chess.get(before.gameId), String(pianoFirst)).toMatchObject({ state: 'paused', host: { id: 'alex' }, moves: [{ san: 'f3' }] });
    await later.service.closeActivity(before.id, { visit: before.page, activityId: after.activity.id });
    expect(before.screen(later)).toMatchObject({ open: 'chess-live', gameId: before.gameId, paid: true });
    expect(later.chess.get(before.gameId).state).toBe('playing');
  }
});

it('a gathering that cannot come back leaves its game to the players, paused or not, whoever brings it first', async () => {
  for (const pianoFirst of [true, false]) {
    for (const waits of [true, false]) {
      const before = await playing();
      if (waits) await before.openLesson();
      const file = path.join(before.directory, `${before.id}.yml`);
      const saved = before.file();
      // The chess comes first and opens. What is after it is an activity this station does not have.
      saved.activities = [saved.activities[0], { ...saved.activities[0], id: 'gone', kind: 'gone', state: 'paused', holders: [], saved: null }];
      const text = yaml.dump(saved);
      writeFileSync(file, text);
      const later = station(before.directory);
      const handBack = () => later.chess.offer({ host: { id: 'alex' }, key: before.pianoKey, restore: { id: before.gameId, hostColor: 'w',
        guest: before.chess.get(before.gameId).guest, moves: [{ from: 'f2', to: 'f3' }] } }, { fromRequest: true });
      if (pianoFirst) await handBack();
      await later.start();
      if (!pianoFirst) await handBack();
      const which = JSON.stringify({ pianoFirst, waits });
      expect(later.chess.get(before.gameId), which).toMatchObject({ state: 'playing', result: null, moves: [{ san: 'f3' }] });
      expect(later.days, which).toEqual([]);
      expect(later.service.listOpen(), which).toEqual([]);
      expect(readFileSync(file, 'utf8'), which).toBe(text);
      const { guest } = later.chess.get(before.gameId);
      expect((await later.chess.move(before.gameId, { by: guest.id, ply: 1, from: 'e7', to: 'e5' })).moves, which).toHaveLength(2);
    }
  }
});

it('ending a gathering ends the waiting game with no winner', async () => {
  const { service, id, page, chess, gameId, openLesson, directory, days } = await playing();
  await openLesson();
  expect(chess.get(gameId).state).toBe('paused');
  await service.end(id, { visit: page });
  expect(chess.get(gameId)).toMatchObject({ state: 'ended', result: { reason: 'left', winner: null } });
  expect(readdirSync(directory)).toEqual([]);
  expect(days).toEqual([]);
});

it('a finished game leaves no saved copy', async () => {
  const { act, page, piano, file, days, directory, id } = await playing();
  expect(file().activities[0].saved.game.moves).toHaveLength(1);
  await act(page, { type: 'move', ply: 1, from: 'e7', to: 'e5' });
  await act(piano, { type: 'move', ply: 2, from: 'g2', to: 'g4' });
  await act(page, { type: 'move', ply: 3, from: 'd8', to: 'h4' });
  expect(file().activities[0].saved).toEqual({ game: null, offerId: null, paid: true, over: true });
  expect(days).toHaveLength(1);
  const later = station(directory);
  await later.start();
  expect(later.service.viewFor(id, page).activity.view).toMatchObject({ state: 'over' });
  expect([later.days, later.chess.list()]).toEqual([[], []]);
});
