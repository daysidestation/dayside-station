import { describe, expect, it } from 'vitest';
import { PARTICIPANT_LAUNCH_API, participantLaunchPath } from './participant-launch.mjs';

describe('participant launch routes', () => {
  it('are the exact API URLs', () => {
    expect(PARTICIPANT_LAUNCH_API).toBe('/api/v1/participant-launches');
    for (const op of ['inspect', 'begin', 'resume', 'describe', 'complete']) {
      expect(participantLaunchPath(op)).toBe(`/api/v1/participant-launches/${op}`);
    }
    expect(() => participantLaunchPath('other')).toThrow();
  });
});
