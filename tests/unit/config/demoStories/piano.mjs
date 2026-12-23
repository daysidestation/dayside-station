/** The main player sits down to the piece he has half learned, then to the exercise he owes. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { TODAY, at, browserApi, copyOf, hasFfmpeg, openContent, openHousehold, quiet } from '../../../_lib/demoStories.mjs';
import { snapshotTree } from '../../../_lib/demoHousehold.mjs';
import { withPianoRouterServices } from '../../../_lib/pianoRouterDeps.mjs';
import { projectCoach, createCoachPlan } from '../../../../shared/music/learnCoach.mjs';
import { PLAYERS } from '../../../../tools/config/demo/piano.mjs';
import { pieceBySlug, scoreIdOf } from '../../../../tools/config/demo/pianoMusic.mjs';
import { parseMusicXml } from '../../../../__capabilities/music-notation/browser/parseMusicXml.js';
import { createPianoModule } from '../../../../__app_modules/learning/piano/server/composition.mjs';
import { createPianoRouter } from '../../../../__app_modules/learning/piano/server/api/piano.mjs';
import { PianoConfigProjection } from '../../../../__app_modules/learning/piano/server/adapters/PianoConfigProjection.mjs';
import { createSchoolLearnerDirectory } from '../../../../__app_modules/learning/school/server/composition/learner-directory.mjs';
import { buildPianoAttemptEvidence } from '../../../../__app_modules/learning/piano/browser/performance/attemptEvidence.js';
import {
  advanceAssessment, compileScoreExpectation, createAssessmentAttempt, finalizeAssessmentAttempt, observeAssessment, prepareExerciseAssessment, startAssessmentAttempt,
} from '../../../../__app_modules/learning/piano/browser/performance/assessmentAttempt.js';
import { idSegment, listPath } from '../../../../__app_modules/learning/piano/browser/PianoKiosk/contentPaths.js';
import { createLearnCoachClient } from '../../../../__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/learnCoachClient.js';
import { learnPracticeRequirement } from '../../../../__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/LearnLab.jsx';
import { resolveLearnPlan } from '../../../../__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/resolveLearnPlan.js';
import { practiceKeyOf } from '../../../../__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/practiceKey.js';
import { courseGate } from '../../../../__app_modules/learning/piano/browser/PianoKiosk/modes/Videos/subcourses.js';
import { buildWatchLogPayload } from '../../../../__app_modules/learning/piano/browser/PianoKiosk/modes/Videos/watchLog.js';

const PLAYER = PLAYERS.main;
const OTHER = PLAYERS.second;
const PIECE = pieceBySlug('minuet-in-g');
const SCORE = scoreIdOf(PIECE);

/** The station's own piano, on an install with no Plex, no tablet and no piano plugged in. */
async function openPiano(house) {
  const { configService, userService, householdId, dataDir } = house;
  const content = openContent(house);
  const { router } = await createPianoModule({
    configService, userService, householdId, rootLogger: quiet, contentRegistry: content.registry, contentPath: path.join(dataDir, 'content'),
    contentServices: content.services, eventBus: null, shortId: () => 'id', PianoConfigProjection,
    schoolLearnerDirectory: createSchoolLearnerDirectory({ userService, configService, householdId, logger: quiet }),
  });
  const app = express().use(express.json({ limit: '5mb' })).use((req, _res, next) => { req.roles = ['kiosk']; next(); })
    .use('/api/v1/piano', router).use('/api/v1/play', content.routers.play).use('/api/v1/list', content.routers.list)
    .use('/api/v1/proxy', content.routers.proxy);
  return { app, call: browserApi(app), registry: content.registry };
}

/** Where an exercise in one key and direction is served. */
function instancePath(id) {
  const [seed, axes] = id.split('@');
  return `api/v1/piano/bank/${seed.split('/').map(encodeURIComponent).join('/')}/instance?${new URLSearchParams(axes.split(',').map((pair) => pair.split('=')))}`;
}

/** Every key at its moment, through the app's own grader. After each of the first `slips` notes comes a wrong key. */
function play(attempt, slips = 0) {
  const { events, tempoMap } = attempt.expectation;
  const began = Date.now();
  const beat = 60000 / (tempoMap?.[0]?.bpm ?? 90);
  let state = startAssessmentAttempt(attempt, { time: began, clock: 'date-now' });
  const first = events.find((event) => event.notes.length)?.onsetQuarter ?? 0;
  const press = (midi, time) => { state = observeAssessment(state, { midi, velocity: 70, time, clock: 'date-now' }).attempt; };
  for (const [index, event] of events.entries()) {
    const time = began + (event.onsetQuarter - (attempt.matcher === 'timed' ? 0 : first)) * beat + (attempt.matcher === 'timed' ? 0 : 50);
    if (attempt.matcher === 'timed') state = advanceAssessment(state, time).attempt;
    for (const { midi } of event.notes) press(midi, time);
    if (index < slips) press(event.notes[0].midi + 1, time + 40);
  }
  const last = events.at(-1);
  if (state.status === 'running') state = advanceAssessment(state, began + (last.onsetQuarter + (last.durationQuarters || 1) + 8) * beat).attempt;
  return (state.result ? state : finalizeAssessmentAttempt(state, { status: 'completed' })).result;
}

export function pianoStory(story) {
  let house;
  let piano;
  let takes = 0;
  beforeAll(async () => {
    vi.useFakeTimers({ now: at('17:41'), toFake: ['Date'] });
    globalThis.DOMParser ??= new JSDOM().window.DOMParser;
    house = await copyOf(story.home);
    piano = await openPiano(house);
  }, 60_000);
  afterAll(() => vi.useRealTimers());
  const theirFiles = (id) => snapshotTree(path.join(house.dataDir, 'users', id, 'apps'));
  const learning = (id) => piano.call(`api/v1/piano/users/${id}/learning`);
  const deskPiece = async (id) => (await piano.call('api/v1/piano/activity/desk')).players.find((player) => player.userId === id).piece;

  /** The coach's client, as the Learn screen holds it. */
  const openLearn = async (id) => {
    const text = await request(piano.app).get(`/api/v1/proxy/media/stream/${encodeURIComponent(SCORE.slice('files:'.length))}`).buffer(true)
      .parse((answer, done) => { let all = ''; answer.setEncoding('utf8'); answer.on('data', (part) => { all += part; }); answer.on('end', () => done(null, all)); });
    expect(text.status).toBe(200);
    const [part] = parseMusicXml(text.body).parts;
    const file = await piano.call(`api/v1/piano/sheet-music/learn?id=${encodeURIComponent(SCORE)}`);
    const contentSha256 = createHash('sha256').update(text.body).digest('hex');
    // Approved passages are used only with the very file they were approved for.
    expect(file.contentSha256).toBe(contentSha256);
    const { parsed: { sheetmusic } } = await piano.call('api/v1/piano/display-config');
    const measures = part.measures.map((measure, index) => ({ number: measure.number, firstStep: index, lastStep: index }));
    const notes = part.measures.flatMap((measure, measureIndex) => measure.notes.map((note) => ({ ...note, staff: note.staff - 1, measureIndex })));
    const steps = part.measures.map((_, index) => ({ notes: notes.filter((note) => note.measureIndex === index && !note.rest) }));
    const learn = resolveLearnPlan({ defaults: sheetmusic?.learn, scoreFile: { segments: file.segments }, score: { id: SCORE, measures, steps, tempo: PIECE.bpm }, userId: id });
    const plan = createCoachPlan({ scoreId: SCORE, fingerprint: { contentSha256 }, ...learn, keyFifths: PIECE.fifths });
    const scope = { profileId: id, scoreId: SCORE, scoreKey: practiceKeyOf(SCORE), fingerprint: plan.fingerprint };
    const sent = [];
    const client = createLearnCoachClient({ request: async (url, options) => { sent.push({ url, ...structuredClone(options) }); return piano.call(url, options); }, dayKey: () => TODAY });
    await client.load(scope, plan);
    const view = () => { const { state, legacy } = client.get(scope); return projectCoach({ plan, state, legacy, dayKey: TODAY }); };
    /** Plays the step the coach asks for. */
    const take = async (slips = 0) => {
      vi.setSystemTime(Date.now() + 60_000);
      const task = view().recommended;
      const expectation = compileScoreExpectation({ notes, source: { id: SCORE }, fallbackBpm: PIECE.bpm, activeParts: task.parts, range: task.range });
      const result = play(createAssessmentAttempt({
        expectation, matcher: task.mode === 'cued' ? 'timed' : 'cursor', mode: task.mode, purpose: 'practice',
        requirement: learnPracticeRequirement({ mode: task.mode, criteria: task.criteria, effectiveParts: task.parts }, task.tempoPercent),
      }), slips);
      const saved = await client.enqueue(scope, { id: `take-${takes += 1}`, type: 'outcome', task, result: { ...result, inputContractVersion: 'onsets-v1' } }, plan);
      expect(saved).toMatchObject({ saveStatus: 'saved', recoveryError: null });
      return { task, result };
    };
    return { view, take, sent };
  };

  it('resumes the passage left unfinished, and earns it only with a clean take', async () => {
    const others = [OTHER, PLAYERS.beginner].map((id) => [id, theirFiles(id)]);
    const before = await deskPiece(PLAYER);
    expect(before.passages.map((passage) => passage.state)).toEqual(['silver', 'silver', 'learning', 'todo']);
    const learn = await openLearn(PLAYER);
    expect(learn.view().recommended.passageId).toBe(before.next.passageId);
    expect(before.next.passageId).toBe('passage-3');

    expect((await learn.take(12)).result.verdict.passed).toBe(false);
    expect((await deskPiece(PLAYER)).passages[2].state).toBe('learning');
    let clean = 0;
    while (learn.view().segments.find((segment) => segment.id === 'passage-3').certification.silver == null) {
      expect(clean += 1).toBeLessThan(10);
      const { task, result } = await learn.take();
      expect(task.passageId).toBe('passage-3');
      expect(result.verdict.passed).toBe(true);
    }

    const after = await deskPiece(PLAYER);
    expect(after.passages.map((passage) => passage.state)).toEqual(['silver', 'silver', 'silver', 'todo']);
    expect(after.silver).toBe(before.silver + 1);
    // What comes next is the coach's answer, the same on the desk and in the lesson, and it has moved on.
    const next = learn.view().recommended;
    expect(next.passageId).not.toBe('passage-3');
    expect(after.next).toMatchObject({ passageId: next.passageId, skill: next.skill });

    // The last take sent twice is one take, and a restart finds it.
    const [attempt, outcome] = learn.sent.filter((call) => call.method === 'POST').slice(-2);
    await piano.call(attempt.url, attempt);
    expect(await piano.call(outcome.url, outcome)).toMatchObject({ duplicate: true });
    piano = await openPiano(await openHousehold(house));
    expect(await deskPiece(PLAYER)).toEqual(after);
    const { attempts } = await piano.call(`api/v1/piano/users/${PLAYER}/attempts?limit=5000`);
    expect(attempts.filter((row) => row.attempt_id === attempt.body.attempt_id)).toHaveLength(1);
    for (const [id, files] of others) expect(theirFiles(id), id).toEqual(files);
  });

  it('plays the exercise that is next, and opens the one after it only when it is passed', async () => {
    const others = theirFiles(OTHER);
    const program = async () => (await learning(PLAYER)).programs.find((row) => row.id === next.program_id);
    const { next_up: next } = await learning(PLAYER);
    const { step } = next;
    const states = (await program()).steps.map((row) => row.state);
    expect(states).toEqual(['passed', 'passed', 'passed', 'passed', 'current', 'upcoming']);
    const instance = await piano.call(instancePath(step.requirement.exercise_id));
    const perform = async (slips, id) => {
      const mode = step.requirement.mode;
      const result = play(createAssessmentAttempt(prepareExerciseAssessment({ instance, mode, purpose: 'challenge', requirement: step.requirement })), slips);
      const body = buildPianoAttemptEvidence({
        result, attemptId: id, challengeId: `exercise-challenge-${id}`, kind: 'exercise', purpose: 'challenge',
        prompt: { exercise_id: instance.id, label: instance.title, mode }, context: { surface: 'exercises', matcher: 'timed', program_id: next.program_id, step_id: step.id },
        gradingPolicyVersion: result.rubric?.id, providerVersion: 'exercise-runtime-v5-onsets',
      });
      await piano.call(`api/v1/piano/users/${PLAYER}/attempts`, { method: 'POST', body });
      return result.verdict.passed;
    };
    expect(await perform(12, 'try-1')).toBe(false);
    expect((await learning(PLAYER)).next_up.step.id).toBe(step.id);
    for (const _ of ['played', 'sent again']) {
      expect(await perform(0, 'try-2')).toBe(true);
      const { next_up: after } = await learning(PLAYER);
      expect(after.program_id).toBe(next.program_id);
      expect(after.step.order).toBe(step.order + 1);
      expect((await program()).steps.find((row) => row.id === step.id)).toMatchObject({ passed: true, pass_count: 1 });
    }
    expect(theirFiles(OTHER)).toEqual(others);
  });

  it.skipIf(!hasFfmpeg)('finishes a half-watched lesson, which opens the next one for that player alone', async () => {
    const { parsed } = await piano.call('api/v1/piano/display-config');
    const wall = await piano.call(listPath(parsed.videos.collections[0].collections[0]));
    const { id } = wall.items.find((item) => item.title === 'First Tunes');
    const lessons = async (userId) => (await piano.call(`api/v1/piano/courses/${idSegment(id)}/playable?userId=${userId}`)).items;
    const [before, theirs] = [await lessons(PLAYER), await lessons(OTHER)];
    const lesson = before[3];
    const gate = courseGate(before);
    expect(gate.lockedIds.size).toBe(2);
    expect(lesson).toMatchObject({ userWatched: false, userPercent: 80 });
    for (const _ of ['finished', 'the same again']) {
      const body = buildWatchLogPayload({ contentId: lesson.contentId, title: lesson.title, seconds: lesson.duration, duration: lesson.duration, userId: PLAYER, engaged: true, course: { id, title: 'First Tunes' } });
      await piano.call('api/v1/play/log', { method: 'POST', body });
      const after = await lessons(PLAYER);
      expect(after.map((item) => item.userWatched)).toEqual([true, true, true, true, false, false]);
      expect(courseGate(after).lockedIds.size).toBe(1);
    }
    expect(await lessons(OTHER)).toEqual(theirs);
  });

  it('says so where it cannot grade or keep progress', async () => {
    const bare = browserApi(express().use(express.json()).use((req, _res, next) => { req.roles = ['kiosk']; next(); })
      .use('/api/v1/piano', createPianoRouter(withPianoRouterServices({ configService: house.configService, logger: quiet }))));
    const coach = `api/v1/piano/users/${PLAYER}/practice/${practiceKeyOf(SCORE)}/coach`;
    await expect(bare(coach)).rejects.toMatchObject({ status: 501, message: 'Coaching unavailable' });
    await expect(bare(`api/v1/piano/users/${PLAYER}/learning`)).rejects.toMatchObject({ status: 501, message: 'Piano learning unavailable' });
    await expect(bare(`api/v1/piano/users/${PLAYER}/attempts`, { method: 'POST', body: {} })).rejects.toMatchObject({ status: 501, message: 'Attempt store unavailable' });
    // A piece nobody has cut into passages has none to offer.
    expect(await piano.call('api/v1/piano/sheet-music/learn?id=files:docs/sheet-music/first-pieces/unknown.musicxml')).toEqual({});
    // A result without the take it was graded from is refused.
    const learn = await openLearn(PLAYER);
    await learn.take();
    const outcome = learn.sent.at(-1);
    outcome.body.event.id = 'never-played';
    await expect(piano.call(outcome.url, outcome)).rejects.toMatchObject({ status: 409 });
  });
}
