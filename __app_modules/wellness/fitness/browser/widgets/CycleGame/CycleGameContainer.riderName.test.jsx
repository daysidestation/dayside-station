import { describe, it, expect, vi } from 'vitest';
import { render, act } from '@testing-library/react';

const logSpy = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }));
vi.mock('@/lib/logging/Logger.js', () => ({ default: () => ({ child: () => logSpy }) }));

const labelled = vi.fn((name) => name);
vi.mock('../../context/FitnessContext.jsx', () => ({
  useFitnessContext: () => ({
    equipment: [{ id: 'bike_a', name: 'Bike A', cadence: 1, wheel_circumference_m: 2.1 }],
    configuredUsers: [], zones: [], cycleGameConfig: { staging_buffer_ms: 0 },
    fitnessSessionInstance: { getEquipmentRider: () => 'user_9', getEquipmentCadence: () => ({ rpm: 0, connected: true }) },
    getUserVitals: () => null,
    getUserByName: () => null,
    // The context's own resolver: it takes a device id and answers an object.
    getDisplayName: (id) => ({ displayName: id, source: 'fallback' }),
    getDisplayLabel: labelled,
    setGovernanceSuspended: vi.fn(),
  }),
}));

let home = null;
vi.mock('./CycleGameHome.jsx', () => ({ default: (props) => { home = props; return null; } }));

import CycleGameContainer from './CycleGameContainer.jsx';

describe('CycleGameContainer — a rider nobody has a profile for', () => {
  it('is named by their id, as text', () => {
    global.fetch = vi.fn(() => Promise.resolve({ ok: false, status: 404 }));
    act(() => { render(<CycleGameContainer />); });
    expect(home).toBeTruthy();
    expect(labelled).toHaveBeenCalled();
    expect(labelled.mock.calls.every(([name]) => name === 'user_9')).toBe(true);
  });
});
