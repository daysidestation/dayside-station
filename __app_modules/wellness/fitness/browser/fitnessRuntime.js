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
  return {
    async open(module, enter) {
      if (pending) return 'busy';
      const attempt = {};
      pending = attempt;
      try {
        return await slot.replace({ id: module.id, mode: 'fitness', params: { module, enter } });
      } finally {
        if (pending === attempt) pending = null;
      }
    },
    async leave() {
      if (pending) return false;
      const scope = slot.current();
      if (!scope) return true;
      // A child close may already be saving. Only the first caller owns the
      // resulting navigation, even when both callers see a successful close.
      const attempt = { accepted: false };
      pending = attempt;
      try {
        await scope.close(attempt);
        return attempt.accepted && pending === attempt;
      } finally {
        if (pending === attempt) pending = null;
      }
    },
    revoke() {
      pending = null;
      slot.revoke();
    },
  };
}
