import { describe, expect, it, vi } from 'vitest';
import { GamingApplication } from "./GamingApplication.mjs";

const mounted = {
  definition: {
    rule_module: { id: 'rules', version: 3 },
    experience: { id: 'experience', version: 2 },
  },
  hash: 'a'.repeat(64),
  artifacts: {},
};
const manifest = {
  schema_version: 2, id: 'experience', version: 2, hash: 'b'.repeat(64),
  surfaces: [{ id: 'piano', presenter: 'primary-presenter', authority_modes: ['remote'], inputs: ['midi'] }],
  theme: { id: 'mounted-theme' }, result_schema: 'gaming-result/v1',
};

function fixture({ resumedState = {}, resumedView = null, dispatchedView = null, closedState = null, manifestOverride = {}, definitionOverride = {}, partyGamesCatalog = null, clueHistory = null, logger = null } = {}) {
  const coordinator = {
    create: vi.fn(async (request) => ({ header: { session_id: 'session:1', ruleset: request.ruleset }, definition: {} })),
    resume: vi.fn(async () => resumedView || ({ state: resumedState })),
    dispatch: vi.fn(async () => dispatchedView), close: vi.fn(async () => ({
      header: { session_id: 'session:1', status: 'complete', revision: 3, experience: { id: 'experience' } },
      state: closedState || { winner_id: 'red', scores: { red: 10, blue: 5 } },
    })),
  };
  const definitions = { getCurrent: vi.fn(async () => structuredClone({ ...mounted, ...definitionOverride })) };
  const resolvedManifest = { ...manifest, ...manifestOverride };
  const manifestStore = { get: vi.fn((id, version) => id === resolvedManifest.id && version === resolvedManifest.version ? resolvedManifest : null), list: () => [resolvedManifest] };
  const drawingCheckpoints = { get: vi.fn(async () => ({ strokes: [] })), put: vi.fn(async (_id, value) => value), delete: vi.fn(async () => true) };
  return { application: new GamingApplication({ coordinator, definitions, manifestStore, drawingCheckpoints, partyGamesCatalog, clueHistory, logger }), coordinator, drawingCheckpoints };
}

describe('GamingApplication mounted launch authority', () => {
  it('returns a safe launch descriptor without authored rules or content', async () => {
    const { application } = fixture();
    await expect(application.getLaunchDescriptor('definition:one')).resolves.toEqual({
      definition_id: 'definition:one', definition_hash: mounted.hash,
      ruleset: { id: 'rules', version: 3 },
      experience: { id: 'experience', version: 2 },
      surface: manifest.surfaces[0], authority_mode: 'remote', presenter_id: 'primary-presenter',
      theme: { id: 'mounted-theme' }, input_profile: null, lifecycle_capabilities: [], renderer_embeddings: [], result_schema: 'gaming-result/v1',
    });
  });

  it('derives ruleset and experience from mounted artifacts instead of request claims', async () => {
    const { application, coordinator } = fixture();
    await application.createSession({
      definitionId: 'definition:one', ruleset: { id: 'spoofed', version: 99 },
      experience: { id: 'spoofed', version: 99 }, participants: [], viewer: { role: 'host' }, surfaceId: 'piano',
    });
    expect(coordinator.create).toHaveBeenCalledWith(expect.objectContaining({
      ruleset: { id: 'rules', version: 3 },
      experience: { id: 'experience', version: 2, manifest_hash: manifest.hash },
      launch: { surface_id: 'piano', authority_mode: 'remote' },
    }));
  });

  // An invented experience with history: what it gets comes only from its declared capabilities.
  const HISTORY = {
    history_policy: { legacy_setup_field: 'old_history_policy' },
    clue_history: { setup_field: 'played_ids' },
  };
  const historyFixture = (options = {}) => fixture({ manifestOverride: { id: 'experience-c', capabilities: HISTORY }, ...options });
  const definitionOf = (id) => ({ definition: { ...mounted.definition, experience: { id, version: 2 } } });

  it('captures clue history in deterministic session setup for an experience that declares it', async () => {
    const clueHistory = { list: vi.fn(async () => [{ clue_id: 'rabbit' }, { clue_id: 'duck' }]) };
    const { application, coordinator } = historyFixture({ clueHistory, definitionOverride: definitionOf('experience-c') });
    await application.createSession({
      definitionId: 'game-c:set', participants: [], viewer: { role: 'host' }, surfaceId: 'piano',
    });
    expect(clueHistory.list).toHaveBeenCalledWith('game-c:set');
    expect(coordinator.create).toHaveBeenCalledWith(expect.objectContaining({
      setup: expect.objectContaining({ played_ids: ['rabbit', 'duck'] }),
    }));
  });

  it('does not read history for an explicitly history-disabled session', async () => {
    const clueHistory = { list: vi.fn(async () => [{ clue_id: 'rabbit' }]) };
    const { application, coordinator } = historyFixture({ clueHistory, definitionOverride: definitionOf('experience-c') });
    await application.createSession({
      definitionId: 'game-c:set', participants: [], viewer: { role: 'host' }, surfaceId: 'piano',
      setup: { old_history_policy: 'disabled', played_ids: ['spoofed'] },
    });
    expect(clueHistory.list).not.toHaveBeenCalled();
    expect(coordinator.create.mock.calls[0][0].setup).toEqual({ history_policy: 'disabled', old_history_policy: 'disabled' });
  });

  it('reads the generic history_policy and journals both names for one week', async () => {
    const clueHistory = { list: vi.fn(async () => [{ clue_id: 'rabbit' }]) };
    const { application, coordinator } = historyFixture({ clueHistory, definitionOverride: definitionOf('experience-c') });
    await application.createSession({
      definitionId: 'game-c:set', participants: [], viewer: { role: 'host' }, surfaceId: 'piano',
      setup: { history_policy: 'disabled' },
    });
    expect(clueHistory.list).not.toHaveBeenCalled();
    expect(coordinator.create.mock.calls[0][0].setup).toEqual({ history_policy: 'disabled', old_history_policy: 'disabled' });
  });

  it('refuses two history policy names that disagree', async () => {
    const { application } = historyFixture({ definitionOverride: definitionOf('experience-c') });
    await expect(application.createSession({
      definitionId: 'game-c:set', participants: [], viewer: { role: 'host' }, surfaceId: 'piano',
      setup: { history_policy: 'disabled', old_history_policy: 'recorded' },
    })).rejects.toMatchObject({ code: 'invalid_session_setup' });
  });

  it('refuses a history policy from an experience that declares none, and reads no history for it', async () => {
    const clueHistory = { list: vi.fn(async () => [{ clue_id: 'rabbit' }]) };
    const { application, coordinator } = fixture({ clueHistory });
    await expect(application.createSession({
      definitionId: 'definition:one', participants: [], viewer: { role: 'host' }, surfaceId: 'piano',
      setup: { history_policy: 'disabled' },
    })).rejects.toMatchObject({ code: 'invalid_session_setup' });
    await application.createSession({
      definitionId: 'definition:one', participants: [], viewer: { role: 'host' }, surfaceId: 'piano',
    });
    expect(clueHistory.list).not.toHaveBeenCalled();
    expect(coordinator.create.mock.calls[0][0].setup).toEqual({});
  });

  it('records a committed casual turn exactly once through an idempotent key', async () => {
    const clueHistory = { list: vi.fn(), append: vi.fn(async (_definitionId, entry) => entry) };
    const dispatchedView = {
      header: {
        session_id: 'session:1', revision: 3, status: 'active', experience: { id: 'experience-c', version: 2 },
        ruleset: { id: 'activity-party' }, artifacts: { rules_definition: { id: 'game-c:set' } },
      },
      state: {
        competition: false, challenge_index: 0, clue_index: 0, clue_presentation: 'image',
        challenge: { id: 'rabbit' },
      },
      events: [{ recorded_at: '2026-09-20T12:00:00.000Z', event: { type: 'challenge.finished', clue_id: 'rabbit', challenge_index: 0, clue_index: 0, presentation: 'image' } }],
    };
    const { application } = historyFixture({ clueHistory, dispatchedView });
    const envelope = { command: { type: 'challenge.finish' } };
    await application.dispatch('session:1', envelope, { role: 'host' });
    await application.dispatch('session:1', envelope, { role: 'host' });
    expect(clueHistory.append).toHaveBeenCalledTimes(2);
    expect(clueHistory.append).toHaveBeenLastCalledWith('game-c:set', {
      key: 'session:1:0:0', clue_id: 'rabbit', session_id: 'session:1',
      challenge_index: 0, clue_index: 0, presentation: 'image',
      played_at: '2026-09-20T12:00:00.000Z',
    });
  });

  it('uses committed event identity when a delayed duplicate returns later state', async () => {
    const clueHistory = { append: vi.fn(async (_definitionId, entry) => entry) };
    const dispatchedView = {
      header: { session_id: 'session:1', revision: 8, status: 'active', experience: { id: 'experience-c', version: 2 }, artifacts: { rules_definition: { id: 'game-c:set' } } },
      state: { competition: false, challenge_index: 1, clue_index: 0, clue_presentation: 'text', challenge: { id: 'unplayed-next-clue' } },
      events: [{ recorded_at: '2026-09-20T12:00:00.000Z', event: {
        type: 'challenge.finished', clue_id: 'rabbit', challenge_index: 0, clue_index: 0, presentation: 'image',
      } }],
    };
    const { application } = historyFixture({ clueHistory, dispatchedView });
    await application.dispatch('session:1', { command: { type: 'challenge.finish' } }, { role: 'host' });
    expect(clueHistory.append).toHaveBeenCalledWith('game-c:set', {
      key: 'session:1:0:0', clue_id: 'rabbit', session_id: 'session:1',
      challenge_index: 0, clue_index: 0, presentation: 'image',
      played_at: '2026-09-20T12:00:00.000Z',
    });
  });

  it('does not record rewind, non-casual, or commits of an experience without clue history', async () => {
    const clueHistory = { append: vi.fn() };
    const dispatchedView = {
      header: { session_id: 'session:1', revision: 2, status: 'active', experience: { id: 'experience-c', version: 2 }, ruleset: { id: 'activity-party' }, artifacts: { rules_definition: { id: 'game-c:set' } } },
      state: { competition: false, challenge_index: 0, clue_index: 0, challenge: { id: 'rabbit' } },
      events: [{ recorded_at: '2026-09-20T12:00:00.000Z', event: { type: 'challenge.rewound' } }],
    };
    const { application, coordinator } = historyFixture({ clueHistory, dispatchedView });
    await application.dispatch('session:1', { command: { type: 'challenge.rewind' } }, { role: 'host' });
    coordinator.dispatch.mockResolvedValueOnce({ ...dispatchedView, state: { ...dispatchedView.state, competition: true }, events: [{ recorded_at: '2026-09-20T12:01:00.000Z', event: { type: 'challenge.finished', clue_id: 'rabbit' } }] });
    await application.dispatch('session:1', { command: { type: 'challenge.finish' } }, { role: 'host' });
    coordinator.dispatch.mockResolvedValueOnce({ ...dispatchedView, header: { ...dispatchedView.header, experience: { id: 'dice', version: 1 } }, events: [{ recorded_at: '2026-09-20T12:02:00.000Z', event: { type: 'challenge.finished', clue_id: 'rabbit' } }] });
    await application.dispatch('session:1', { command: { type: 'challenge.finish' } }, { role: 'host' });
    expect(clueHistory.append).not.toHaveBeenCalled();
  });

  it('answers a committed turn with its result even when recording the clue fails, and warns', async () => {
    const lines = [];
    const logger = { info: () => {}, warn: (event, data) => lines.push({ event, data }) };
    const clueHistory = { append: vi.fn(async () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); }) };
    const dispatchedView = {
      header: { session_id: 'session:1', revision: 4, status: 'active', experience: { id: 'experience-c', version: 2 }, artifacts: { rules_definition: { id: 'game-c:set' } } },
      state: { competition: false },
      events: [{ recorded_at: '2026-09-20T12:00:00.000Z', event: { type: 'challenge.finished', clue_id: 'rabbit', challenge_index: 0, clue_index: 0 } }],
    };
    const { application } = historyFixture({ clueHistory, dispatchedView, logger });
    await expect(application.dispatch('session:1', { command: { type: 'challenge.finish' } }, { role: 'host' })).resolves.toMatchObject({ header: { revision: 4 } });
    // A manifest folder the store cannot read (one malformed file) after the commit: still the committed result.
    application.manifestStore.get = () => { throw new Error('Gaming capabilities are invalid: other.yml'); };
    await expect(application.dispatch('session:1', { command: { type: 'challenge.finish' } }, { role: 'host' })).resolves.toMatchObject({ header: { revision: 4 } });
    // A short stack: the message line and a few frames, not the whole trace.
    for (const line of lines) expect(line.data.stack.split('\n').length).toBeLessThanOrEqual(6);
    expect(lines).toEqual([
      { event: 'party-games.clue_history.record_failed', data: { sessionId: 'session:1', definitionId: 'game-c:set', revision: 4, name: 'Error', code: 'ENOSPC', message: 'disk full', stack: expect.any(String) } },
      { event: 'party-games.clue_history.record_failed', data: { sessionId: 'session:1', definitionId: 'game-c:set', revision: 4, name: 'Error', code: null, message: 'Gaming capabilities are invalid: other.yml', stack: expect.any(String) } },
    ]);
  });

  describe('a manifest written before capabilities (name fallback, one week)', () => {
    const logging = () => {
      const lines = [];
      return { lines, logger: { info: (event, data) => lines.push({ event, data }), warn: (event, data) => lines.push({ event, data }) } };
    };

    it('still gets the history behaviour by its name, and logs the fallback once per manifest', async () => {
      const { lines, logger } = logging();
      const clueHistory = { list: vi.fn(async () => [{ clue_id: 'rabbit' }]), append: vi.fn(async (_id, entry) => entry) };
      const { application, coordinator } = fixture({
        clueHistory, logger, manifestOverride: { id: 'charades' }, definitionOverride: definitionOf('charades'),
        dispatchedView: {
          header: { session_id: 'session:1', revision: 3, status: 'active', experience: { id: 'charades', version: 2 }, artifacts: { rules_definition: { id: 'charades:set' } } },
          state: { competition: false },
          events: [{ recorded_at: '2026-09-20T12:00:00.000Z', event: { type: 'challenge.finished', clue_id: 'rabbit', challenge_index: 0, clue_index: 0 } }],
        },
      });
      await application.createSession({ definitionId: 'charades:set', participants: [], viewer: { role: 'host' }, surfaceId: 'piano' });
      expect(coordinator.create.mock.calls[0][0].setup).toEqual({ charades_history_ids: ['rabbit'] });
      await application.createSession({
        definitionId: 'charades:set', participants: [], viewer: { role: 'host' }, surfaceId: 'piano', setup: { history_policy: 'disabled' },
      });
      expect(coordinator.create.mock.calls[1][0].setup).toEqual({ history_policy: 'disabled', charades_history_policy: 'disabled' });
      await application.dispatch('session:1', { command: { type: 'challenge.finish' } }, { role: 'host' });
      expect(clueHistory.append).toHaveBeenCalledWith('charades:set', expect.objectContaining({ clue_id: 'rabbit' }));
      expect(lines).toEqual([{ event: 'party-games.capability.name_fallback', data: { experienceId: 'charades', version: 2 } }]);
    });

    it('still gets the setup versions by its name', async () => {
      const { lines, logger } = logging();
      const { application, coordinator } = fixture({ logger, manifestOverride: { id: 'jeopardy' }, definitionOverride: definitionOf('jeopardy') });
      await application.createSession({ definitionId: 'jeopardy:set', participants: [], viewer: { role: 'host' }, surfaceId: 'piano' });
      expect(coordinator.create.mock.calls[0][0].setup).toEqual({ jeopardy_flow_version: 2, jeopardy_input_version: 1 });
      expect(lines.map((line) => line.event)).toEqual(['party-games.capability.name_fallback']);
    });

    it('a manifest that declares capabilities is never read by its name', async () => {
      const { lines, logger } = logging();
      const clueHistory = { list: vi.fn(async () => [{ clue_id: 'rabbit' }]) };
      const { application, coordinator } = fixture({ clueHistory, logger, manifestOverride: { id: 'charades', capabilities: {} }, definitionOverride: definitionOf('charades') });
      await application.createSession({ definitionId: 'charades:set', participants: [], viewer: { role: 'host' }, surfaceId: 'piano' });
      expect(clueHistory.list).not.toHaveBeenCalled();
      expect(coordinator.create.mock.calls[0][0].setup).toEqual({});
      expect(lines).toEqual([]);
    });
  });

  it('requires a surface for portable experiences and enforces its authority policy', async () => {
    const surfaces = [
      ...manifest.surfaces,
      { id: 'school', presenter: 'lesson-presenter', authority_modes: ['checkpointed-local'], inputs: ['keyboard'] },
    ];
    const { application } = fixture({ manifestOverride: { surfaces } });
    await expect(application.getLaunchDescriptor('definition:one')).rejects.toMatchObject({ code: 'surface_required' });
    await expect(application.getLaunchDescriptor('definition:one', { surfaceId: 'living-room' })).rejects.toMatchObject({ code: 'surface_incompatible' });
    await expect(application.getLaunchDescriptor('definition:one', { surfaceId: 'school', authorityMode: 'remote' })).rejects.toMatchObject({ code: 'authority_incompatible' });
    await expect(application.getLaunchDescriptor('definition:one', { surfaceId: 'school' })).resolves.toMatchObject({ authority_mode: 'checkpointed-local', presenter_id: 'lesson-presenter' });
  });

  it('validates host policy and sources household candidates from the environment', async () => {
    const partyGamesCatalog = { getConfig: () => ({ household_members: [{ id: 'member-1' }] }) };
    const { application, coordinator } = fixture({
      partyGamesCatalog,
      manifestOverride: { setup: { kind: 'none', host_modes: ['computer'], verifier: 'opponent', candidate_source: 'household-members' } },
    });
    await expect(application.createSession({ definitionId: 'definition:one', setup: { host: { mode: 'ai-assisted' } }, viewer: { role: 'host' } }))
      .rejects.toMatchObject({ code: 'invalid_session_setup' });
    await expect(application.createSession({ definitionId: 'definition:one', setup: { host: { mode: 'computer' } }, viewer: { role: 'host' } }))
      .rejects.toMatchObject({ code: 'invalid_session_setup' });
    await application.createSession({ definitionId: 'definition:one', setup: { host: { mode: 'computer' }, verifier_id: 'member-1', candidates: [{ id: 'spoofed' }] }, viewer: { role: 'host' } });
    expect(coordinator.create).toHaveBeenLastCalledWith(expect.objectContaining({
      setup: expect.objectContaining({ candidates: [{ id: 'member-1' }] }),
    }));
  });

  it('fails closed when mounted setup requirements are not satisfied', async () => {
    const { application } = fixture({ manifestOverride: { setup: { kind: 'teams' } } });
    await expect(application.createSession({ definitionId: 'definition:one', seats: [], viewer: { role: 'host' } }))
      .rejects.toMatchObject({ code: 'invalid_session_setup' });
    await expect(application.createSession({ definitionId: 'definition:one', seats: [{ id: 'same' }, { id: 'same' }], viewer: { role: 'host' } }))
      .rejects.toMatchObject({ code: 'invalid_session_setup' });
  });

  it('enforces participant self-only session creation outside HTTP', async () => {
    const { application } = fixture();
    await expect(application.createSession({ definitionId: 'definition:one', participants: [] }))
      .rejects.toMatchObject({ code: 'authorization_denied' });
    await expect(application.createSession({
      definitionId: 'definition:one', participants: [{ id: 'other' }],
      viewer: { role: 'participant', participant_id: 'self' },
    })).rejects.toMatchObject({ code: 'authorization_denied' });
  });

  it('limits drawing writes to the active drawing performer', async () => {
    const resumedState = {
      phase: 'performing', challenge: { activity: 'draw' }, performer_id: 'team-one',
      performers: [{ id: 'team-one', members: [{ id: 'artist' }] }],
    };
    const { application, drawingCheckpoints } = fixture({ resumedState });
    await application.putDrawingCheckpoint('session:1', { strokes: [] }, { role: 'participant', participant_id: 'artist' });
    expect(drawingCheckpoints.put).toHaveBeenCalledOnce();
    await expect(application.putDrawingCheckpoint('session:1', { strokes: [] }, { role: 'participant', participant_id: 'observer' })).rejects.toMatchObject({ code: 'authorization_denied' });
    await expect(application.putDrawingCheckpoint('session:1', { strokes: [] }, { role: 'host' })).resolves.toEqual({ strokes: [] });
  });

  it('returns the normalized cross-surface result envelope when a session closes', async () => {
    const { application } = fixture();
    await expect(application.closeSession('session:1', { reason: 'experience_complete' })).resolves.toMatchObject({
      result: {
        schema: 'gaming-result/v1', experience_id: 'experience', status: 'completed',
        outcome: { kind: 'win', winner_ids: ['red'] },
        scores: [{ subject_id: 'red', value: 10 }, { subject_id: 'blue', value: 5 }],
      },
    });
  });

  it('returns the normalized result when a completed session resumes', async () => {
    const resumedView = {
      header: { session_id: 'session:1', status: 'complete', revision: 4, experience: { id: 'experience' } },
      state: { winner_id: 'blue', scores: { red: 10, blue: 20 } },
    };
    const { application } = fixture({ resumedView });
    await expect(application.resumeSession('session:1', { role: 'host' })).resolves.toMatchObject({
      result: { schema: 'gaming-result/v1', outcome: { kind: 'win', winner_ids: ['blue'] } },
    });
  });

  it('returns neutral scoreless results for closed casual sessions', async () => {
    const { application } = fixture({ closedState: { competition: false, winner_id: 'red', scores: { red: 99 } } });
    await expect(application.closeSession('session:1', { reason: 'experience_complete' })).resolves.toMatchObject({
      result: { status: 'completed', outcome: { kind: 'completed' }, scores: [] },
    });
  });

  it('returns neutral scoreless results when completed casual sessions resume', async () => {
    const resumedView = {
      header: { session_id: 'session:1', status: 'complete', revision: 4, experience: { id: 'experience' } },
      state: { competition: false, winner_id: 'blue', scores: { blue: 20 } },
    };
    const { application } = fixture({ resumedView });
    await expect(application.resumeSession('session:1', { role: 'host' })).resolves.toMatchObject({
      result: { status: 'completed', outcome: { kind: 'completed' }, scores: [] },
    });
  });
});

it('rejects a malformed or incomplete presentation at session setup, by the manifest\'s capability', async () => {
 const capabilities = { per_participant_presentation: { setup_field: 'picks', schema: 'picks/v1', modes: ['plain', 'spoken'] } };
 const { application } = fixture({ manifestOverride: { id: 'experience-d', capabilities, setup: { kind: 'individuals-or-teams' } }, definitionOverride: { definition: { ...mounted.definition, experience: { id: 'experience-d', version: 2 } } } });
 await expect(application.createSession({ definitionId: 'game-d:set', seats: [{ id: 'a' }], viewer: { role: 'host' }, surfaceId: 'piano', setup: { picks: { schema: 'picks/v1', by_participant: { other: 'spoken' } } } }))
  .rejects.toMatchObject({ code: 'invalid_session_setup', message: expect.stringMatching(/presentation/i) });
});

 it('uses frozen inputs for reserved creation and initiates the effect only once', async () => {
  const definition = {rule_module:{id:'rules',version:3},experience:{id:'experience',version:2}};
  const definitions = {getPinned:vi.fn(async()=>definition),getCurrent:vi.fn()};
  const view = {header:{session_id:'reserved:1'},definition};
  const coordinator = {createReserved:vi.fn().mockResolvedValueOnce({view,created:true}).mockResolvedValueOnce({view,created:false})};
  const effects = {afterCreate:vi.fn(async()=>{})};
  const app = new GamingApplication({coordinator,definitions,effects,manifestStore:{get:vi.fn()}});
  const args = {sessionId:'reserved:1',seed:4,pinnedArtifacts:{hash:mounted.hash,artifacts:{rules_definition:{id:'d',hash:mounted.hash}},manifest, surface:manifest.surfaces[0]},participants:[],seats:[],setup:{saved:true},creationKey:'secret',viewer:{role:'host'}};
  await app.createReserved(args); await app.createReserved(args);
  expect(effects.afterCreate).toHaveBeenCalledOnce();
  expect(definitions.getCurrent).not.toHaveBeenCalled();
  expect(coordinator.createReserved.mock.calls[0][0].reservation).toMatchObject({setup:{saved:true},pinnedDefinition:{definition},experience:{manifest_hash:manifest.hash}});
 });

it('uses read-only coordinator inspection for saved-session discovery', async () => {
 const {application,coordinator}=fixture();
 coordinator.inspect=vi.fn(async()=>({state:{status:'active'}}));
 await application.inspectSession('saved',{role:'host'});
 expect(coordinator.inspect).toHaveBeenCalledWith('saved',{role:'host'});
 expect(coordinator.resume).not.toHaveBeenCalled();
});
