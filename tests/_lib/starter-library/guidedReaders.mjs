import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import express from 'express';
import { isInstalledPianoIntro } from '../../../shared/contracts/pianoIntro.mjs';
import { starterPianoIntroAssets } from '../../../shared/contracts/starterGuidedReaders.mjs';
import { createFitnessApiRouter } from '../../../__app_modules/wellness/fitness/server/composition/fitnessApi.mjs';
import { YamlWorkoutRepository } from '../../../__app_modules/wellness/fitness/server/adapters/YamlWorkoutRepository.mjs';
import { SheetMusicScoreReader } from '../../../__app_modules/learning/piano/server/adapters/SheetMusicScoreReader.mjs';
import { InstalledLearningCatalogRepository } from '../../../__app_modules/learning/school/server/adapters/catalog/InstalledLearningCatalogRepository.mjs';
import { YamlAssignmentStore } from '../../../__app_modules/learning/school/server/adapters/persistence/YamlAssignmentStore.mjs';
import { createSchoolCatalog } from '../../../__app_modules/learning/school/server/composition/schoolCatalog.mjs';
import request from '../memory-http/request.mjs';
import { guidedRideId } from '../../_fixtures/starter-library/guidedPacks.mjs';
import { scoreId as standInScore } from '../../_fixtures/starter-library/syntheticScore.mjs';

export function fitnessRouter({ runtime, configService }) {
  const logger = { debug() {}, info() {}, warn() {}, error() {}, child() { return this; } };
  const workoutRepository = new YamlWorkoutRepository({ configService, logger });
  return createFitnessApiRouter({
    configService, logger, fitnessConfig: {}, userService: { getProfile() { return null; } },
    createSchoolLearnerDirectory: () => null,
    fitnessServices: {
      sessionService: {
        getSessionById() {}, listSessions() { return []; }, listSessionsInRange() { return []; },
        resolveHouseholdId(id) { return id ?? 'fixture'; },
      },
      sessionStore: {}, sessionGroupingService: { group(records) { return records; } },
    },
    workoutRepository, exerciseLibrary: {
      meta: { available: true, counts: { exercises: 0 } }, getExercise() { return null; },
      findExercises() { return []; }, listGroups() { return []; }, listMuscles() { return []; }, listEquipment() { return []; },
    },
    installedLibrary: runtime.installedLibrary,
  });
}

async function workout(environment) {
  const http = request(express().use('/api/v1/fitness', fitnessRouter(environment)));
  const result = await http.get('/api/v1/fitness/workouts/' + guidedRideId + '/run').expect(200);
  assert.deepEqual(result.body.steps.filter(step => step.kind === 'work').map(step => step.seconds), [120, 300, 120]);
  assert.ok(result.body.workout.credits.length > 0);
  return guidedRideId;
}

async function piano({ runtime }) {
  const http = request(express().use('/api/v1/starter-library', runtime.starterLibraryRouter));
  const item = (await http.get('/api/v1/starter-library/items/intro-to-piano').expect(200)).body;
  assert.ok(isInstalledPianoIntro(item));
  const parts = starterPianoIntroAssets(item.assets);
  const documents = {};
  for (const [role, asset] of Object.entries(parts)) {
    const response = await http.get(asset.url).expect(200);
    assert.equal(response.body.schemaVersion, 1);
    documents[role] = response.body;
  }
  assert.deepEqual(documents.exercises.units[0].notes, [60]);
  assert.ok(documents.source.creator && documents.source.licenseUrl);
  return item.id;
}

async function score({ runtime, mediaRoot, expected }) {
  const scoreId = expected?.scoreId ?? standInScore;
  const reader = new SheetMusicScoreReader({ mediaDir: mediaRoot, installedLibrary: runtime.installedLibrary });
  const result = await reader.read(scoreId);
  assert.match(result.xml, /<note[ >]/);
  assert.equal(createHash('sha256').update(result.xml).digest('hex'), result.contentSha256);
  return scoreId;
}

export async function assignLearningUnit({ configService }) {
  const assignments = new YamlAssignmentStore({ configService });
  await assignments.put({ learnerId: 'learner-a', units: ['starter-count-five'], courses: [] });
}

export async function assignedLesson({ runtime, configService, expected }) {
  const installed = new InstalledLearningCatalogRepository({
    library: runtime.installedLibrary, withCurrentPolicy: runtime.reviewUpdates.withCurrentPolicy,
  });
  const learnerId = 'learner-a';
  const { query } = createSchoolCatalog({
    configService, installed, learnerDirectory: { hasLearner: async id => [learnerId, 'learner-b'].includes(id) },
  });
  assert.deepEqual((await query.list({ learnerId: 'learner-b' })).catalogs, []);
  assert.equal((await query.list({ learnerId })).catalogs[0]?.catalogId, 'starter');
  const lesson = await query.lesson({
    learnerId, catalogId: 'starter', subjectId: 'math', courseId: 'number-sense',
    unitId: 'unit-1', lessonId: 'count-to-five',
  });
  assert.ok(lesson && JSON.stringify(lesson).includes(JSON.stringify(expected?.lessonText ?? 'five counters').slice(1, -1)));
  assert.doesNotMatch(JSON.stringify(lesson), /"answer":/);
  return lesson;
}

async function school(environment) {
  const lesson = await assignedLesson(environment);
  const item = await environment.runtime.installedLibrary.resolveItem('school-count-five');
  assert.deepEqual(lesson.lesson.modules[0].document.starterCredits, item.credits);
  return 'school-count-five';
}

export const guidedReaders = { fitness: workout, piano, 'sheet-music': score, school };
