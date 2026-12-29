import { it, expect, vi } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderPage } from '../testHarness.jsx';
import { defaultGemRules } from '../../../portable/gemRegistry.mjs';
import EconomyGems from './EconomyGems.jsx';

const api = vi.hoisted(() => ({ earnRules: { get: vi.fn(), replace: vi.fn() } }));
vi.mock('../economyAdminApi.js', () => ({ economyAdminApi: api }));
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn() } }));
it('schedules only the changed Gem and preserves the active week', async () => {
  const awardsFrom = '2025-01-06';
  const rules = defaultGemRules(awardsFrom);
  api.earnRules.get.mockResolvedValue({ ok: true, value: { ruleset: { revision: 17, awardsFrom, rules } } });
  api.earnRules.replace.mockResolvedValue({ ok: true });
  renderPage(<EconomyGems />);
  const chess = await screen.findByLabelText('Chess');
  expect(screen.getAllByRole('checkbox')).toHaveLength(15);
  fireEvent.click(screen.getByText('Gold values and weekly draw'));
  fireEvent.change(screen.getByLabelText('Pearl'), { target: { value: '2' } });
  fireEvent.change(screen.getByLabelText('Diamond'), { target: { value: '9' } });
  fireEvent.change(screen.getByLabelText('Cycle race weight'), { target: { value: '3' } });
  fireEvent.click(chess);
  fireEvent.click(screen.getByLabelText('Cooldown after winning the same Gem'));
  expect(screen.getByLabelText('Weeks').value).toBe('1');
  fireEvent.click(screen.getByLabelText('Require two eligible competitors'));
  fireEvent.change(screen.getByLabelText('Weekly Gem limit per learner'), { target: { value: '2' } });
  fireEvent.click(screen.getByText('Save changes'));
  await waitFor(() => expect(api.earnRules.replace).toHaveBeenCalled());
  const doc = api.earnRules.replace.mock.calls[0][0];
  expect(doc.baseRevision).toBe(17);
  expect(doc.gemLimits).toEqual([{ from: expect.any(String), draw: expect.objectContaining({ pearlGold: 2, gold: expect.objectContaining({ Diamond: 9 }), weights: { "activity-contest:race": { Diamond: 3 } } }), maxPerUser: 2, cooldownWeeks: 1, requireTwo: true }]);
  expect(doc.rules.find(r => r.id.startsWith('gem-chess-'))).toMatchObject({ match: { activity: 'chess-level' }, reward: { gems: 0 } });
  expect(doc.rules.find(r => r.id === 'gem-chess').effective.to).toBeTruthy();
});

it('previews activity odds and guarantees separately from stone odds before publication', async () => {
  const awardsFrom = '2026-12-28';
  const week = '2027-01-04';
  const rules = defaultGemRules(awardsFrom);
  api.earnRules.get.mockResolvedValue({ ok: true, value: { nextMonday: week, ruleset: { revision: 18, awardsFrom, weeklyGoldFrom: awardsFrom, rules } } });
  api.earnRules.preview = vi.fn().mockResolvedValue({ ok: true, value: {
    week, revision: 18, contests: [{ id: 'ring-contest', ruleId: 'gem-most-rings', prize: { name: 'Diamond', gold: 6 } }], exposure: { gemGold: 6, pearlGold: 20 },
  } });
  api.earnRules.replace.mockClear();
  renderPage(<EconomyGems />);
  fireEvent.click(await screen.findByText('Gold values and weekly draw'));
  fireEvent.change(screen.getByLabelText('Active contest count'), { target: { value: '9' } });
  fireEvent.change(screen.getByLabelText('Cycle race activity weight'), { target: { value: '4' } });
  fireEvent.click(screen.getByLabelText('Guarantee Most rings'));
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  fireEvent.click(screen.getByText('Preview exposure'));
  await screen.findByText(/6 Gold in Gems.*20 Gold in Pearls/);
  expect(api.earnRules.replace).not.toHaveBeenCalled();
  expect(screen.getAllByText(/ · [0-9]+ Gold$/)).toHaveLength(1);
  fireEvent.change(screen.getByLabelText('Active contest count'), { target: { value: '8' } });
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Active contest count'), { target: { value: '9' } });
  fireEvent.click(screen.getByText('Save changes'));
  await waitFor(() => expect(api.earnRules.replace).toHaveBeenCalled());
  expect(api.earnRules.replace.mock.calls[0][0]).toMatchObject({
    baseRevision: 18, effectiveFrom: week, gemLimits: [{ from: week, draw: {
      slots: 9, guaranteed: ['ring-contest'], activityWeights: { 'activity-contest:race': 4 }, weights: {},
    } }],
  });
});
