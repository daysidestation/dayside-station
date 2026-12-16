import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
vi.mock('./GovernanceAudioPlayer.jsx', () => ({ default: () => null }));
import GovernanceStateOverlay from './GovernanceStateOverlay.jsx';
import { resolveGovernanceDisplay } from '../../hooks/useGovernanceDisplay.js';

// A rider missing two rules was listed once per rule, so the lock screen
// showed the same kid twice (garage, 2026-12-15). Each rider is listed once,
// under the highest zone he still needs: reaching it covers the lower rules.
const zoneMeta = { map: Object.fromEntries(['cool', 'active', 'warm', 'hot'].map((id, rank) => [id, { id, name: id[0].toUpperCase() + id.slice(1), rank }])) };
const map = new Map([
  ['a', { displayName: 'Rider A', heartRate: 111, zoneId: 'active', targetHeartRate: 160 }],
  ['b', { displayName: 'Rider B', heartRate: 95, zoneId: 'cool', targetHeartRate: 110 }],
]);
const hot = (missingUsers) => ({ id: 'hot', zone: 'hot', zoneLabel: 'Hot', actualCount: 0, requiredCount: 1, satisfied: false, missingUsers, metUsers: [] });
const active = (missingUsers) => ({ id: 'active', zone: 'active', zoneLabel: 'Active', actualCount: 0, requiredCount: missingUsers.length, satisfied: false, missingUsers, metUsers: [] });
const resolve = (requirements, status = 'locked') => resolveGovernanceDisplay({
  isGoverned: true, status, videoLocked: status === 'locked', activeUserCount: 2, requirements,
  deadline: Date.now() + 30000, gracePeriodTotal: 30,
}, map, zoneMeta);
const names = (container, selector) => [...container.querySelectorAll(selector)].map((el) => el.textContent);

describe('GovernanceStateOverlay — each rider listed once', () => {
  it('lists a rider missing Hot and Active once, under Hot', () => {
    const { container } = render(<GovernanceStateOverlay display={resolve([active(['a']), hot(['a'])])} />);
    expect(names(container, '.governance-lock__chip-name')).toEqual(['Rider A']);
    expect(names(container, '.governance-lock__summary-main')).toEqual(['0 of 1 in Hot', '0 of 1 in Active']);
    const sections = container.querySelectorAll('.governance-lock__section');
    expect(sections[0].querySelector('.governance-lock__pill--target').textContent).toBe('Hot');
    expect(sections[1].textContent).toContain('Rider A, listed above');
    expect(container.textContent).not.toContain('Collecting participant vitals');
  });

  it('keeps riders who miss only the lower rule in its section', () => {
    const { container } = render(<GovernanceStateOverlay display={resolve([active(['a', 'b']), hot(['a'])])} />);
    expect(names(container, '.governance-lock__chip-name')).toEqual(['Rider A', 'Rider B']);
    const sections = container.querySelectorAll('.governance-lock__section');
    expect(names(sections[0], '.governance-lock__chip-name')).toEqual(['Rider A']);
    expect(names(sections[1], '.governance-lock__chip-name')).toEqual(['Rider B']);
    expect(sections[1].textContent).not.toContain('listed above');
  });

  it('shows one warning chip per rider', () => {
    const { container } = render(<GovernanceStateOverlay display={resolve([active(['a', 'b']), hot(['a'])], 'warning')} />);
    expect(container.querySelectorAll('.governance-progress-overlay__chip')).toHaveLength(2);
  });
});
