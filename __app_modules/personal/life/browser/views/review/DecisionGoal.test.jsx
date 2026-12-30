import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { LifeFeatures } from '../../hooks/useLifeFeatures.js';
import { LifeUserContext } from '../../hooks/useLifeUser.js';
import { useGoals } from '../../hooks/useLifePlan.js';
import { ReviewFlow } from './ReviewFlow.jsx';
import { SealedReview } from './SealedReview.jsx';

vi.mock('@/lib/auth.js', () => ({ getUser: () => ({ sub: 'reader' }) }));
vi.mock('../../hooks/useLifePlan.js', () => ({ useGoals: vi.fn() }));

const decision = { kind: 'keep', text: 'Water the garden on Saturdays.' };
const linked = { ...decision, goalId: 'garden' };

function open({ member = 'reader', enabled = true, item = decision, sealed = false } = {}) {
  const review = {
    id: 'abc', revision: 7, cursor: 3, question: 'What helped the garden?',
    period: { start: '2025-01-01', end: '2026-01-01', zone: 'UTC' },
    decisions: [item], followUp: { dueOn: '2026-02-01' },
  };
  const api = { save: vi.fn().mockResolvedValue({ review }) };
  const View = sealed ? SealedReview : ReviewFlow;
  render(<MantineProvider>
    <LifeUserContext.Provider value={{ username: member }}>
      <LifeFeatures.Provider value={{ enabled: id => id === 'goals' && enabled }}>
        <View api={api} opened={{ review }} />
      </LifeFeatures.Provider>
    </LifeUserContext.Provider>
  </MantineProvider>);
  return api.save;
}

const press = name => fireEvent.click(screen.getByRole('button', { name }));
async function expectSaved(save, item) {
  press('Save and close');
  await waitFor(() => expect(save).toHaveBeenCalledWith('abc', 7, expect.objectContaining({ decisions: [item] })));
}

describe('Review decision links', () => {
  beforeEach(() => {
    useGoals.mockReset().mockReturnValue({ goals: [{ id: 'garden', name: 'Grow herbs' }] });
  });

  it('loads choices on demand and saves just the confirmed goal reference', async () => {
    const save = open();
    expect(useGoals).not.toHaveBeenCalled();
    press('Choose a goal');
    expect(screen.getByRole('button', { name: 'Link goal' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Goal to revisit at follow-up'), { target: { value: 'garden' } });
    press('Link goal');
    await expectSaved(save, linked);
  });

  it('leaves the decision intact when the draft link is removed', async () => {
    const save = open({ item: linked });
    press('Remove link');
    await expectSaved(save, decision);
  });

  it.each([{ member: 'other' }, { member: null }, { enabled: false }])('retains a hidden reference without reading a plan (%o)', async options => {
    const save = open({ ...options, item: linked });
    expect(screen.queryByText('Grow herbs')).toBeNull();
    expect(useGoals).not.toHaveBeenCalled();
    await expectSaved(save, linked);
  });

  it('opens the resolved goal from the sealed review without putting review data in the URL', () => {
    open({ item: linked, sealed: true });
    const link = screen.getByRole('link', { name: 'Grow herbs' });
    expect(link).toHaveAttribute('href', '/life/plan/goals/garden');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByText('Remove link')).toBeNull();
  });

  it('never builds a link to a missing goal', () => {
    open({ item: { ...linked, goalId: 'missing' }, sealed: true });
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Linked goal unavailable')).toBeInTheDocument();
  });
});
