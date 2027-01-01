import { it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ArcadeRewards } from './ArcadeRewards.jsx';
import { marketApi } from './marketApi.js';

vi.mock('./marketApi.js', () => ({ marketApi: { arcadeQuote: vi.fn() } }));
vi.mock('./useMarketIntent.js', () => ({ useMarketIntent: () => ({}) }));
vi.mock('../rewards/RewardCollection.jsx', () => ({ RewardCollection: () => null }));
vi.mock('../rewards/useRewards.js', () => ({ useRewards: ({ learnerId }) => ({
  view: { learnerId, actions: ['earnings.history'], wallet: { available: 20 } },
}) }));

it('retries the current learner’s price without leaving the prior purchase available', async () => {
  const price = amount => ({ ok: true, value: { amount, units: 5, outcome: 'allow', expiresAt: new Date(Date.now() + 60000).toISOString() } });
  marketApi.arcadeQuote.mockResolvedValueOnce(price(3)).mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce(price(9));
  const { rerender } = render(<ArcadeRewards learnerId="a" />);
  await screen.findByText(/Buy 5 minutes for 3/);
  rerender(<ArcadeRewards learnerId="b" />);
  expect(screen.queryByText(/Buy 5 minutes for 3/)).toBeNull();
  fireEvent.click(await screen.findByText('Retry'));
  await screen.findByText(/Buy 5 minutes for 9/);
  expect(marketApi.arcadeQuote).toHaveBeenLastCalledWith('b');
});
