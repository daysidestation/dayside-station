import { act, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import React from 'react';
vi.mock("../../../../../frontend/src/services/WebSocketService.js", () => ({ wsService: { subscribe: () => () => {}, onStatusChange: () => () => {} } }));
vi.mock("../../../../../frontend/src/lib/logging/Logger.js", () => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), sampled: vi.fn() };
  logger.child = () => logger;
  return { default: () => logger, getLogger: () => logger };
});
vi.mock('../player/usePlaybackBudget.js', () => ({
  usePlaybackBudget: () => ({ blocked: false, status: 'inactive', remainingMs: 0, grantOverride: () => false }),
}));
import { FitnessProvider, useFitnessContext } from "./FitnessContext.jsx";

const config = { users: { primary: [] }, plex: {}, sensors: {} };

// Reward episodes are governed by the claimer alone; the engine learns who the
// claimer is from the media setGovernanceMedia hands it.
describe('FitnessContext.setGovernanceMedia carries the reward claim', () => {
  const setup = () => {
    let context;
    function Probe() { context = useFitnessContext(); return null; }
    render(<FitnessProvider fitnessConfiguration={config}><Probe /></FitnessProvider>);
    return () => context;
  };

  it.each([
    [{ childId: 'child-a' }, { childId: 'child-a' }],
    [{ childId: 'child-a', extra: 'dropped' }, { childId: 'child-a' }],
    [{ childId: '' }, null],
    [{ childId: 42 }, null],
    [{}, null],
    [null, null],
    [undefined, null],
  ])('reward %j -> %j', async (reward, expected) => {
    const ctx = setup();
    await act(async () => ctx().setGovernanceMedia({ id: 'ep-1', labels: [], type: 'Episode', reward }));
    const media = ctx().fitnessSessionInstance.governanceEngine.media;
    expect(media).toEqual({ id: 'ep-1', labels: [], type: 'episode', reward: expected });
  });
});
