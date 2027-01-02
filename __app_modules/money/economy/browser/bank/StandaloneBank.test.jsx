import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

// The standalone page (/app/bank) has no fingerprint reader: faces open a
// bank, and it must never tell the garage reader to expect a finger.
const api = vi.hoisted(() => ({
  people: vi.fn(), bank: vi.fn(), openIntent: vi.fn(), cancelIntent: vi.fn(), printStatement: vi.fn(),
}));
vi.mock('../market/marketApi.js', () => ({
  marketApi: { people: api.people, bank: api.bank, openIntent: api.openIntent, cancelIntent: api.cancelIntent, printStatement: api.printStatement },
  waitForIntent: vi.fn(),
}));

import BankApp from './BankApp.jsx';
import { BankIdentityProvider } from './identityContext.js';
import StandaloneBank from './StandaloneBank.jsx';

const ROSTER = [{ id: 'kid1', name: 'Kid One' }, { id: 'kid2', name: 'Kid Two' }];
const bankFor = (person) => ({
  person, name: ROSTER.find((r) => r.id === person)?.name, mode: 'live', configValid: true,
  currencies: { silver: { name: 'Silver' } }, balances: { silver: 12 }, products: {}, catalogue: [],
  features: {}, history: [], statement: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  api.people.mockResolvedValue({ ok: true, value: ROSTER });
  api.bank.mockImplementation(async (person) => ({ ok: true, value: bankFor(person) }));
  api.openIntent.mockResolvedValue({ ok: true, value: { id: 'i1', expiresAt: '2099-01-01T00:00:00Z' } });
});

describe('StandaloneBank (/app/bank)', () => {
  it('shows the household faces and asks for a tap, not the reader', async () => {
    render(<StandaloneBank />);
    expect(await screen.findByText('Tap your face to open your bank')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: "Open Kid Two's bank" })).toBeInTheDocument();
  });

  it('never tells the garage reader to expect a finger', async () => {
    render(<StandaloneBank />);
    await screen.findByText('Tap your face to open your bank');
    expect(api.openIntent).not.toHaveBeenCalled();
  });

  it('a face opens that bank', async () => {
    render(<StandaloneBank />);
    fireEvent.click(await screen.findByRole('button', { name: "Open Kid Two's bank" }));
    expect(await screen.findByText(/Kid Two.s bank/)).toBeInTheDocument();
    expect(api.bank).toHaveBeenCalledWith('kid2');
  });

  it('/app/bank/<id> opens straight into that bank', async () => {
    render(<StandaloneBank person="kid1" />);
    expect(await screen.findByText(/Kid One.s bank/)).toBeInTheDocument();
    expect(await screen.findByTestId('balance-silver')).toHaveTextContent('12');
  });
});

it('holds the door while the roster request is pending', () => {
  api.people.mockReturnValueOnce(new Promise(() => {}));
  const { container } = render(<StandaloneBank />);
  expect(container.querySelector('.bank-door[aria-hidden] .ds-skeleton')).toBeTruthy();
});

it('offers retry instead of treating a failed roster as an empty household', async () => {
  api.people.mockResolvedValueOnce({ ok:false });
  render(<StandaloneBank />);
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('Kid One')).toBeTruthy();
});

it('gives a readerless empty door an honest result and keeps direct links working', async () => {
  api.people.mockResolvedValue({ ok: true, value: [] });
  const { rerender } = render(<StandaloneBank />);
  await screen.findByText(/No accounts to show/);
  expect(screen.queryByText(/finger|scanner|Grown-up/)).toBeNull();
  rerender(<StandaloneBank person="kid1" />);
  await screen.findByTestId('balance-silver');
  expect(api.openIntent).not.toHaveBeenCalled();
});

it('holds replacement names and ignores late people replies after returning to the same child', async () => {
  const late = Promise.withResolvers();
  const fresh = Promise.withResolvers();
  api.people.mockResolvedValueOnce({ ok: true, value: ROSTER })
    .mockReturnValueOnce(late.promise).mockReturnValueOnce(fresh.promise);
  const { rerender } = render(<StandaloneBank person="kid1" />);
  await screen.findByTestId('balance-silver');
  rerender(<StandaloneBank person="kid2" />);
  expect(screen.queryByText(/Kid Two/)).toBeNull();
  rerender(<StandaloneBank person="kid1" />);
  expect(screen.queryByText(/Kid One/)).toBeNull();
  late.resolve({ ok: true, value: ROSTER });
  fresh.resolve({ ok: false, status: 403 });
  await screen.findByRole('alert');
  expect(api.bank).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Retry'));
  await screen.findByTestId('balance-silver');
  expect(api.bank).toHaveBeenCalledTimes(2);
});

it('releases late reader intents and ignores scans after the reader is replaced', async () => {
  const pending = Promise.withResolvers();
  const scan = Promise.withResolvers();
  const original = { registerIdentify: vi.fn() };
  const next = { registerIdentify: vi.fn(() => scan.promise) };
  const final = { registerIdentify: vi.fn(() => new Promise(() => {})) };
  api.openIntent.mockReturnValueOnce(pending.promise);
  const view = value => <BankIdentityProvider value={value}><BankApp /></BankIdentityProvider>;
  const { rerender } = render(view(original));
  rerender(view(next));
  await screen.findByText(/put your finger/);
  await act(async () => pending.resolve({ ok: true, value: { id: 'late' } }));
  expect(api.cancelIntent).toHaveBeenCalledWith('late');
  expect(original.registerIdentify).not.toHaveBeenCalled();
  rerender(view(final));
  await act(async () => scan.resolve({ matched: true, userId: 'kid1' }));
  expect(api.bank).not.toHaveBeenCalled();
  expect(final.registerIdentify).toHaveBeenCalledTimes(1);
});

it('drops a confirmed account when the host replaces its reader, even for the same direct link', async () => {
  const view = reader => <BankIdentityProvider value={reader}><BankApp initialPerson="kid1" /></BankIdentityProvider>;
  const { rerender } = render(view({ registerIdentify: vi.fn() }));
  await screen.findByTestId('balance-silver');
  api.bank.mockResolvedValueOnce({ ok: false, status: 403 });
  rerender(view({ registerIdentify: vi.fn() }));
  expect(screen.queryByTestId('balance-silver')).toBeNull();
  await screen.findByRole('alert');
});

it('recovers from a rejected host lock without automatically rearming it', async () => {
  const registerIdentify = vi.fn().mockRejectedValueOnce(new Error('offline'))
    .mockImplementation(() => new Promise(() => {}));
  render(<BankIdentityProvider value={{ registerIdentify }}><BankApp /></BankIdentityProvider>);
  const retry = await screen.findByText('Retry');
  expect(registerIdentify).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/put your finger/)).toBeNull();
  fireEvent.click(retry);
  await screen.findByText(/put your finger/);
  expect(registerIdentify).toHaveBeenCalledTimes(2);
});
