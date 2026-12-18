/**
 * The punching ball in fullscreen: the same square equipment tile as the step
 * mat, with punches/min, punches and peak, and the ball glyph when no rider
 * was picked. A sleeping ball keeps its tile and numbers.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockContext = vi.fn();
vi.mock("../../context/FitnessContext.jsx", () => ({ useFitnessContext: () => mockContext() }));
vi.mock('@/lib/api.mjs', () => ({ DaysideMediaPath: (path) => path }));

import FullscreenVitalsOverlay from "./FullscreenVitalsOverlay.jsx";

const ballSnapshot = (overrides = {}) => ({
  equipmentId: 'ball', linkState: 'connected', connected: true, active: true, seenThisSession: true,
  sessionPunches: 42, punchesPerMinute: 18, lastForce: 603, peakForce: 671, users: {}, ...overrides,
});

const contextWith = (snapshots, rider = null) => ({
  heartRateDevices: [], rpmDevices: [],
  equipment: [{ id: 'ball', name: 'Punching Ball', type: 'punching_ball' }],
  pressureMatActivities: {},
  punchingBallActivities: snapshots,
  fitnessSessionInstance: { getEquipmentUser: () => rider },
});

describe('FullscreenVitalsOverlay — punching ball', () => {
  beforeEach(() => mockContext.mockReset());

  it('renders a ball tile with punches/min, punches and peak, drawing the ball glyph', () => {
    mockContext.mockReturnValue(contextWith({ ball: ballSnapshot() }));
    const { container } = render(<FullscreenVitalsOverlay visible />);
    expect(screen.getByText('18')).toBeTruthy();
    expect(screen.getByText('PPM')).toBeTruthy();
    expect(screen.getByText('42')).toBeTruthy();
    expect(screen.getByText('671')).toBeTruthy();
    expect(screen.getByText('punches')).toBeTruthy();
    expect(screen.getByText('peak')).toBeTruthy();
    expect(container.querySelector('svg[data-glyph="punching-ball"]')).toBeTruthy();
  });

  it('keeps a sleeping ball on screen with its numbers', () => {
    mockContext.mockReturnValue(contextWith({ ball: ballSnapshot({ linkState: 'asleep', connected: false, active: false, punchesPerMinute: 0 }) }));
    render(<FullscreenVitalsOverlay visible />);
    expect(screen.getByText('42')).toBeTruthy();
  });

  it('omits a ball not punched this session, and shows the picked rider', () => {
    mockContext.mockReturnValue(contextWith({ ball: ballSnapshot({ seenThisSession: false }) }));
    const { container, unmount } = render(<FullscreenVitalsOverlay visible />);
    expect(container.querySelector('.fullscreen-vitals-overlay')).toBeNull();
    unmount();
    mockContext.mockReturnValue(contextWith({ ball: ballSnapshot() }, 'rider_a'));
    const again = render(<FullscreenVitalsOverlay visible />);
    expect(again.container.querySelector('.step-mat-tile__avatar').getAttribute('src')).toBe('/static/img/users/rider_a');
  });
});
