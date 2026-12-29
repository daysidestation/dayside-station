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
  it('shows one session reading for a claimed two-sensor bike and one meter on release', () => {
    context = fixture();
    context.equipment[0].cadence = ['sensor', 'second'];
    context.rpmDevices.push({ deviceId: 'second', cadence: 60 });
    context.fitnessSessionInstance.getEquipmentCadence = id => id === 'bike' && { rpm: 60, connected: true };
    const { container, rerender } = render(<FullscreenVitalsOverlay visible />);
    const bikes = container.querySelectorAll('.vital-rider [data-kind="bike"]');
    expect(bikes).toHaveLength(1);
    expect(bikes[0].textContent).toBe('60 RPM');
    expect(container.querySelector('.vital-rpm')).toBeNull();
    context.fitnessSessionInstance.getEquipmentRider = () => null;
    rerender(<FullscreenVitalsOverlay visible />);
    expect(container.querySelectorAll('.vital-rpm')).toHaveLength(1);
  });

  it.each([
    ['regular', false],
    ['mapped Family/Friend', true],
  ])('shows one portrait for a %s profile with two straps and keeps guests and anonymous straps', (_, isGuest) => {
    context = fixture();
    context.heartRateDevices.unshift({ deviceId: 'old', heartRate: 106, inactiveSince: 1 });
    context.heartRateDevices.push({ deviceId: 'anonymous', heartRate: 126 });
    context.getUserByDevice = id => id === 'anonymous' ? null : { id: 'owner', name: 'Owner' };
    context.participantRoster = [{ id: 'owner', isGuest, hrDeviceId: 'hr', hrDeviceIds: ['old', 'hr'] }];
    const { container, rerender } = render(<FullscreenVitalsOverlay visible />);
    expect(container.querySelectorAll('img[alt="Owner"]')).toHaveLength(1);
    expect(container.querySelectorAll('.vital-rider')).toHaveLength(2);
    expect(container.querySelector('.equipment-reading').closest('.vital-rider').textContent).toContain('91');
    context.deviceAssignments = [{ deviceId: 'old', occupantId: 'friend', occupantName: 'Friend' }];
    rerender(<FullscreenVitalsOverlay visible />);
    expect(container.querySelectorAll('.vital-rider')).toHaveLength(3);
    expect(container.querySelector('img[alt="Friend"]')).toBeTruthy();
    expect(container.querySelector('.equipment-reading').closest('.vital-rider').textContent).toContain('91');
  });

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

  it('updates the portrait and name on reassignment while the same strap still resolves to its owner', () => {
    context = fixture();
    context.participantRoster = [{ hrDeviceId: 'hr', id: 'owner', name: 'Owner' }];
    context.governanceState = { challenge: { type: 'cycle', boostContributions: { owner: 0.1, guest: 0.5 } } };
    let assignment = null;
    context.getDeviceAssignment = () => assignment;
    context.fitnessSessionInstance.getEquipmentRider = () => assignment?.occupantId || 'owner';
    const { container, rerender } = render(<FullscreenVitalsOverlay visible />);
    const portrait = () => container.querySelector('.vital-rider img');
    expect(portrait().getAttribute('src')).toBe('/static/img/users/owner');
    assignment = { occupantId: 'guest', occupantName: 'Guest Rider', metadata: { profileId: 'guest-profile' } };
    rerender(<FullscreenVitalsOverlay visible />);
    expect(portrait().getAttribute('src')).toBe('/static/img/users/guest-profile');
    expect(portrait().alt).toBe('Guest Rider');
    expect(container.querySelector('.vital-boost-badge')?.textContent).toBe('×1.5');
    expect(container.querySelector('.circular-user-avatar').getAttribute('aria-label')).toBe('Guest Rider vitals');
    expect(container.querySelectorAll('.vital-rider .equipment-reading')).toHaveLength(1);
    assignment = null;
    rerender(<FullscreenVitalsOverlay visible />);
    expect(portrait().alt).toBe('Owner');
    expect(portrait().getAttribute('src')).toBe('/static/img/users/owner');
  });

  it('stacks simultaneous guest claims, leaving jump rope separate and retaining sleeping totals', () => {
    context = fixture();
    context.activeHeartRateParticipants = [{ deviceId: 'hr', id: 'guest', profileId: 'profile', name: 'Guest Rider' }];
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
    expect(container.querySelector('img[alt="Guest Rider"]')?.getAttribute('src')).toBe('/static/img/users/profile');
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
