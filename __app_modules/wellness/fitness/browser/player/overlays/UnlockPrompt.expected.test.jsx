import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { IdentityContext } from '../../identity/IdentityProvider.jsx';
import UnlockPrompt from './UnlockPrompt.jsx';

vi.mock('@/lib/kioskEnv.js', () => ({ isKioskEnv: () => true }));

const people = [{ userId: 'a', name: 'Parent A', avatarSrc: '/a.png' }, { userId: 'b', name: 'Parent B', avatarSrc: '/b.png' }];
const draw = (state, extra = {}) => render(
  <IdentityContext.Provider value={{ expectedPeople: people }}>
    <UnlockPrompt open state={state} onCancel={() => {}} {...extra} />
  </IdentityContext.Provider>,
);

describe('UnlockPrompt avatars', () => {
  it.each(['scanning', 'denied'])('shows who can answer while %s', (state) => {
    draw(state);
    expect(screen.getByText('Parent A')).toBeInTheDocument();
    expect(screen.getByText('Parent B')).toBeInTheDocument();
    expect(document.querySelectorAll('.unlock-prompt__expected img')).toHaveLength(2);
  });

  it('shows only the person who must touch again', () => {
    draw('confirm', { unlockedUser: people[1] });
    expect(screen.getByText('Parent B')).toBeInTheDocument();
    expect(screen.queryByText('Parent A')).not.toBeInTheDocument();
  });

  it('drops the list once access is granted', () => {
    draw('granted', { unlockedUser: people[0] });
    expect(document.querySelector('.unlock-prompt__expected')).toBeNull();
  });
});

describe('UnlockPrompt for a named person', () => {
  it('says "That\'s not <name>" when the wrong finger is recognised', () => {
    render(
      <IdentityContext.Provider value={{ expectedPeople: [people[0]], unlockReason: 'not-expected' }}>
        <UnlockPrompt open state="unauthorized" unlockedUser={people[1]} onCancel={() => {}} />
      </IdentityContext.Provider>,
    );
    expect(screen.getByText("That's not Parent A")).toBeInTheDocument();
  });
  it('keeps "Not allowed" for an expected person refused for another reason', () => {
    render(
      <IdentityContext.Provider value={{ expectedPeople: [people[0]], expectEnforced: true, unlockReason: null }}>
        <UnlockPrompt open state="unauthorized" unlockedUser={people[0]} onCancel={() => {}} />
      </IdentityContext.Provider>,
    );
    expect(screen.getByText('Not allowed')).toBeInTheDocument();
  });
  it('keeps "Not allowed" when the prompt has no enforced expect', () => {
    draw('unauthorized', { unlockedUser: people[1] });
    expect(screen.getByText('Not allowed')).toBeInTheDocument();
  });
});
