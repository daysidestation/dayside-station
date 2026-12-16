import { it, expect } from 'vitest';
import { PARTICIPANT_LAUNCH_ROUTES } from './participant-launch.mjs';
import { createParticipantLaunchesRouter } from '../server/api/participantLaunches.mjs';

it('publishes the launch API path for each operation', () => {
  expect(PARTICIPANT_LAUNCH_ROUTES.mount).toBe('/participant-launches');
  expect(PARTICIPANT_LAUNCH_ROUTES.path('inspect')).toBe('/api/v1/participant-launches/inspect');
  expect(PARTICIPANT_LAUNCH_ROUTES.path('complete')).toBe('/api/v1/participant-launches/complete');
  expect(() => PARTICIPANT_LAUNCH_ROUTES.path('unknown')).toThrow(/unknown/);
});

// The table and the router agree: every operation it publishes is served, and nothing more.
it('names exactly the operations the launch router serves', () => {
  const served = createParticipantLaunchesRouter({}).stack.filter((layer) => layer.route).map((layer) => layer.route.path.slice(1));
  expect([...PARTICIPANT_LAUNCH_ROUTES.operations].sort()).toEqual(served.sort());
});
