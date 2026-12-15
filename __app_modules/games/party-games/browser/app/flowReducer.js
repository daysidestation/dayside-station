import { frozenPresenter, shellFor } from "./experienceShell.js";

// Outer shell flow: loading → set-picker → team-setup → buzzer-bind → playing
// → results. Game-agnostic — knows nothing about
// what happens inside 'playing' (the mounted game owns that). What differs per
// experience comes from its manifest entry (`experiences`, see
// experienceRegistry.js), never from its name.

export const initialFlowState = {
  phase: 'loading',
  config: null,
  sets: [],
  competition: true,
  game: null,
  setId: null,
  definitionId: null,
  setupProfile: { kind: 'none' },
  theme: null,
  inputProfile: null,
  lifecycleCapabilities: [],
  presenterId: null,
  hostMode: 'human',
  seats: [],
  seatPresentation: null,
  experiences: {},
  buzzerBindings: null,
  sessionId: null,
  result: null,
  error: null,
};

function selectSet(state, set) {
  return {
    ...state,
    phase: set.setup === 'none' ? 'playing' : 'team-setup',
    competition: set.competition !== false,
    game: set.game,
    setId: set.setId,
    definitionId: set.definitionId,
    presenterId: set.presenter_id,
    setupProfile: set.setupProfile || { kind: set.setup || 'none' },
    theme: set.theme || null,
    inputProfile: set.input_profile || set.inputProfile || null,
    lifecycleCapabilities: set.lifecycle_capabilities || set.lifecycleCapabilities || [],
    result: null,
  };
}

// A frozen launch mounts only the presenter whose manifest names that exact
// experience version: a retired catalog cannot choose a presenter.
function attachSession(state, sets, session, requestedDefinition) {
  const diagnosticDefinitionId = session?.diagnostic?.definition_id || requestedDefinition;
  const experienceId = session?.header?.experience?.id;
  const frozen = session?.header?.launch?.participant_launch;
  const ref = session?.header?.experience;
  const declared = session?.definition?.experience;
  const presenter = ref && declared && ref.id === declared.id && ref.version === declared.version
    ? frozenPresenter(state.experiences, ref) : null;
  const mounted = frozen && presenter ? {
    game:ref.id, setId:session.header.artifacts?.content_pack?.id || null,
    definitionId:session.header.artifacts?.rules_definition?.id,
    presenter_id:presenter, setup:'none', competition:session.definition.competition,
  } : !frozen && sets.find((set) => set.valid && (
    diagnosticDefinitionId ? set.definitionId === diagnosticDefinitionId : set.game === experienceId
  ));
  if (!mounted) {
    const identity = diagnosticDefinitionId || experienceId || 'missing';
    return { ...state, phase: frozen ? 'loading' : 'set-picker', error: `Session experience is not mounted: ${identity}` };
  }
  return {
    ...selectSet(state, mounted),
    competition: session.state?.competition ?? mounted.competition ?? true,
    phase: session?.header?.status === 'complete' && session.result ? 'results' : 'playing',
    seats: session.header?.seats || [],
    sessionId: session.header?.session_id || null,
    hostMode: session.state?.host?.mode || state.hostMode,
    result: session.result || null,
    error: null,
  };
}

function needsBuzzerBinding(state) {
  return !shellFor(state.experiences, { presenterId: state.presenterId }).bindsOwnBuzzers && state.inputProfile?.gamepad === 'host-and-buzzer';
}

export function flowReducer(state, action) {
  switch (action.type) {
    case 'BOOT_LOADED': {
      const next = { ...state, config: action.config, sets: action.sets, experiences: action.experiences ?? state.experiences, error: null };
      const requestedSet = action.sets.find((set) => set.valid && (action.requestedDefinition
        ? set.definitionId === action.requestedDefinition
        : action.requestedGame && set.game === action.requestedGame));
      if (action.resetSetup) {
        const mounted = action.sets.find(set => set.valid && set.definitionId === action.resetSetup.definitionId);
        if (!mounted) return { ...next, phase: 'loading', error: 'Reset game is no longer available' };
        return { ...selectSet(next, mounted), phase: 'playing', ...action.resetSetup, sessionId: null, result: null, error: null };
      }
      if (action.attachedSession || action.diagnosticSession) return attachSession(next, action.sets, action.attachedSession || action.diagnosticSession, action.requestedDefinition);
      // A requested game opens its lobby: players are picked there (or come seated in a launch).
      if (requestedSet) return selectSet(next, requestedSet);
      return { ...next, phase: 'set-picker' };
    }
    case 'SESSION_RESTARTING':
      return { ...state, phase: 'loading', sessionId: null, result: null, buzzerBindings: null, error: null };
    case 'BOOT_FAILED':
      return { ...state, error: action.error };
    case 'PICK_SET':
      return selectSet(state, { ...action, presenter_id: action.presenterId });
    case 'PLAYERS_CONFIRMED':
    case 'TEAMS_CONFIRMED': {
      const seats = action.seats || action.teams || [];
      return { ...state, phase: needsBuzzerBinding(state) ? 'buzzer-bind' : 'playing', seats, seatPresentation: action.presentation ?? null };
    }
    case 'SET_HOST_MODE':
      return { ...state, hostMode: action.hostMode };
    case 'BIND_DONE':
      return { ...state, phase: 'playing', buzzerBindings: action.bindings || null };
    case 'SESSION_CREATED':
      return { ...state, sessionId: action.sessionId };
    case 'GAME_FINISHED':
      return { ...state, phase: 'results', result: action.result || null };
    case 'PLAY_AGAIN':
      return { ...state, phase: 'set-picker', game: null, setId: null, definitionId: null, presenterId: null, setupProfile: { kind: 'none' }, theme: null, inputProfile: null, lifecycleCapabilities: [], seatPresentation: null, buzzerBindings: null, sessionId: null, result: null };
    default:
      return state;
  }
}
