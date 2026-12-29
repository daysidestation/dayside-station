import { capabilities } from '../../../../shared/registration/generated/catalog.mjs';
import { decide } from '../../../../__capabilities/screen-host/portable/runtime/admission.mjs';
import { createSlot } from '../../../../__capabilities/screen-host/portable/runtime/transition.mjs';
import { aliases } from './generated/fitness.mjs';

export function adaptFitnessGuard(save) {
  return async () => {
    const persisted = (await save())?.status === 'ok';
    return { allow: persisted, persisted };
  };
}

export function fitnessBindings({ onPlay, workout }) {
  return {
    ...(onPlay && { playback: { request: item => onPlay(item) } }),
    ...(workout && { workout }),
  };
}

export function fitnessLaunch(id) {
  if (typeof id !== 'string') return null;
  const key = aliases[id] ?? aliases[id.replace(/-/g, '_')] ?? id;
  return typeof key === 'string' && key.startsWith('fitness:') ? capabilities[key]?.launch : null;
}

// Supervision and the game gate still authorize the child inside Fitness.
export function fitnessDecision(id, bindings) {
  const launch = fitnessLaunch(id);
  if (!launch?.modes.includes('fitness')) return 'invalid';
  return decide(launch, { valid: true, enabled: true, access: true, supervised: true, room: true },
    Object.keys(bindings).filter(name => bindings[name] != null));
}

export function createFitnessTransitions({ bindings, setActiveModule, onExit }) {
  let serial = 0;
  let pending;
  const slot = createSlot({
    check: ({ id }) => fitnessDecision(id, bindings),
    mount({ params }, scope) {
      setActiveModule({ ...params.module, scope, instance: ++serial });
      params.enter?.(scope);
      return () => {};
    },
    onExit(result) {
      setActiveModule(null);
      if (pending && result === pending) pending.accepted = true;
      else onExit();
    },
  });
  async function serialize(run, busy = 'busy') {
    if (pending) return busy;
    const attempt = { accepted: false };
    pending = attempt;
    try {
      return await run(attempt);
    } finally {
      if (pending === attempt) pending = null;
    }
  }

  function replace(module, enter) {
    return slot.replace({ id: module.id, mode: 'fitness', params: { module, enter } });
  }

  async function leave(attempt) {
    const scope = slot.current();
    if (!scope) return true;
    // Only the first caller owns navigation when a child close is already saving.
    await scope.close(attempt);
    return attempt.accepted && pending === attempt;
  }

  return {
    open: (module, enter) => serialize(() => replace(module, enter)),
    leave: () => serialize(leave, false),
    launchSchool: ({ loadPlan, accept, enter, complete, loadVideo, play }) => serialize(async attempt => {
      const previous = slot.current();
      const stale = () => pending !== attempt || slot.current() !== previous;
      const plan = await loadPlan();
      if (stale()) return 'stale';
      if (!Array.isArray(plan?.segments)) return 'invalid';
      const videos = plan.segments.filter(segment => segment?.kind === 'plex-video');
      const workouts = plan.segments.filter(segment => segment?.kind === 'saved-workout');
      const hasId = id => typeof id === 'string' && Boolean(id.trim());
      const id = 'fitness_instruction';
      if (videos.length) {
        if (!videos.every(segment => hasId(segment.sourceId))) return 'invalid';
      } else {
        if (workouts.length !== 1 || !hasId(workouts[0].workoutId)) return 'invalid';
        const decision = fitnessDecision(id, bindings);
        if (decision !== 'ready') return decision;
      }

      const response = await accept();
      if (stale()) return 'stale';
      if (response?.status !== 'accepted') return 'denied';
      if (videos.length) {
        const queue = [];
        for (const segment of videos) {
          const item = await loadVideo(segment);
          if (stale()) return 'stale';
          if (!item) return 'unavailable';
          queue.push(item);
        }
        if (!await leave(attempt) || pending !== attempt) return 'blocked';
        play(plan, queue);
        return 'ready';
      }

      let instruction;
      const config = {
        initialWorkoutId: workouts[0].workoutId,
        onSchoolWorkoutComplete: async result => {
          if (!instruction.signal.aborted && await complete(result)) await instruction.close();
        },
      };
      return replace({ id, config }, scope => {
        instruction = scope;
        enter(plan, config.initialWorkoutId);
      });
    }),
    revoke() {
      pending = null;
      slot.revoke();
    },
  };
}
