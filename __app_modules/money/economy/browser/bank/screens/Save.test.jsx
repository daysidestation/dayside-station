import { it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import Save from './Save.jsx';
import { marketApi } from '../../market/marketApi.js';

const log = vi.hoisted(() => vi.fn());
vi.mock('@/lib/logging/Logger.js', () => ({ default: () => ({ child: () => ({ info: log }) }) }));
vi.mock('../../market/marketApi.js', () => ({ marketApi: { previewDeposit: vi.fn() } }));

it('only enables the active savings plan after its preview, including retry and out-of-order completion', async () => {
  const confirm = vi.fn();
  const replies = [];
  marketApi.previewDeposit.mockImplementation(() => new Promise(resolve => replies.push(resolve)));
  const bank = { balances: { silver: 20 }, depositOffers: [
    { id: 'short', term: '1w', currency: 'silver' }, { id: 'long', label: '2 weeks', term: '2w', currency: 'silver' },
  ] };
  const { container } = render(<Save bank={bank} person="sender" confirm={confirm} />);
  expect(container.querySelector('.ds-slot--loading .ds-skeleton')).toBeTruthy();
  await waitFor(() => expect(replies).toHaveLength(1));
  fireEvent.click(screen.getByLabelText('2 weeks'));
  await waitFor(() => expect(replies).toHaveLength(2));
  await act(async () => replies[1]({ ok: false, status: 503 }));
  expect(screen.getByRole('alert')).toBeVisible();
  fireEvent.click(screen.getByText('Retry'));
  await waitFor(() => expect(replies).toHaveLength(3));
  const preview = n => ({ ok: true, value: { interestAtMaturity: n, maturesAt: '2030-01-08' } });
  await act(async () => replies[2](preview(7)));
  await act(async () => replies[0](preview(3)));
  expect(container.querySelector('.bank-split__extra')).toHaveTextContent('7');
  fireEvent.click(screen.getByLabelText('Coins to save plus'));
  expect(container.querySelector('.bank-split__extra')).toBeNull();
  expect(screen.getByRole('button', { name: /^Save 2/ })).toBeDisabled();
  expect(confirm).not.toHaveBeenCalled();
});

it('settles discovery and the adjusted minimum as a single usable preview', async () => {
  log.mockClear();
  const bank = { balances: { silver: 50 }, depositOffers: [{ id: 'week', currency: 'silver', term: '1w' }] };
  marketApi.previewDeposit.mockReset().mockImplementation(async (_, __, amount) => ({
    ok: true, value: { interestAtMaturity: amount / 5, maturesAt: '2030-01-08' },
  }));
  render(<Save bank={bank} person="sender" confirm={vi.fn()} />);
  await waitFor(() => expect(screen.getByRole('button', { name: /^Save 5/ })).toBeEnabled());
  expect(marketApi.previewDeposit.mock.calls.map(call => call[2])).toEqual([1, 5]);
  expect(log.mock.calls.filter(([event]) => event === 'ui.loading.complete')).toEqual([
    ['ui.loading.complete', expect.objectContaining({ componentId: 'Save', regionId: 'preview', outcome: 'loaded' })],
  ]);
});

it('reserves the preview and action when the minimum for one extra coin exceeds the balance', async () => {
  log.mockClear();
  const result = Promise.withResolvers();
  marketApi.previewDeposit.mockReset().mockReturnValue(result.promise);
  const bank = { balances: { silver: 10 }, depositOffers: [{ id: 'week', currency: 'silver', min: 1, term: '1w' }] };
  const { container } = render(<Save bank={bank} person="sender" confirm={vi.fn()} />);
  const slot = container.querySelector('.bank-save-preview');
  const space = container.querySelector('.bank-save-space');
  expect(slot).toHaveClass('ds-slot--loading');
  await act(async () => result.resolve({ ok: true, value: { interestAtMaturity: 0.05 } }));
  expect(screen.getByText(/Save at least 20/)).toBeVisible();
  expect(container.querySelector('.bank-save-preview')).toBe(slot);
  expect(slot).toHaveClass('ds-slot--empty');
  expect(container.querySelector('.bank-save-space')).toBe(space);
  expect(container.querySelector('.bank-primary')).toBeNull();
  expect(marketApi.previewDeposit).toHaveBeenCalledExactlyOnceWith('sender', 'week', 1);
  expect(log).toHaveBeenCalledWith('ui.loading.complete', expect.objectContaining({ componentId: 'Save', outcome: 'empty' }));
});
