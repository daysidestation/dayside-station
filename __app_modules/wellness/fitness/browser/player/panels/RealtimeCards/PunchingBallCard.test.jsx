import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PunchingBallCard, forceScale } from "./PunchingBallCard.jsx";
import { getCardComponent } from "./index.js";

vi.mock('@/lib/logging/Logger.js', () => {
  const noop = () => {};
  const logger = { child: () => logger, debug: noop, info: noop, warn: noop, error: noop, sampled: noop };
  return { default: () => logger };
});

const snapshot = {
  equipmentId: 'ball', connected: true, linkState: 'connected', active: true, seenThisSession: true,
  lastSeenAt: Date.now(), lastPunchAt: Date.now(), sessionPunches: 42, punchesPerMinute: 18,
  lastForce: 603, peakForce: 671, avgForce: 410, currentCombo: 0, longestCombo: 3,
};

describe('PunchingBallCard', () => {
  it('shows punches, punches per minute, peak and the last force on a bar', () => {
    const { container } = render(<PunchingBallCard equipment={{ id: 'ball', name: 'Punching Ball' }} snapshot={snapshot} assignedUserId="user_2" />);
    expect(screen.getByText('42')).toBeTruthy();
    expect(screen.getByText('18')).toBeTruthy();
    expect(screen.getByText('671')).toBeTruthy();
    expect(screen.getByText('603')).toBeTruthy();
    expect(screen.getByText('Punching')).toBeTruthy();
    const fill = container.querySelector('.punching-ball-card__force-fill');
    expect(fill.style.width).toBe(`${(603 / 1000) * 100}%`);
  });

  it('a sleeping ball is calm: last values stay, the state reads Asleep', () => {
    const { container } = render(<PunchingBallCard equipment={{ name: 'Ball' }} assignedUserId="user_2" snapshot={{ ...snapshot, connected: false, linkState: 'asleep', active: false, punchesPerMinute: 0 }} />);
    expect(screen.getByText('Asleep')).toBeTruthy();
    expect(screen.getByText('42')).toBeTruthy();
    expect(screen.getByText('603')).toBeTruthy();
    expect(container.querySelector('.punching-ball-card--asleep')).toBeTruthy();
  });

  it('assigns a rider from the card picker', () => {
    const onAssign = vi.fn();
    render(<PunchingBallCard equipment={{ name: 'Ball' }} snapshot={snapshot} people={[{ label: 'Working out now', people: [{ id: 'user_2', name: 'User_2' }] }]} onAssign={onAssign} />);
    expect(screen.getByText("Who's punching?")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/42 punches/i));
    expect(screen.getByRole('dialog', { name: 'Who is punching?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /user_2/i }));
    expect(onAssign).toHaveBeenCalledWith('user_2');
  });

  it('the second row is the rider prompt or the force bar, never both', () => {
    const { container, rerender } = render(<PunchingBallCard equipment={{ name: 'Ball' }} snapshot={snapshot} />);
    expect(screen.getByText("Who's punching?")).toBeTruthy();
    expect(container.querySelector('.punching-ball-card__force')).toBeNull();
    expect(container.querySelector('svg[data-glyph="punching-ball"]')).toBeTruthy();
    rerender(<PunchingBallCard equipment={{ name: 'Ball' }} snapshot={snapshot} assignedUserId="user_2" />);
    expect(screen.queryByText("Who's punching?")).toBeNull();
    expect(container.querySelector('.punching-ball-card__force')).toBeTruthy();
  });

  it('is not a registry card: it needs a session snapshot, which only the roster panel has', () => {
    expect(getCardComponent('punching_ball')).toBeNull();
  });

  it('scales the force bar to at least 1000 and to the peak in 250 steps beyond', () => {
    expect(forceScale(null)).toBe(1000);
    expect(forceScale(671)).toBe(1000);
    expect(forceScale(1010)).toBe(1250);
  });
});
