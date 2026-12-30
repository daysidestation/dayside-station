import { GuardianOversight } from './application/usecases/GuardianOversight.mjs';
import { RevokeInstructionAccess } from './application/usecases/RevokeInstructionAccess.mjs';
import { ReadAssigned } from './application/usecases/ReadAssigned.mjs';
import { ResolveInstructionAccess } from './application/access.mjs';
import { RelationshipStore } from './adapters/RelationshipStore.mjs';
import { clipCatalog } from './adapters/ClipCatalog.mjs';
import { householdAccess } from './application/householdAccess.mjs';
import { clipService } from './application/clips.mjs';
import { scorePreparation } from './application/scores.mjs';
import { Sessions } from './application/session.mjs';
import { liveAccess } from './application/liveAccess.mjs';
import { SessionStore } from './adapters/SessionStore.mjs';
import { manualActivity } from './adapters/ManualActivity.mjs';
import { activityProvider } from './application/ports/IActivityProvider.mjs';
export { pageVisitKind, visitCallKind, visitPlaces } from './application/visits.mjs';
import { LessonCalls } from './application/usecases/LessonCalls.mjs';
import { InstructionCalls } from './application/usecases/InstructionCalls.mjs';
import { mediaConnection } from './api/mediaConnection.mjs';
import { participantConnection } from './api/participantConnection.mjs';
import { ParticipantAssignments } from './application/usecases/ParticipantAssignments.mjs';
import { lessonConnection } from './api/lessonConnection.mjs';
import { lessonProtocol, activityProtocol, participantProtocol, mediaProtocol } from '../portable/activity.mjs';
import { RecordOutcome } from './application/recordOutcome.mjs';
import { RunStore } from './adapters/RunStore.mjs';
import { Enrollment } from './application/enrollment.mjs';
import { PublishProgram } from './application/usecases/PublishProgram.mjs';
import { ProgramStore } from './adapters/ProgramStore.mjs';
import { SchoolRead } from './adapters/SchoolRead.mjs';
import { ReadCourses } from './application/usecases/ReadCourses.mjs';
import { ReadToday } from './application/usecases/ReadToday.mjs';
import { ReadPerson } from './application/usecases/ReadPerson.mjs';
import { instructRouter } from './api/instruct.mjs';

export { awaitReceipt } from './application/ports/IResultReceipts.mjs';
export { authorize } from './application/access.mjs';

export function createInstruct({
  designatedEnabled, relationshipPath, instructionMedia, instructorName,
  ancestorLabels, classifyClip, authorizePlayback, contentQueryService, contentCatalog, withCatalog, screens, scores, presentation,
  eventBus, household, lessonCalls, sessionPath, schedule, activities = new Map(), activityValidators = new Map(), lookupOutcome,
  householdId, iam, schoolLearnerDirectory, schoolReads, completion, studyDay, clock, programPath, runPath, newId, logger,
}) {
  const school = new SchoolRead({ householdId, directory: schoolLearnerDirectory, completion, studyDay, ...schoolReads });
  const clips = clipService({ authorizePlayback, clock, iam, householdId, presentation, screens, catalog: clipCatalog({ contentQueryService, contentCatalog, withCatalog, classifyClip, ancestorLabels }) });
  const deps = { school, householdId, clock, iam, activities, clips };
  const providers = new Map([
    ...activityValidators,
    ['instruct.prompt', manualActivity.validate],
    ['school.lesson', config => config.material?.owner === 'school'],
  ]);
  const library = new ProgramStore({ path: programPath });
  const programs = new PublishProgram({ ...deps, providers, logger, store: library });
  const store = new RunStore({ path: runPath });
  const installed = new Map([['instruct.prompt', manualActivity], ...activities]
    .map(([name, provider]) => [name, activityProvider(provider)]));
  const enrollment = new Enrollment({ ...deps, activities: installed, providers, newId, programs: library, store });
  const reviews = new RecordOutcome({ ...deps, store, schedule, lookupOutcome, manualProviders: new Set(['instruct.prompt']) });
  const recordOutcome = reviews.recordOutcome.bind(reviews);
  const sessionStore = new SessionStore({ path: sessionPath });
  const relationships = new RelationshipStore({ path: relationshipPath });
  const oversight = new GuardianOversight({ ...deps, store, instructorName, relationships, newId, schedule, logger });
  const access = new ResolveInstructionAccess({ ...deps, designatedEnabled, relationships, oversight });
  const assigned = new ReadAssigned({ ...deps, access, store, sessions: sessionStore });
  const sessions = new Sessions({ ...deps, oversight, media: instructionMedia, presentation, enrollment, recordOutcome, newId, schedule, logger,
    store: sessionStore, authorize: liveAccess({ ...deps, assigned }),
    providers: installed,
  });
  const revoke = new RevokeInstructionAccess({ ...deps, relationships, sessions, logger });
  Object.assign(oversight, { revoke, sessions, access });
  // `household` opens the connections one by one, for a house without separate sign-ins.
  const bus = eventBus ?? household;
  if (bus) {
    const who = household ? householdAccess : access;
    const participant = new ParticipantAssignments({ ...deps, activities: installed, store, sessions, oversight,
      access: who, relationships, instructorName, newId, logger });
    const calls = new InstructionCalls({ ...deps, store, sessions, participant, access: who, newId, schedule, instructorName, logger });
    sessions.calls = calls;
    bus.registerPrivateProtocol(mediaProtocol, mediaConnection(calls), { maxBytes: 32768 });
    bus.registerPrivateProtocol(participantProtocol, participantConnection(participant, Boolean(household)));
    if (eventBus) bus.registerPrivateProtocol(activityProtocol, lessonConnection(sessions, true));
    bus.registerPrivateProtocol(lessonProtocol, lessonConnection(sessions));
  }
  const calls = new LessonCalls({ householdId, clock, iam, instructorName, lessonCalls });
  const router = instructRouter({ calls, oversight, assigned, scores: scorePreparation({ ...deps, scores }), sessions, reviews, programs, enrollment, readCourses: new ReadCourses(deps), readToday: new ReadToday(deps), readPerson: new ReadPerson(deps), logger });
  return { router, recordOutcome, sessions, access, oversight };
}

export const createInstructRouter = deps => createInstruct(deps).router;
