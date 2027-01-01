import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const testState = vi.hoisted(() => ({ context: null }));

vi.mock("../../context/FitnessContext.jsx", () => ({
  useFitnessContext: () => testState.context,
}));

vi.mock('@/lib/logging/Logger.js', () => {
  const noop = () => {};
  const logger = { child: () => logger, debug: noop, info: noop, warn: noop, error: noop, sampled: noop };
  return { default: () => logger };
});

vi.mock('@mantine/core', () => ({ Badge: ({ children }) => <span>{children}</span> }));

import { STEP_MAT_CARD_IDLE_MS } from '../../hooks/fitness/PressureMatActivityTracker.js';
import FitnessUsersList from "./FitnessUsers.jsx";

const riders = (n) => Array.from({ length: n }, (_, i) => ({ deviceId: String(200 + i), type: 'heart_rate', heartRate: 120 + i, isActive: true, lastSeen: Date.now() }));
const context = (devs) => ({
  connected: true, fitnessDevices: new Map(), allDevices: devs, activeHeartRateParticipants: devs,
  rpmDevices: [], equipmentDevices: [], deviceConfiguration: { hr: {}, cadence: {} }, equipment: [], users: [],
  hrColorMap: {}, zones: [], zoneProfiles: [], deviceAssignments: [], zoneProgressIndex: new Map(),
  userCollections: { all: [] }, deviceOwnership: {}, pressureMatActivities: {},
  getUserByDevice: () => null, getDisplayName: (id) => ({ displayName: `Rider ${id}`, source: 'profile' }),
  fitnessSessionInstance: { getEquipmentUser: () => null },
});

function setup({ mixed = false, count = 1 } = {}) {
  const people = riders(count).map((device, i) => ({ ...device, id: 'p' + i, profileId: 'u' + i, name: 'Person ' + i }));
  const claims = { bike: 'u0', mat: 'p0', ball: 'p0' };
  const getClaim = id => claims[id] || null;
  const ctx = testState.context = {
    ...context(people),
    equipment: [{ id: 'bike', name: 'Blue Bike', cadence: '40' }],
    rpmDevices: [{ deviceId: '40', type: 'cadence', cadence: 82 }],
    pressureMatActivities: { mat: { equipmentId: 'mat', seenThisSession: true, engaged: true,
      lastActivityAt: Date.now(), stepsPerMinute: 112, sessionSteps: 38, sessionStomps: 7 } },
    punchingBallActivities: { ball: { equipmentId: 'ball', seenThisSession: true, linkState: 'asleep',
      sessionPunches: 373, punchesPerMinute: 24, peakForce: 603 } },
    fitnessSessionInstance: { getEquipmentUser: getClaim, getEquipmentRider: id => id === 'bike' ? getClaim(id) : null },
    assignEquipmentUser: vi.fn((id, who) => { claims[id] = who; }),
    disengagePressureMat: vi.fn(),
  };
  if (mixed) ctx.rpmDevices.push({ deviceId: '41', type: 'cadence', cadence: 60 });
  const hrPicker = vi.fn();
  const view = () => <FitnessUsersList onRequestGuestAssignment={hrPicker} />;
  const { container, rerender } = render(view());
  return { container, refresh: () => rerender(view()), claims, ctx, hrPicker };
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Equipment in rider cards', () => {
  it('shows one session reading for a claimed two-sensor bike and one meter on release', () => {
    const { container, ctx, refresh, claims } = setup({ mixed: true });
    ctx.equipment = [{ ...ctx.equipment[0], cadence: [40, 41] }];
    ctx.fitnessSessionInstance.getEquipmentCadence = id => id === 'bike' && { rpm: 60, connected: true };
    refresh();
    const bikes = container.querySelectorAll('.device-wrapper [data-kind="bike"]');
    expect(bikes).toHaveLength(1);
    expect(bikes[0].textContent).toContain('60 RPM');
    expect(container.querySelector('.rpm-device-item')).toBeNull();
    claims.bike = null;
    refresh();
    expect(container.querySelectorAll('.rpm-device-item')).toHaveLength(1);
    expect(container.querySelector('.rpm-device-name').textContent).toBe('Blue Bike');
  });

  it('leaves just the unclaimed bike pinned in a mixed roster', () => {
    const { container } = setup({ mixed: true });
    expect(container.querySelectorAll('.rpm-device-item')).toHaveLength(1);
    expect(container.querySelector('.fitness-devices-pinned').textContent).toContain('41');
    expect(container.querySelectorAll('.device-wrapper .equipment-reading')).toHaveLength(3);
  });

  it('shows all readings with one portrait and removes the empty pinned section', () => {
    const { container } = setup();
    expect(container.querySelectorAll('.heart-rate')).toHaveLength(1);
    expect(container.querySelectorAll('.device-wrapper .equipment-reading')).toHaveLength(3);
    expect(container.querySelector('.fitness-devices-pinned')).toBeNull();
    const rider = container.querySelector('.device-wrapper');
    expect(rider.querySelectorAll('img')).toHaveLength(1);
    expect(rider.querySelector('.heart-rate .equipment-reading')).toBeNull();
    for (const text of ['Blue Bike', '82', '112', '38', '7', 'Asleep', '373', '24', '603']) {
      expect(rider.textContent).toContain(text);
    }
    fireEvent.click(screen.getByRole('button', { name: /Punching Ball/i }));
    expect(screen.getByRole('dialog', { name: /who is punching/i })).toBeTruthy();
  });

  it('moves on a keyboard pick, then unassigns on touch without changing HR', () => {
    const { container, ctx, refresh, hrPicker } = setup({ count: 2 });
    const ball = () => screen.getByRole('button', { name: /Punching Ball/i });
    ball().focus();
    fireEvent.keyDown(ball(), { key: 'Enter' });
    // DOM emulation omits a focused native button's default Enter click.
    expect(document.activeElement).toBe(ball());
    expect(ball().tagName).toBe('BUTTON');
    fireEvent.click(ball(), { detail: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'Person 1' }));
    refresh();
    expect(document.activeElement).toBe(ball());
    expect(ctx.assignEquipmentUser).toHaveBeenCalledWith('ball', 'p1');
    expect(container.querySelectorAll('.device-wrapper')[1].textContent).toContain('373');
    fireEvent.pointerDown(ball(), { pointerType: 'touch' });
    fireEvent.pointerUp(ball(), { pointerType: 'touch' });
    fireEvent.click(ball());
    fireEvent.click(screen.getByText(/^Take .* off$/));
    refresh();
    expect(document.activeElement).toBe(ball());
    expect(container.querySelector('.fitness-devices-pinned .punching-ball-card')).toBeTruthy();
    expect(hrPicker).not.toHaveBeenCalled();
  });

  it('restores focus when a standalone mat moves to its rider', () => {
    const { claims, refresh } = setup();
    claims.mat = null;
    refresh();
    const mat = () => screen.getByRole('button', { name: /Step Mat/i });
    mat().focus();
    fireEvent.keyDown(mat(), { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Person 0' }));
    refresh();
    expect(mat().closest('.rider-equipment')).toBeTruthy();
    expect(document.activeElement).toBe(mat());
  });

  it('returns readings to standalone controls when a guest replaces their rider', () => {
    const { ctx, claims, refresh, container } = setup();
    ctx.deviceAssignments = [{ deviceId: '200', metadata: { profileId: 'guest_200' } }];
    refresh();
    expect(container.querySelector('.rider-equipment')).toBeNull();
    expect(container.querySelector('.fitness-devices-pinned .rpm-device-item')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Step Mat/i }));
    fireEvent.click(screen.getByText('Cancel'));
    claims.mat = 'guest_200';
    refresh();
    expect(container.querySelector('.device-wrapper .equipment-reading').textContent).toContain('112');
  });

  it('preserves hold to release on the compact mat', () => {
    vi.useFakeTimers();
    const { container, ctx, hrPicker } = setup();
    vi.stubGlobal('confirm', vi.fn(() => true));
    const mat = container.querySelector('.device-wrapper button[aria-label*="Step Mat"]');
    fireEvent.pointerDown(mat, { pointerType: 'touch' });
    act(() => vi.advanceTimersByTime(701));
    fireEvent.pointerUp(mat);
    fireEvent.click(mat);
    expect(ctx.disengagePressureMat).toHaveBeenCalledWith('mat');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(hrPicker).not.toHaveBeenCalled();
  });

  it('drops an idle mat while retaining sleeping ball totals without another packet', () => {
    const { ctx, refresh, container } = setup();
    vi.spyOn(Date, 'now').mockReturnValue(ctx.pressureMatActivities.mat.lastActivityAt + STEP_MAT_CARD_IDLE_MS + 1);
    ctx.timelineTimebase = { tickCount: 1 };
    refresh();
    expect(screen.queryByRole('button', { name: /step mat/i })).toBeNull();
    expect(container.querySelector('.device-wrapper').textContent).toContain('373');
  });

  it('observes new pins and restores the equipment scale after the last footer leaves', () => {
    const observe = vi.fn();
    vi.stubGlobal('ResizeObserver', class { observe = observe; disconnect() {} });
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(480);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120);
    const { claims, container, refresh } = setup({ mixed: true, count: 3 });
    const pinned = container.querySelector('.fitness-devices-pinned');
    expect(Number(pinned.style.zoom)).toBeCloseTo(0.8);
    claims.bike = claims.ball = claims.mat = null;
    observe.mockClear();
    refresh();
    expect(observe).toHaveBeenCalledWith(pinned);
    expect(Number(pinned.style.zoom)).toBe(1);
    expect(container.querySelector('.rider-equipment')).toBeNull();
  });

  it('takes somebody off a bike from their own card, and puts somebody else on from the pinned row', () => {
    const { container, ctx, refresh, hrPicker } = setup({ count: 2 });
    fireEvent.click(screen.getByRole('button', { name: 'Blue Bike: Person 0, 82 RPM. Tap to change' }));
    fireEvent.click(screen.getByRole('button', { name: 'Take Person 0 off' }));
    expect(ctx.assignEquipmentUser).toHaveBeenLastCalledWith('bike', null);
    refresh();
    fireEvent.click(screen.getByRole('button', { name: 'Blue Bike: Nobody, 82 RPM. Tap to choose' }));
    fireEvent.click(screen.getByRole('button', { name: 'Person 1' }));
    expect(ctx.assignEquipmentUser).toHaveBeenLastCalledWith('bike', 'p1');
    refresh();
    expect(container.querySelector('.rpm-device-item')).toBeNull();
    expect(screen.getByRole('button', { name: /Blue Bike: Person 1/ })).toBeTruthy();
    expect(hrPicker).not.toHaveBeenCalled();
  });

  it('puts a person with no strap on the jump rope', () => {
    const { ctx, refresh } = setup();
    ctx.equipment.push({ id: 'rope', name: 'Jump Rope', type: 'jumprope', ble: '12:34' });
    ctx.rpmDevices = [...ctx.rpmDevices, { deviceId: '12:34', type: 'jumprope', cadence: 0 }];
    ctx.equipment = [...ctx.equipment];
    ctx.usersConfigRaw = { primary: [{ id: 'rider_z', name: 'Rider Z' }] };
    refresh();
    fireEvent.click(screen.getByRole('button', { name: /^Jump Rope: Nobody/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Rider Z' }));
    expect(ctx.assignEquipmentUser).toHaveBeenCalledExactlyOnceWith('rope', 'rider_z');
  });

  it('keeps keyboard focus on a bike that moves to another card, before the context updates', () => {
    setup({ count: 2 });
    const bike = screen.getByRole('button', { name: /^Blue Bike: Person 0/ });
    bike.focus();
    fireEvent.click(bike);
    fireEvent.click(screen.getByRole('button', { name: 'Person 1' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Blue Bike: Person 1/ }));
  });
});
