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
  expect(screen.getAllByRole('checkbox')).toHaveLength(13);
  fireEvent.click(chess);
  fireEvent.change(screen.getByLabelText('Weekly Gem limit per learner'), { target: { value: '2' } });
  fireEvent.click(screen.getByText('Save changes'));
  await waitFor(() => expect(api.earnRules.replace).toHaveBeenCalled());
  const doc = api.earnRules.replace.mock.calls[0][0];
  expect(doc.baseRevision).toBe(17);
  expect(doc.gemLimits).toEqual([{ from: expect.any(String), maxPerUser: 2 }]);
  expect(doc.rules.find(r => r.id.startsWith('gem-chess-'))).toMatchObject({ match: { activity: 'chess-level' }, reward: { gems: 0 } });
  expect(doc.rules.find(r => r.id === 'gem-chess').effective.to).toBeTruthy();
});
