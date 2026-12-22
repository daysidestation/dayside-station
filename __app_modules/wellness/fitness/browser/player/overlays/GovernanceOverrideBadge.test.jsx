import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import GovernanceOverrideBadge from './GovernanceOverrideBadge.jsx';

describe('GovernanceOverrideBadge', () => {
  it('renders nothing while no override is in effect', () => {
    const { container } = render(<GovernanceOverrideBadge active={false} />);
    expect(container.firstChild).toBeNull();
  });

  it('says the lock is lifted for this video, as a status that takes no taps', () => {
    render(<GovernanceOverrideBadge active />);
    const badge = screen.getByRole('status');
    expect(badge.getAttribute('data-testid')).toBe('governance-override-badge');
    expect(badge.textContent).toMatch(/lock lifted/i);
    expect(badge.textContent).toMatch(/this video/i);
  });
});
