import { fingerprint } from '#system/utils/canonicalJson.mjs';
import { prescription, providerId, readWorkout } from '../../shared/coaching.mjs';
import { SessionId } from '../domain/value-objects/SessionId.mjs';
import { makeWorkout } from '../domain/workout/workout.mjs';
import { accepts, advance, position, finishedSession, singleTarget, prescribe } from '../domain/workout/coaching.mjs';
import { resolveContentMode } from '../../shared/contentMode.mjs';
import { contentSettings } from '../../portable/contentScope.mjs';

const conflict = { status: 'conflict' };
const denied = { status: 'denied' };
const video = makeWorkout({ id: '@video', title: 'Complete video', groups: [{ exercises: [{ slug: 'video-workout' }] }] });
const exercisePlan = ({ name, slug }) => makeWorkout({ id: 'exercise/' + slug, title: name,
  groups: [{ exercises: [{ slug, sets: 3, reps: 8, restSeconds: 30 }] }] });

function completeClip(cues) {
  const eligible = (cues ?? []).filter(cue => cue.operation === 'clip' && cue.args.start === 0
    && cue.args.end === undefined && !cue.args.loop);
  return eligible.length === 1 ? eligible[0].args : null;
}

function reference(workout) {
  const revision = prescription({ ...singleTarget(workout), source: fingerprint(workout) });
  return { owner: 'fitness', id: workout.id, title: workout.title || workout.id, revision };
}

function receipt(snapshot, state, id) {
  return { status: 'accepted', revision: (snapshot.providerRevision ?? 0) + 1, resumeRef: JSON.stringify(state),
    ...(id && { receiptId: id, attemptId: id }) };
}

export function fitnessInstruction({ householdId, clock, exerciseLibrary, workoutRepository, runner, sessionStore,
  loadFitnessConfig, accessService, directory, emergencyLock, timezone, onSessionsChanged }) {
  const settings = () => contentSettings(loadFitnessConfig(householdId));
  const playlists = () => (settings().music_playlists ?? [])
    .filter(p => p && /^[a-zA-Z0-9_-]{1,64}$/.test(String(p.id ?? '')))
    .map(p => ({ id: String(p.id), title: String(p.name || p.id) }));
  function activeParticipant(id) {
    if (!id || id === 'guest') return false;
    if (!directory) return true; // standalone runner, already scoped by the learner directory
    const owner = directory.storageOwner(householdId, id);
    return owner?.active && owner.householdId === householdId && owner.storageKey === id;
  }
  // Assignment titles are separate from the household session history.
  // This capability never opens a runner, looks up a receipt or authorizes a write.
  async function permitsAssignment(identity, participantId) {
    const own = () => {
      if (!accessService || !participantId || participantId === 'guest' || identity?.actor?.kind !== 'account'
          || !identity.actor.id || identity.householdId !== householdId || emergencyLock?.activeAt(clock())) return false;
      const owner = directory?.storageOwner(householdId, participantId);
      return owner?.active === true && owner.householdId === householdId && owner.storageKey === participantId
        && owner.accountId === identity.actor.id && owner.personId === identity.membership?.personId
        && identity.membership.storageKey === participantId && owner.revision === identity.membership.revision;
    };
    if (!own()) return false;
    const grant = await accessService.authorize({ ...identity, surface: 'browser' }, 'fitness.read',
      { type: 'router', id: 'fitness', householdId });
    return grant.effect === 'allow' && Number.isSafeInteger(grant.policyRevision) && own();
  }

  async function permitted(identity, write = false, config, participantId) {
    if (participantId && !activeParticipant(participantId)) return false;
    if (!identity || identity.householdId !== householdId || !accessService) return false;
    let revision;
    const save = config?.material?.id === video.id ? 'fitness.shared.save.write' : 'fitness.shared.strength.write';
    for (const action of ['fitness.read', 'fitness.shared.sessions.read', ...(write ? [save] : [])]) {
      const decision = await accessService.authorize({ ...identity, surface: 'browser' }, action, { type: 'router', id: 'fitness', householdId });
      if (decision.effect !== 'allow' || !Number.isSafeInteger(decision.policyRevision)
        || (revision !== undefined && revision !== decision.policyRevision)) return false;
      revision = decision.policyRevision;
    }
    return true;
  }
  async function prepare(config) {
    const item = readWorkout(config?.material);
    if (!item) return null;
    const { id, playlist } = item;
    const choices = playlists();
    if (playlist && !choices.some(row => row.id === playlist)) return null;
    let source;
    if (id === video.id) source = video;
    else if (id.startsWith('exercise/')) {
      const exercise = exerciseLibrary.getExercise(id.slice(9));
      if (exercise?.slug === id.slice(9)) source = exercisePlan(exercise);
    } else source = await workoutRepository.get(id, householdId);
    if (!source || source.id !== id || item.source !== fingerprint(makeWorkout(source))) return null;
    const workout = prescribe(makeWorkout(source), item);
    if (!workout || workout.groups.some(g => g.rounds > 200 || g.exercises.some(e => e.sets > 200))
      || workout.groups.reduce((n, g) => n + g.exercises.reduce((m, e) => m + g.rounds * e.sets, 0), 0) > 200) return null;
    const { steps, exercises } = await runner.execute({ workout, householdId });
    if (!steps.length) return null;
    return { workout, steps, exercises, playlist, playlists: choices, nativeRevision: fingerprint({ workout, playlist }) };
  }
  async function preflight(config) {
    const result = await prepare(config);
    return result && { nativeRevision: result.nativeRevision };
  }

  // The native ID has second resolution. Probe adjacent seconds if a kiosk
  // or another learner started at the same instant. Never append to their run.
  async function locate(start, key) {
    // A collision can disappear after a successful save. Search past
    // gaps for that receipt before offering any slot for a new write.
    let available;
    for (let offset = 0; offset < 60; ++offset) {
      const id = SessionId.generate(new Date(start + offset * 1000)).value;
      const saved = await sessionStore.readCoached(id, householdId);
      if (saved?.metadata?.coaching?.command === key) return { id, saved };
      if (!saved) available ??= id;
    }
    return { id: available };
  }

  return {
    // A coach may demonstrate without enabling video capture on the workout device.
    participantVideo: false,
    classifyClip(labels) {
      const config = loadFitnessConfig(householdId);
      const content = contentSettings(config);
      const { captureDisabled, studyUx } = resolveContentMode({ labels }, content);
      const governed = config?.governance?.governed_labels;
      // A catalog clip cannot substitute for the governed Fitness player.
      const restricted = resolveContentMode({ labels }, {
        no_capture_labels: governed?.length ? governed : content.governed_labels,
      }).captureDisabled;
      return { captureDisabled, study: studyUx, restricted };
    },
    // Only the participant can explicitly share one manually entered reading.
    // The coordinator binds it to the current coach and the sending connection.
    teaching: () => ['watch'],
    contribution(input) {
      if (input?.consent === true && Object.keys(input).length === 2 && Number.isSafeInteger(input.pulse)
          && input.pulse > 0 && input.pulse <= 300) return { pulse: input.pulse };
      return input?.consent === false && Object.keys(input).length === 1 ? null : undefined;
    },
    accepts, permitted, permitsAssignment, safe: () => !emergencyLock?.activeAt(clock()), preflight, verifyMaterial: preflight,
    validate: (config, mode) => Boolean(readWorkout(config?.material)) && ['supervised', 'instructor-led'].includes(mode),
    validateCues: (config, cues) => config?.material?.id !== video.id || Boolean(completeClip(cues)),
    requiredClip: (config, cues, input) => config.material.id === video.id && input?.type === 'log'
      ? completeClip(cues) : null,
    async library() {
      const rows = [];
      for (const { id } of await workoutRepository.list(householdId)) {
        const plan = await workoutRepository.get(id, householdId);
        if (plan) rows.push(reference(makeWorkout(plan)));
      }
      return [...rows, reference(video), ...(exerciseLibrary.findExercises?.() ?? []).map(exercisePlan).map(reference),
        ...playlists().map(row => ({ ...row, owner: 'playlist', revision: '1' }))].filter(row => row.owner === 'playlist' || readWorkout(row));
    },
    open: (snapshot, actors) => ({ snapshot, actors, closed: false }),
    close(handle) { handle.closed = true; },
    async project(snapshot, actors) {
      const plan = await prepare(snapshot.config);
      if (!plan || plan.nativeRevision !== snapshot.nativeRevision) return { kind: 'unavailable' };
      const now = clock();
      const state = position(snapshot.resumeRef, plan, now);
      const step = plan.steps[state.index];
      const name = step?.slug && plan.exercises[step.slug]?.name;
      const remainingMs = state.paused ?? state.held ?? (state.until && state.until - now);
      return { title: plan.workout.title, video: plan.workout.id === video.id, step, name,
        count: state.reps.length, total: plan.steps.filter(s => s.kind === 'work').length,
        remainingMs, paused: state.paused !== undefined, held: state.held !== undefined,
        playlist: state.playlist, playlists: plan.playlists, duck: state.duck, saved: Boolean(state.saved),
        captureDisabled: true, participant: actors.profileId === actors.participantId };
    },
    async dispatch(handle, command) {
      const { snapshot, actors: { participantId, actorId } } = handle;
      const { action, idempotencyKey, expectedRevision, current, authorized } = command;
      if (!activeParticipant(participantId) || emergencyLock?.activeAt(clock()) || handle.closed || !current() || !idempotencyKey) return conflict;
      const hash = fingerprint({ action, input: command.input, expectedRevision });
      if (handle.last?.key === idempotencyKey) return hash === handle.last.hash ? handle.last.result : conflict;
      if (snapshot.providerRevision !== expectedRevision) return conflict;
      const plan = await prepare(snapshot.config);
      if (!plan || snapshot.nativeRevision !== plan.nativeRevision) return conflict;
      const now = clock();
      const state = advance(position(snapshot.resumeRef, plan, now), plan, command, now);
      if (!state) return conflict;
      const finished = state.index === plan.steps.length;
      let id;
      if ((finished || command.leaving) && !state.saved && state.reps.length) {
        const { assignmentId: key, stepKey, slotId, activityRevision, progression } = snapshot;
        if (!key || !stepKey || !actorId || !participantId) return conflict;
        const isVideo = plan.workout.id === video.id;
        if (isVideo && !command.resource) return conflict;
        const result = await locate(state.start, idempotencyKey);
        if (!result.id) return conflict;
        state.saved = result.id;
        const context = { kind: isVideo ? 'video' : 'strength', command: idempotencyKey, participantId, actorId, householdId, key, stepKey, slotId, activityRevision,
          status: finished ? (progression === 'attendance' ? 'attended' : 'completed') : 'failed', state };
        const session = finishedSession({ plan, state, context, sessionId: result.id, participantId, now,
          completedAt: new Date(now).toISOString(), timezone, resource: command.resource });
        const valid = () => !handle.closed && current() && !emergencyLock?.activeAt(clock());
        if (!await authorized() || !valid()) return denied;
        if (!result.saved) {
          const saved = await sessionStore.saveCoached(session, householdId, valid);
          if (saved === false) return conflict;
          await onSessionsChanged?.({ operation: 'saved', householdId, sessionId: result.id });
        }
        id = result.id;
      }
      const result = receipt(snapshot, state, id);
      handle.snapshot = { ...snapshot, resumeRef: result.resumeRef, providerRevision: result.revision };
      handle.last = { key: idempotencyKey, hash, result };
      return result;
    },
    async reconcile(key, snapshot, { participantId }, current) {
      if (!snapshot.resumeRef) return { cancelled: true };
      const { id, saved } = await locate(JSON.parse(snapshot.resumeRef).start, key);
      const context = saved?.metadata?.coaching;
      if (!current() || !id) return null;
      if (!context) return { cancelled: true };
      if (context.participantId !== participantId || context.householdId !== householdId
        || context.key !== snapshot.assignmentId || context.stepKey !== snapshot.stepKey || context.slotId !== snapshot.slotId) return null;
      return receipt(snapshot, context.state, id);
    },
    async lookupOutcome({ receiptId }, { participantId, identity }) {
      if (!/^\d{14}$/.test(receiptId) || !await permitted(identity, false, null, participantId)) return null;
      const saved = await sessionStore.readCoached(receiptId, householdId);
      const context = saved?.metadata?.coaching;
      if (!context || context.householdId !== householdId || context.participantId !== participantId
        || context.state?.saved !== receiptId || !Object.hasOwn(saved.participants ?? {}, participantId)) return null;
      if (context.kind === 'video') {
        const event = saved.timeline?.events?.find(row => row.type === 'media' && row.data?.confirmedBy === context.actorId);
        if (!event?.data?.contentId || !event.data.revision || event.data.participantId !== participantId) return null;
      } else if (!saved.strength?.runs?.[0]?.participants?.includes(participantId)) return null;
      const { key, slotId, stepKey, activityRevision, status } = context;
      return { provider: providerId, participantId, key, slotId, stepKey, activityRevision, receiptId, attemptId: receiptId,
        source: 'participant', eligible: true, runId: key.split(':')[0], status };
    },
  };
}
