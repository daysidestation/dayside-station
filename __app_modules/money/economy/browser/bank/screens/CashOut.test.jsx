import { it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import CashOut from './CashOut.jsx';

const quote = vi.hoisted(() => vi.fn());
vi.mock('../../market/marketApi.js', () => ({ marketApi: { cashOutQuote: quote } }));
const price = (coins, eligible = 10, minCoins = 1) => ({
  ok: true, value: { currency: 'gold', usdPerCoin: 1, expiresAt: '2099-01-01T00:00:00Z', usd: coins, eligible, minCoins, coins },
});
const bank = { instruments: [{ kind: 'certificate', id: 'first', amount: { usd: 7 } }] };

it('holds the quote through a minimum correction and retries the exact amount', async () => {
  quote.mockResolvedValueOnce(price(1, 10, 3)).mockResolvedValueOnce({ ok: false })
    .mockResolvedValueOnce(price(1, 10, 3)).mockResolvedValueOnce(price(3, 10, 3));
  const confirm = vi.fn();
  const { container } = render(<CashOut bank={bank} person="one" confirm={confirm} />);
  expect(container.querySelector('.ds-slot--loading .ds-skeleton')).toBeTruthy();
  expect(screen.getByText(/Certificate:/)).toBeVisible();
  fireEvent.click(await screen.findByText('Retry'));
  fireEvent.click(await screen.findByRole('button', { name: /^Get \$3/ }));
  expect(confirm.mock.calls[0][0].request.details.coins).toBe(3);
  expect(quote).toHaveBeenLastCalledWith('one', 3);
});

it('invalidates an amount immediately and ignores a later reply from a replaced child', async () => {
  const late = Promise.withResolvers();
  quote.mockReset().mockResolvedValueOnce(price(1)).mockReturnValueOnce(late.promise).mockResolvedValueOnce(price(1, 0));
  const { rerender } = render(<CashOut bank={bank} person="one" />);
  fireEvent.click(await screen.findByLabelText('Coins to cash out plus'));
  expect(screen.queryByText(/^Get \$1/)).toBeNull();
  await waitFor(() => expect(quote).toHaveBeenCalledWith('one', 2));
  rerender(<CashOut bank={bank} person="two" />);
  await screen.findByText(/no earned/);
  await act(async () => late.resolve(price(2)));
  expect(screen.queryByText(/^Get \$/)).toBeNull();
  expect(quote).toHaveBeenLastCalledWith('two', 1);
});

it('holds the last price without authorizing it through a failed post-sheet refresh', async () => {
  const pending = Promise.withResolvers();
  quote.mockReset().mockResolvedValueOnce(price(1)).mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(price(1, 2, 3));
  const view = confirming => <CashOut bank={bank} person="one" confirming={confirming} />;
  const { rerender } = render(view(false));
  const action = await screen.findByRole('button', { name: /^Get \$1/ });
  rerender(view(true));
  rerender(view(false));
  expect(action).toBeDisabled();
  await act(async () => pending.resolve({ ok: false, status: 503 }));
  fireEvent.click(await screen.findByText('Retry'));
  await screen.findByText(/need at least 3/);
  expect(screen.queryByText(/^Get \$/)).toBeNull();
});

it('does not fetch under an existing confirmation or trust a mismatched price', async () => {
  quote.mockReset().mockResolvedValueOnce(price(9)).mockResolvedValueOnce(price(1));
  const { rerender } = render(<CashOut bank={bank} person="one" confirming />);
  expect(quote).not.toHaveBeenCalled();
  rerender(<CashOut bank={bank} person="one" confirming={false} />);
  await screen.findByRole('alert');
  expect(screen.queryByText(/^Get \$/)).toBeNull();
  fireEvent.click(screen.getByText('Retry'));
  await screen.findByRole('button', { name: /^Get \$1/ });
});

it('rejects a price that arrived expired and retries with a current quote', async () => {
  const expired = price(1);
  expired.value.expiresAt = new Date(Date.now() - 1).toISOString();
  quote.mockReset().mockResolvedValueOnce(expired).mockResolvedValueOnce(price(1));
  render(<CashOut bank={bank} person="one" />);
  await waitFor(() => expect(screen.queryByRole('alert')).toBeTruthy(), { timeout: 500 });
  expect(screen.queryByText(/^Get \$/)).toBeNull();
  fireEvent.click(screen.getByText('Retry'));
  await screen.findByRole('button', { name: /^Get \$1/ });
});

it('disables the displayed price at expiry until its replacement arrives', async () => {
  vi.useFakeTimers();
  try {
    const soon = price(1);
    soon.value.expiresAt = new Date(Date.now() + 1000).toISOString();
    const fresh = Promise.withResolvers();
    quote.mockReset().mockResolvedValueOnce(soon).mockReturnValueOnce(fresh.promise);
    const confirm = vi.fn();
    await act(async () => { render(<CashOut bank={bank} person="one" confirm={confirm} />); });
    const action = screen.getByRole('button', { name: /^Get \$1/ });
    expect(action).toBeEnabled();
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(action).toBeDisabled();
    fireEvent.click(action);
    expect(confirm).not.toHaveBeenCalled();
    expect(quote).toHaveBeenCalledTimes(2);
    await act(async () => fresh.resolve(price(1)));
    expect(action).toBeEnabled();
  } finally { vi.useRealTimers(); }
});
