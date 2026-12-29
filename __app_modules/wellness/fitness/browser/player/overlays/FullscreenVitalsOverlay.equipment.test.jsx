import React from 'react';
import { render } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import FullscreenVitalsOverlay from './FullscreenVitalsOverlay.jsx';

let context;
vi.mock('../../context/FitnessContext.jsx', () => ({ useFitnessContext: () => context }));
vi.mock('@/lib/api.mjs', () => ({ DaysideMediaPath: path => path }));

function fixture() {
  return {
    heartRateDevices: [{ deviceId: 'hr', heartRate: 91, connectionState: 'connected' }],
    getUserByDevice: () => ({ id: 'owner', name: 'Owner' }),
    rpmDevices: [{ deviceId: 'sensor', cadence: 82 }],
    equipment: [{ id: 'bike', cadence: 'sensor', name: 'Blue bike' }],
    fitnessSessionInstance: { getEquipmentRider: () => 'owner' },
  };
}

describe('fullscreen rider equipment', () => {
  it('moves the bike on a claim-only render without duplicating the portrait', () => {
    context = fixture();
    let claim = 'owner';
    context.fitnessSessionInstance.getEquipmentRider = () => claim;
    const { container, rerender } = render(<FullscreenVitalsOverlay visible />);
    expect(container.querySelectorAll('.circular-user-avatar')).toHaveLength(1);
    expect(container.querySelector('.vital-rpm')).toBeNull();
    expect(container.querySelector('.equipment-reading').textContent).toMatch(/82\s*RPM/);
    expect(container.querySelector('.vital-rider').textContent).toContain('Blue bike 82 RPM');
    claim = 'absent';
    rerender(<FullscreenVitalsOverlay visible />);
    expect(container.querySelector('.equipment-reading')).toBeNull();
    expect(container.querySelectorAll('.vital-rpm')).toHaveLength(1);
  });

  it('stacks simultaneous guest claims, leaving jump rope separate and retaining sleeping totals', () => {
    context = fixture();
    context.activeHeartRateParticipants = [{ deviceId: 'hr', id: 'guest', profileId: 'profile' }];
    context.deviceAssignments = [{ deviceId: 'hr', occupantId: 'guest' }];
    context.rpmDevices.push({ type: 'jumprope', deviceId: 'rope', cadence: 25 });
    context.pressureMatActivities = { mat: {
      equipmentId: 'mat', seenThisSession: true, lastActivityAt: Date.now(), stepsPerMinute: 112,
    } };
    context.punchingBallActivities = { ball: {
      equipmentId: 'ball', seenThisSession: true, active: false, linkState: 'asleep', sessionPunches: 373,
    } };
    context.fitnessSessionInstance = { getEquipmentRider: () => 'profile', getEquipmentUser: () => 'guest' };
    const { container, rerender } = render(<FullscreenVitalsOverlay visible />);
    const pills = () => [...container.querySelectorAll('.equipment-reading')].map(el => el.textContent);
    expect(pills()).toEqual(['82 RPM', '112 SPM', '373 punches']);
    expect(container.querySelectorAll('.vital-rpm')).toHaveLength(1);
    expect(container.querySelector('.step-mat-tile')).toBeNull();
    expect(container.querySelector('.vital-rider').textContent).toContain('Punching Ball 373 punches');
    context.fitnessSessionInstance.getEquipmentUser = () => null;
    rerender(<FullscreenVitalsOverlay visible />);
    expect(pills()).toEqual(['82 RPM']);
    expect(container.querySelector('.step-mat-tile [data-glyph="step-mat"]')).toBeTruthy();
    expect(container.querySelector('.step-mat-tile [data-glyph="punching-ball"]')).toBeTruthy();
  });
});
