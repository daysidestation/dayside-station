import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock DaysideAPI BEFORE importing FitnessSession.
const mockDaysideAPI = vi.fn();
vi.mock("../../../../../../frontend/src/lib/api.mjs", () => ({
  DaysideAPI: mockDaysideAPI
}));

const { FitnessSession } = await import("./FitnessSession.js");

describe('FitnessSession._checkResumable', () => {
  beforeEach(() => {
    mockDaysideAPI.mockReset();
  });

  it('calls DaysideAPI as a function (not DaysideAPI.get)', async () => {
    mockDaysideAPI.mockResolvedValue({ resumable: false });

    const session = new FitnessSession();
    const result = await session._checkResumable('plex:606203');

    // The bug being fixed: code currently calls DaysideAPI.get(url), which
    // throws TypeError because DaysideAPI is a function, not an object.
    // Expectation: the function form is called exactly once with the right URL.
    expect(mockDaysideAPI).toHaveBeenCalledTimes(1);
    expect(mockDaysideAPI).toHaveBeenCalledWith(
      expect.stringContaining('api/v1/fitness/resumable?contentId=plex%3A606203')
    );
    expect(result).toEqual({ resumable: false });
  });

  it('short-circuits when contentId is empty', async () => {
    const session = new FitnessSession();
    const result = await session._checkResumable('');
    expect(result).toEqual({ resumable: false });
    expect(mockDaysideAPI).not.toHaveBeenCalled();
  });

  it('swallows errors and returns { resumable: false }', async () => {
    mockDaysideAPI.mockRejectedValue(new Error('Network down'));
    const session = new FitnessSession();
    const result = await session._checkResumable('plex:606203');
    expect(result).toEqual({ resumable: false });
  });
});
