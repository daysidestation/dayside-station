import { contentAccessFor } from './access/contentAccess.mjs';
import { runWithContentAccess } from '#system/runtime/contentAccess.mjs';
import { createFitnessInstruction } from '../../../__app_modules/wellness/fitness/server/composition/instruction.mjs';
import { createPianoInstruction } from '../../../__app_modules/learning/piano/server/composition/instruction.mjs';
import { createSchoolInstruction } from '../../../__app_modules/learning/school/server/composition/instruction.mjs';
import { scheduleTimeout } from '#system/scheduling/timeout.mjs';
export { pageVisitKind, visitCallKind, visitPlaces } from '../../../__app_modules/learning/instruct/server/composition.mjs';
import { createInstruct as compose, awaitReceipt } from '../../../__app_modules/learning/instruct/server/composition.mjs';
import { studyDayForInstant } from '../../../__app_modules/learning/school/server/domain-study-day.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { expandContractManifest } from './access/contractManifest.mjs';
import { permissionRecord } from './access/contractCatalog.mjs';

// An opt-in cannot compensate for an open event bus or a non-isolated installation.
export function designatedInstallation({ configured, rollout, liveEnforced, scopedAuth }) {
  return () => configured === true && rollout.required === true && rollout.available() === true
    && liveEnforced() === true && typeof scopedAuth?.inheritedAdmission === 'function';
}

export function createInstruct({ timezone, displayName, clock = Date.now, scopedAuth, presentation, ...deps }) {
  // Keep the same role permissions when the installation disables contract dispatch.
  if (scopedAuth) {
    const manifests = loadContractManifests(['__app_modules/learning/instruct', '__app_modules/learning/school', 'frontend']);
    const permissions = manifests.flatMap(manifest => expandContractManifest(manifest).declaration.permissions);
    for (const permission of permissions) {
      if (!permission.id.startsWith('instruct.') && !['school.teacher.read', 'school.teacher.write'].includes(permission.id)) continue;
      const scoped = ['instruct.enter', 'instruct.assigned.read', 'instruct.assessment.read'].includes(permission.id);
      if (scoped ? permission.authority || permission.defaultRoles.length : permission.authority !== 'admin') {
        throw new Error('Invalid Instruct permission ' + permission.id);
      }
      if (!scopedAuth.catalog.action(permission.id)) scopedAuth.catalog.registerAction(permission);
      scopedAuth.catalog.registerRolePermission(permissionRecord({ ...permission, operations: [] }, permission.authority));
    }
  }
  const schedule = deps.schedule ?? scheduleTimeout;
  const activities = new Map(deps.activities);
  const piano = createPianoInstruction(deps);
  const activityValidators = new Map(deps.activityValidators);
  for (const [name, provider] of piano.activities) {
    activities.set(name, { ...provider, verifyMaterial: provider.preflight,
      ...(name === 'piano.passage' && { materialAction: 'instruct.scores.read' }) });
    activityValidators.set(name, config => provider.validate(config, 'instructor-led'));
  }
  if (deps.fitness) {
    const provider = createFitnessInstruction({ ...deps.fitness, clock, timezone, logger: deps.logger,
      householdId: deps.householdId, directory: scopedAuth?.directory, accessService: scopedAuth?.accessService });
    activities.set('fitness.workout', provider);
    activityValidators.set('fitness.workout', config => provider.validate(config, 'instructor-led'));
  }
  let schoolReads = deps.schoolReads;
  if (deps.learning && deps.schoolLearningEvidence) {
    const school = createSchoolInstruction({ ...deps, awaitEvidence: operation => awaitReceipt(schedule, operation) });
    activities.set('school.lesson', school);
    schoolReads = { ...schoolReads, materials: school.materials };
  }
  const installed = compose({
    instructorName: id => displayName?.(id),
    classifyClip: activities.get('fitness.workout')?.classifyClip,
    withCatalog: (identity, read) => runWithContentAccess(contentAccessFor(identity,
      scopedAuth.policies.readForDecision(identity.householdId), scopedAuth.catalog), read),
    ...deps, activities, activityValidators, presentation, scores: piano.scores, schoolReads,
    lookupOutcome: (reference, ctx) => {
      const provider = activities.get(reference.provider);
      // A registered activity is the sole authority for its receipts.
      return provider ? provider.lookupOutcome?.(reference, ctx) : deps.lookupOutcome?.(reference, ctx);
    },
    schedule,
    newId: deps.newId ?? (() => crypto.randomUUID()), clock, studyDay: now => studyDayForInstant(now, { timezone }),
    iam: scopedAuth && {
      accessService: scopedAuth.accessService,
      grants: householdId => scopedAuth.policies.read(householdId).grants,
      members: householdId => scopedAuth.directory?.snapshot(householdId)?.members,
      revision: scopedAuth.policies && (householdId => scopedAuth.policies.read(householdId).revision),
      current: identity => scopedAuth.routes.isCurrent(identity) && Boolean(scopedAuth.sessionStore.resolve({
        householdId: identity.householdId, accountId: identity.actor.id, sid: identity.session.id,
      })),
    },
  });
  if (scopedAuth) scopedAuth.routes.instructionAccess = installed.access;
  return installed;
}

export const createInstructRouter = deps => createInstruct(deps).router;

/**
 * Instruct's router for the station's boot. A failure to wire Instruct is
 * logged and answers null, so the station starts without Instruct instead of
 * not starting. `deps` is a function so a failure while gathering what
 * Instruct needs is caught as well.
 */
export function wireInstructRouter(deps, logger) {
  try {
    return createInstruct(deps()).router;
  } catch (err) {
    logger.error('instruct.wiring-failed', { error: err.message });
    return null;
  }
}
