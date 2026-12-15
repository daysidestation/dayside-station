import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
import { DaysideAPI } from '@/lib/api.mjs';
import { fetchExperienceContent, fetchSession, finishSession, sendRuleCommand } from "./sessionClient.js";

describe('gaming session client', () => {
  beforeEach(() => DaysideAPI.mockReset());

  it('commits commands against the current authoritative revision', async () => {
    DaysideAPI
      .mockResolvedValueOnce({ header: { revision: 7 } })
      .mockResolvedValueOnce({ state: { phase: 'next' } });

    await sendRuleCommand('game:1', { type: 'advance' }, { actorId: 'player:1' });

    expect(DaysideAPI).toHaveBeenNthCalledWith(1, 'api/v1/gaming/sessions/game:1');
    expect(DaysideAPI).toHaveBeenNthCalledWith(2, 'api/v1/gaming/sessions/game:1/commands', expect.objectContaining({
      actor_id: 'player:1',
      expected_revision: 7,
      command: { type: 'advance' },
    }), 'POST');
  });

  it('loads authored content independently of an environment', async () => {
    await fetchExperienceContent('dice', 'standard');
    expect(DaysideAPI).toHaveBeenCalledWith('api/v1/gaming/experiences/dice/content/standard');
  });

  it('forwards the shared read signal to a session GET', async () => {
    const controller = new AbortController();
    await fetchSession('game:1', { signal: controller.signal });
    expect(DaysideAPI).toHaveBeenCalledWith('api/v1/gaming/sessions/game:1', {}, 'GET', { signal: controller.signal });
  });

  it('closes through the canonical endpoint', async () => {
    await finishSession('game:1');
    expect(DaysideAPI).toHaveBeenCalledWith('api/v1/gaming/sessions/game:1/close', { reason: 'experience_complete' }, 'POST');
  });
});
