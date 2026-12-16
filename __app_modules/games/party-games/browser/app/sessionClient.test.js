import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
import { DaysideAPI } from '@/lib/api.mjs';
import { createSession, fetchBoot, canResumeSavedSession } from "./sessionClient.js";

describe('party-games session client', () => {
  beforeEach(() => DaysideAPI.mockReset());

  it('loads an entirely mounted party-games catalog', async () => {
    DaysideAPI.mockResolvedValueOnce({ defaults: {} }).mockResolvedValueOnce({ entries: [{
      definition_id: 'quiz:s1', content_id: 's1', experience_id: 'quiz', title: 'Quiz',
      setup: 'teams', setup_profile: { kind: 'teams' }, valid: true,
    }] });
    const boot = await fetchBoot();
    expect(boot).toMatchObject({ config: { defaults: {} } });
    expect(boot.sets).toEqual([expect.objectContaining({ game: 'quiz', setId: 's1', definitionId: 'quiz:s1', setup: 'teams' })]);
    expect(DaysideAPI).toHaveBeenCalledWith('api/v1/gaming/environments/party-games/profile');
    expect(DaysideAPI).toHaveBeenCalledWith('api/v1/gaming/environments/party-games/catalog');
  });

  it('creates a session by mounted definition identity only', async () => {
    DaysideAPI.mockResolvedValueOnce({ header: { session_id: 'game:1' } });
    await createSession({ definitionId: 'quiz:s1', seats: [{ id: 'red', members: [] }], setupProfile: { kind: 'teams' } });
    expect(DaysideAPI).toHaveBeenCalledWith('api/v1/gaming/sessions', {
      definition_id: 'quiz:s1', surface_id: 'party-games', participants: [], seats: [{ id: 'red', members: [] }], setup: { seats: [{ id: 'red', members: [] }], teams: [{ id: 'red', members: [] }] },
    }, 'POST');
  });

  it('marks test sessions as history-disabled in captured setup', async () => {
    DaysideAPI.mockResolvedValueOnce({ header: { session_id: 'game:test' } });
    await createSession({ definitionId: 'charades:menu-a', historyPolicy: 'disabled' });
    expect(DaysideAPI.mock.calls[0][1].setup).toMatchObject({ history_policy: 'disabled' });
    expect(DaysideAPI.mock.calls[0][1].setup).not.toHaveProperty('charades_history_policy');
  });

  it('loads only diagnostic-prefixed sessions for a non-persistent attach', async () => {
    DaysideAPI.mockResolvedValueOnce({ defaults: {} }).mockResolvedValueOnce({ entries: [] }).mockResolvedValueOnce({ header: { session_id: 'diagnostic:one' } });
    await expect(fetchBoot({ diagnosticSessionId: 'diagnostic:one' })).resolves.toMatchObject({ diagnosticSession: { header: { session_id: 'diagnostic:one' } } });
    expect(DaysideAPI).toHaveBeenLastCalledWith('api/v1/gaming/sessions/diagnostic%3Aone');
    await expect(fetchBoot({ diagnosticSessionId: 'game:real' })).rejects.toThrow(/diagnostic: prefix/);
  });

  it('attaches an ordinary resumable session without requiring the diagnostic prefix', async () => {
    DaysideAPI.mockResolvedValueOnce({ defaults: {} }).mockResolvedValueOnce({ entries: [] }).mockResolvedValueOnce({ header: { session_id: 'game:real' } });
    await expect(fetchBoot({ sessionId: 'game:real' })).resolves.toMatchObject({ attachedSession: { header: { session_id: 'game:real' } } });
    expect(DaysideAPI).toHaveBeenLastCalledWith('api/v1/gaming/sessions/game%3Areal');
  });

  it('derives verifier policy while leaving environment candidate sourcing to the server', async () => {
    DaysideAPI.mockResolvedValueOnce({ header: { session_id: 'game:2' } });
    const teams = [{ id: 'one', members: [{ id: 'a' }] }, { id: 'two', members: [{ id: 'b' }] }];
    await createSession({ definitionId: 'drawing:family', seats: teams, config: { household_members: [{ id: 'a' }] }, hostMode: 'computer', setupProfile: { kind: 'individuals-or-teams', host_modes: ['computer'], verifier: 'opponent', candidate_source: 'household-members' } });
    expect(DaysideAPI.mock.calls[0][1].setup).toEqual({ seats: teams, teams, host: { mode: 'computer' }, verifier_id: 'b' });
  });

});

it('requires saved sessions to match current setup revision while preserving ordinary resume',()=>{
 const set={setupProfile:{setup_revision:'guest-teams-v1'}};
 expect(canResumeSavedSession({state:{set:{}}},set)).toBe(false);
 expect(canResumeSavedSession({state:{set:{party_games:{setup_revision:'guest-teams-v1'}}}},set)).toBe(true);
 expect(canResumeSavedSession({state:{}},{setupProfile:{}})).toBe(true);
});

it('restarts through the dedicated authenticated session endpoint', async () => { const { restartSession } = await import('./sessionClient.js'); await restartSession('diagnostic:one'); expect(DaysideAPI).toHaveBeenLastCalledWith('api/v1/gaming/sessions/diagnostic%3Aone/restart', {}, 'POST'); });


it('sends a named guest seat and its runtime participant identity in a fresh session', async () => {
  DaysideAPI.mockReset();
  DaysideAPI.mockResolvedValueOnce({ header: { session_id: 'game:guest' } });
  const guest = { id: 'guest:visitor', name: 'Visitor', avatar: '/api/v1/static/users/portrait', person: { kind: 'guest', id: 'visitor' } };
  const seats = [{ id: guest.id, name: guest.name, members: [guest], slot: 'slot_1' }];
  await createSession({ definitionId: 'charades:one', seats, setupProfile: { kind: 'individuals' } });
  expect(DaysideAPI.mock.calls[0][1]).toMatchObject({ participants: [guest], seats, setup: { seats } });
});

it('resumes a saved session whatever roster a definition once configured: seating is not a definition setting', () => {
 const set={launch:{autostart:true,participants:['user_a','guest:visitor']}};
 expect(canResumeSavedSession({header:{participants:[{id:'user_a'}]}},set)).toBe(true);
});
it('loads a saved session even if the current catalog is unavailable',async()=>{
 DaysideAPI.mockImplementation(path=>path.endsWith('/profile')?Promise.resolve({defaults:{}}):path.endsWith('/catalog')?Promise.reject(Error('retired catalog')):Promise.resolve({header:{session_id:'game:old',launch:{participant_launch:{schema:'participant-session-attachment/v1'}}}}));
 await expect(fetchBoot({sessionId:'game:old',allowCatalogFailure:true})).resolves.toMatchObject({sets:[],attachedSession:{header:{session_id:'game:old'}}});
});
it('treats malformed catalog rows as unavailable for an explicit attached session',async()=>{
 DaysideAPI.mockImplementation(path=>path.endsWith('/profile')?Promise.resolve({defaults:{}}):path.endsWith('/catalog')?Promise.resolve({entries:{invalid:true}}):Promise.resolve({header:{session_id:'game:old',launch:{participant_launch:{schema:'participant-session-attachment/v1'}}}}));
 await expect(fetchBoot({sessionId:'game:old'})).resolves.toMatchObject({sets:[],catalogUnavailable:true,attachedSession:{header:{session_id:'game:old'}}});
});
it('keeps a legacy explicit session catalog failure as an error',async()=>{
 DaysideAPI.mockImplementation(path=>path.endsWith('/profile')?Promise.resolve({defaults:{}}):path.endsWith('/catalog')?Promise.reject(Error('catalog unavailable')):Promise.resolve({header:{session_id:'game:legacy'}}));
 await expect(fetchBoot({sessionId:'game:legacy'})).rejects.toThrow('catalog unavailable');
});

it('sends a presentation override under the setup field the manifest names', async () => {
  DaysideAPI.mockReset();
  DaysideAPI.mockResolvedValueOnce({ header: { session_id: 'game:x' } });
  const seats = [{ id: 'learner-a', members: [{ id: 'learner-a' }] }];
  const presentation = { schema: 'per-person-test/v1', by_participant: { 'learner-a': 'reader' } };
  await createSession({ definitionId: 'game-x:one', seats, setupProfile: { kind: 'individuals' }, presentation, presentationField: 'test_presentation' });
  expect(DaysideAPI.mock.calls[0][1].setup).toEqual({ seats, test_presentation: presentation });
  DaysideAPI.mockResolvedValueOnce({ header: { session_id: 'game:plain' } });
  await createSession({ definitionId: 'game-x:one', seats, setupProfile: { kind: 'individuals' } });
  expect(DaysideAPI.mock.calls[1][1].setup).toEqual({ seats });
});


it('prints a host packet at the same URL as before', async () => { const { printHostPacket } = await import('./sessionClient.js'); await printHostPacket('game:one'); expect(DaysideAPI).toHaveBeenLastCalledWith('api/v1/gaming/sessions/game:one/host-packet/print', {}, 'POST'); });
