import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const testState = vi.hoisted(() => ({ context: null }));

vi.mock("../../context/FitnessContext.jsx", () => ({
  useFitnessContext: () => testState.context,
}));

const logged = vi.hoisted(() => []);
vi.mock('@/lib/logging/Logger.js', () => {
  const noop = () => {};
  const logger = { child: () => logger, debug: noop, info: (event, data) => logged.push({ event, data }), warn: noop, error: noop, sampled: noop };
  return { default: () => logger };
});

import FitnessUsersList from "./FitnessUsers.jsx";

const baseContext = (punchingBallActivities) => ({
  connected: true,
  fitnessDevices: new Map(),
  allDevices: [],
  activeHeartRateParticipants: [],
  rpmDevices: [],
  equipmentDevices: [],
  deviceConfiguration: { hr: {}, cadence: {} },
  equipment: [{ id: 'punching_ball', name: 'Punching Ball', type: 'punching_ball' }],
  users: [],
  hrColorMap: {},
  zones: [],
  zoneProfiles: [],
  deviceAssignments: [],
  zoneProgressIndex: new Map(),
  userCollections: { all: [] },
  deviceOwnership: {},
  pressureMatActivities: {},
  punchingBallActivities,
  getDisplayName: (deviceId) => ({ displayName: String(deviceId), source: 'fallback' }),
  fitnessSessionInstance: { getEquipmentUser: () => null },
});

afterEach(() => vi.restoreAllMocks());

const ball = (overrides = {}) => ({
  equipmentId: 'punching_ball', connected: true, linkState: 'connected', active: true, seenThisSession: true,
  lastSeenAt: Date.now(), lastPunchAt: Date.now(), sessionPunches: 42, punchesPerMinute: 18,
  lastForce: 603, peakForce: 671, users: {}, ...overrides,
});

describe('FitnessUsers punching-ball composition', () => {
  it('pins the ball card from its first punch, named from equipment config', async () => {
    testState.context = baseContext({ punching_ball: ball() });
    render(<FitnessUsersList />);
    await waitFor(() => {
      expect(screen.getByLabelText(/punching ball: 42 punches, 18 punches per minute/i)).toBeTruthy();
    });
    expect(logged.find((e) => e.event === 'fitness.punching_ball.card')?.data).toMatchObject({ equipmentId: 'punching_ball', state: 'shown' });
  });

  it('keeps a sleeping ball on screen with its last numbers', async () => {
    testState.context = baseContext({ punching_ball: ball({ connected: false, linkState: 'asleep', active: false, punchesPerMinute: 0 }) });
    render(<FitnessUsersList />);
    await waitFor(() => {
      expect(screen.getByLabelText(/42 punches.*Asleep/i)).toBeTruthy();
    });
  });

  it('does not mount the ball card before the first punch of the session', async () => {
    testState.context = baseContext({ punching_ball: ball({ seenThisSession: false, sessionPunches: 0 }) });
    render(<FitnessUsersList />);
    await waitFor(() => {
      expect(screen.queryByLabelText(/punching ball:/i)).toBeNull();
      expect(screen.getByText('Ready for Users')).toBeTruthy();
    });
  });
});
