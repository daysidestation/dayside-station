import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import ApproverUnlockContext from './ApproverUnlockContext.jsx';
import PianoLockButton from './PianoLockButton.jsx';

vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));

const withUser = (value, node) => render(<ApproverUnlockContext.Provider value={value}>{node}</ApproverUnlockContext.Provider>);

describe('PianoLockButton', () => {
  it('shows a labelled Lock while something is unlocked, and one tap locks', () => {
    const lockParent = vi.fn(() => true);
    withUser({ anyUnlocked: true, lockAll: lockParent }, <PianoLockButton source="header" />);
    const button = screen.getByRole('button', { name: /lock/i });
    expect(button.textContent).toMatch(/Lock/);
    fireEvent.click(button);
    expect(lockParent).toHaveBeenCalledWith('header');
  });

  it('is absent on a child profile and outside the piano kiosk', () => {
    withUser({ anyUnlocked: false, lockAll: vi.fn() }, <PianoLockButton />);
    expect(screen.queryByRole('button', { name: /lock/i })).toBeNull();
    render(<PianoLockButton />);
    expect(screen.queryByRole('button', { name: /lock/i })).toBeNull();
  });
});
