import { describe, it, expect } from 'vitest';
import { flowReducer, initialFlowState } from "./flowReducer.js";

const CONFIG = { defaults: { timer_seconds: 12, mute: false }, team_presets: [], buzzers: [], sounds: { pack: 'classic' } };
const SETS = [{ id: 's1', title: 'Set One', valid: true }];
const TEAMS = [{ id: 'team_1', name: 'Kids', color: '#e6b325', slot: null, members: [] }];

function boot() {
  return flowReducer(initialFlowState, { type: 'BOOT_LOADED', config: CONFIG, sets: SETS });
}

describe('flowReducer', () => {
  it('starts loading, lands on set-picker after boot with no active session', () => {
    expect(initialFlowState.phase).toBe('loading');
    const s = boot();
    expect(s.phase).toBe('set-picker');
    expect(s.sets).toHaveLength(1);
  });

  it('opens a valid requested game directly from a screen deep link', () => {
    const charades = {
      id: 'charades:family',
      game: 'charades',
      setId: 'family',
      definitionId: 'charades:family',
      presenter_id: 'charades-stage',
      setup: 'individuals-or-teams',
      setupProfile: { kind: 'individuals-or-teams' },
      valid: true,
    };
    const state = flowReducer(initialFlowState, {
      type: 'BOOT_LOADED',
      config: CONFIG,
      sets: [charades],
      requestedGame: 'charades',
    });

    expect(state).toMatchObject({
      phase: 'team-setup',
      game: 'charades',
      setId: 'family',
      definitionId: 'charades:family',
      presenterId: 'charades-stage',
    });
  });

  it('falls back to the game picker for an unknown deep link', () => {
    const state = flowReducer(initialFlowState, {
      type: 'BOOT_LOADED', config: CONFIG, sets: SETS, requestedGame: 'misspelled-game',
    });
    expect(state.phase).toBe('set-picker');
  });

  it('attaches an ephemeral diagnostic session directly to the mounted presenter', () => {
    const charades = {
      id: 'charades:family', game: 'charades', setId: 'family', definitionId: 'charades:family',
      presenter_id: 'charades-stage', setup: 'individuals-or-teams', setupProfile: { kind: 'individuals-or-teams' }, valid: true,
    };
    const diagnosticSession = {
      header: { session_id: 'diagnostic:one', seats: TEAMS },
      state: { phase: 'performing', host: { mode: 'human' } },
      diagnostic: { ephemeral: true, definition_id: 'charades:family', presenter_id: 'charades-stage' },
    };
    const state = flowReducer(initialFlowState, { type: 'BOOT_LOADED', config: CONFIG, sets: [charades], diagnosticSession });
    expect(state).toMatchObject({ phase: 'playing', sessionId: 'diagnostic:one', presenterId: 'charades-stage', seats: TEAMS, hostMode: 'human' });
  });

  it('walks the happy path: set → teams → bind → session → playing → results → again', () => {
    let s = boot();
    s = flowReducer(s, { type: 'PICK_SET', setId: 's1', setup: 'teams', input_profile: { gamepad: 'host-and-buzzer' } });
    expect(s.phase).toBe('team-setup');
    s = flowReducer(s, { type: 'PLAYERS_CONFIRMED', seats: TEAMS });
    expect(s.phase).toBe('buzzer-bind');
    expect(s.seats).toEqual(TEAMS);
    s = flowReducer(s, { type: 'BIND_DONE', bindings: { slot_3: 'team_1' } });
    expect(s.phase).toBe('playing');
    expect(s.buzzerBindings).toEqual({ slot_3: 'team_1' });
    s = flowReducer(s, { type: 'SESSION_CREATED', sessionId: 'gs_1' });
    expect(s.sessionId).toBe('gs_1');
    expect(s.phase).toBe('playing');
    const result = { schema: 'gaming-result/v1', status: 'completed' };
    s = flowReducer(s, { type: 'GAME_FINISHED', result });
    expect(s.phase).toBe('results');
    expect(s.result).toBe(result);
    s = flowReducer(s, { type: 'PLAY_AGAIN' });
    expect(s.phase).toBe('set-picker');
    expect(s.sessionId).toBe(null);
    expect(s.seats).toEqual(TEAMS); // players are kept for the next game
  });

  it('skips buzzer binding for configured-player experiences without a buzzer input profile', () => {
    let s = boot();
    s = flowReducer(s, { type: 'PICK_SET', setId: 'activity', setup: 'individuals-or-teams', input_profile: { gamepad: 'host-and-activity' } });
    s = flowReducer(s, { type: 'PLAYERS_CONFIRMED', seats: TEAMS });
    expect(s).toMatchObject({ phase: 'playing', seats: TEAMS });
  });

  it('resumes a completed ordinary session into normalized results', () => {
    const mounted = { id: 'quiz:night', game: 'quiz', setId: 'night', definitionId: 'quiz:night', presenter_id: 'quiz-board', setup: 'teams', valid: true };
    const result = { schema: 'gaming-result/v1', status: 'completed', scores: [] };
    const attachedSession = { header: { session_id: 'game:one', status: 'complete', experience: { id: 'quiz' }, seats: TEAMS }, state: {}, result };
    const state = flowReducer(initialFlowState, { type: 'BOOT_LOADED', config: CONFIG, sets: [mounted], attachedSession });
    expect(state).toMatchObject({ phase: 'results', sessionId: 'game:one', seats: TEAMS, result });
  });

  it('BOOT_FAILED records the error', () => {
    const s = flowReducer(initialFlowState, { type: 'BOOT_FAILED', error: 'boom' });
    expect(s.error).toBe('boom');
  });
});

it('selects the exact definition and carries casual competition mode', () => {
  const sets = ['other','family'].map(id => ({ valid:true, game:'charades', definitionId:`charades:${id}`, setId:id, setup:'individuals', competition:false }));
  const state = flowReducer(initialFlowState, {type:'BOOT_LOADED', sets, config:CONFIG, requestedDefinition:'charades:family'});
  expect(state).toMatchObject({phase:'team-setup',definitionId:'charades:family',competition:false});
});

it('resumes the requested definition and authoritative casual mode among multiple game variants', () => {
 const sets = ['other','family'].map(id => ({valid:true,game:'charades',definitionId:`charades:${id}`,setup:'individuals',competition:true}));
 const attachedSession={header:{session_id:'saved',experience:{id:'charades'},seats:[]},state:{competition:false}};
 const state=flowReducer(initialFlowState,{type:'BOOT_LOADED',sets,config:CONFIG,requestedDefinition:'charades:family',attachedSession});
 expect(state).toMatchObject({definitionId:'charades:family',competition:false,sessionId:'saved'});
});


it('a definition that asks to autostart opens its lobby: a game outside an agenda picks its players there', () => {
  const set = { valid: true, game: 'game-x', definitionId: 'game-x:one', setup: 'individuals', launch: { autostart: true, participants: ['parent-1'] } };
  const config = { household_members: [{ id: 'parent-1', name: 'Parent 1' }] };
  const state = flowReducer(initialFlowState, { type: 'BOOT_LOADED', config, sets: [set], requestedDefinition: set.definitionId, launch: { autostart: true, participants: ['parent-1'] } });
  expect(state).toMatchObject({ phase: 'team-setup', definitionId: 'game-x:one', seats: [] });
  const picked = flowReducer(boot(), { type: 'PICK_SET', setId: 'one', game: 'game-x', definitionId: 'game-x:one', setup: 'individuals', launch: { autostart: true, participants: ['parent-1'] } });
  expect(picked.phase).toBe('team-setup');
});
it('fails closed for an unsupported frozen experience version',()=>{
 const session={header:{session_id:'game:old',experience:{id:'charades',version:99},artifacts:{rules_definition:{id:'charades:old'}},launch:{participant_launch:{schema:'participant-session-attachment/v1'}},seats:[]},definition:{experience:{id:'charades',version:99}},state:{}};
 const state=flowReducer(initialFlowState,{type:'BOOT_LOADED',config:CONFIG,sets:[{valid:true,definitionId:'charades:old',game:'charades',presenter_id:'charades-stage'}],attachedSession:session,requestedDefinition:'charades:old'});
 expect(state.error).toMatch(/not mounted/i);expect(state.sessionId).toBeNull();expect(state.phase).toBe('loading');
});

// An invented experience entry switches each shell branch the reducer owns.
const INVENTED = {
  'presenter-x': { games: ['game-x'], frozenExperiences: ['game-x:3'], shell: { layout: 'board', bindsOwnBuzzers: true } },
  'presenter-y': { shell: { layout: 'stage' } },
};

it('an experience that binds its own buzzers skips the shell bind step; another does not', () => {
  const base = flowReducer(initialFlowState, { type: 'BOOT_LOADED', config: CONFIG, sets: SETS, experiences: INVENTED });
  const own = flowReducer(base, { type: 'PICK_SET', setId: 'x', presenterId: 'presenter-x', setup: 'teams', input_profile: { gamepad: 'host-and-buzzer' } });
  expect(flowReducer(own, { type: 'PLAYERS_CONFIRMED', seats: TEAMS }).phase).toBe('playing');
  const shell = flowReducer(base, { type: 'PICK_SET', setId: 'y', presenterId: 'presenter-y', setup: 'teams', input_profile: { gamepad: 'host-and-buzzer' } });
  expect(flowReducer(shell, { type: 'PLAYERS_CONFIRMED', seats: TEAMS }).phase).toBe('buzzer-bind');
});

it('a frozen launch mounts the presenter its manifest declares for that experience version', () => {
  const session = { header: { session_id: 'game:frozen', experience: { id: 'game-x', version: 3 }, artifacts: { rules_definition: { id: 'game-x:one' }, content_pack: { id: 'pack' } }, launch: { participant_launch: { schema: 'participant-session-attachment/v1' } }, seats: TEAMS }, definition: { experience: { id: 'game-x', version: 3 }, competition: false }, state: {} };
  const state = flowReducer(initialFlowState, { type: 'BOOT_LOADED', config: CONFIG, sets: [], attachedSession: session, experiences: INVENTED });
  expect(state).toMatchObject({ phase: 'playing', presenterId: 'presenter-x', sessionId: 'game:frozen' });
  const unknown = flowReducer(initialFlowState, { type: 'BOOT_LOADED', config: CONFIG, sets: [], attachedSession: session, experiences: { 'presenter-y': INVENTED['presenter-y'] } });
  expect(unknown.error).toMatch(/not mounted/i);
});

it('lobby clue modes ride with the confirmed players and survive into a reset', () => {
  let s = flowReducer(boot(), { type: 'PICK_SET', setId: 'one', definitionId: 'game-x:one', setup: 'individuals' });
  s = flowReducer(s, { type: 'PLAYERS_CONFIRMED', seats: TEAMS, presentation: { team_1: 'image' } });
  expect(s).toMatchObject({ phase: 'playing', seatPresentation: { team_1: 'image' } });
  expect(flowReducer(s, { type: 'PLAY_AGAIN' }).seatPresentation).toBeNull();
});
