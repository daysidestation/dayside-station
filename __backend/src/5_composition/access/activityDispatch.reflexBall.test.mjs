import { describe, expect, it } from 'vitest';
import { activityBinding } from './activityDispatch.mjs';
import { policyForHttp } from './routerPolicies.mjs';

describe('Reflex Ball run routes bind to the person', () => {
  it('a saved run binds to its rider; a read binds to the caller', () => {
    const save = activityBinding('/api/v1/fitness/reflex-ball/runs', policyForHttp('POST', '/api/v1/fitness/reflex-ball/runs'));
    expect(typeof save).toBe('function');
    expect(save({ body: { record: { rider: { user_id: 'player-a' } } } })).toBe('player-a');
    const read = activityBinding('/api/v1/fitness/reflex-ball/runs/:runId', policyForHttp('GET', '/api/v1/fitness/reflex-ball/runs/:runId'));
    expect(read({ authIdentity: { membership: { storageKey: 'player-b' } } })).toBe('player-b');
  });
});
