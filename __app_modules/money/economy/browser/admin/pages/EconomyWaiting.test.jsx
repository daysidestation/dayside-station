import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
  overview: vi.fn(),
  waiting: { deadlock: vi.fn(), decide: vi.fn(), redeem: vi.fn(), cashIn: vi.fn(), familyTime: vi.fn(), switches: vi.fn() },
}));
vi.mock('../economyAdminApi.js', () => ({ economyAdminApi: api }));
vi.mock('@/lib/logging/Logger.js', () => ({ default: () => ({ child: () => ({ info() {}, debug() {}, warn() {}, error() {} }) }) }));
const notify = vi.hoisted(() => vi.fn());
vi.mock('@mantine/notifications', () => ({ notifications: { show: notify } }));

import EconomyWaiting from './EconomyWaiting.jsx';
import { renderPage } from '../testHarness.jsx';

const OVERVIEW = {
  // kid-two has no coins yet: on the roster, not in `kids`.
  kids: [{ person: 'kid-one', name: 'Kid One', exact: {} }],
  roster: [{ person: 'kid-one', name: 'Kid One' }, { person: 'kid-two', name: 'Kid Two' }],
  approvals: [{ id: 'a1', kind: 'transfer', from: 'kid-one', to: 'kid-two', currency: 'silver', amount: 30, note: 'for the game', createdAt: '2026-11-28T10:00:00Z' }],
  openCertificates: [{ id: 'c1', owner: 'kid-one', amount: { usd: 4, coins: 16, currency: 'gold' }, expiresAt: '2027-01-20T00:00:00Z' }],
  openGrants: [{ id: 'g1', device: 'garage-pc' }],
  switches: { spending_paused: false },
};

beforeEach(() => {
  cleanup(); notify.mockReset();
  api.overview.mockReset(); Object.values(api.waiting).forEach((f) => f.mockReset());
  api.overview.mockResolvedValue({ ok: true, value: OVERVIEW });
});

describe('EconomyWaiting', () => {
  it('identifies the weekly result and sends the decision for that submission', async () => {
    api.overview.mockResolvedValueOnce({ ok: true, value: { ...OVERVIEW, approvals: [{
      id: 'result-123', kind: 'result', person: 'kid-one', title: 'Reflex Ball', score: 17, week: '2026-11-23',
    }] } });
    api.waiting.decide.mockResolvedValueOnce({ ok: true, value: { state: 'approved' } });
    renderPage(<EconomyWaiting />);
    expect(await screen.findByText('Reflex Ball · 17')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(api.waiting.decide).toHaveBeenCalledWith('result-123', true, null));
    await waitFor(() => expect(api.overview).toHaveBeenCalledTimes(2));
  });

  it('approves and declines', async () => {
    renderPage(<EconomyWaiting />);
    expect(await screen.findByText(/to Kid Two · for the game/)).toBeInTheDocument();
    api.waiting.decide.mockResolvedValueOnce({ ok: false, code: 'NO_APPROVAL', message: 'That approval is gone.' });
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(api.waiting.decide).toHaveBeenCalledWith('a1', false, null));
    await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ color: 'red', message: 'That approval is gone.' })));
    await waitFor(() => expect(api.overview).toHaveBeenCalledTimes(2)); // already gone: look again
    api.waiting.decide.mockResolvedValueOnce({ ok: true, value: { state: 'approved' } });
    // an optional note goes with the decision
    fireEvent.change(screen.getByLabelText('Note for Kid One'), { target: { value: 'ok, it is a birthday' } });
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(api.waiting.decide).toHaveBeenLastCalledWith('a1', true, 'ok, it is a birthday'));
    await waitFor(() => expect(api.overview).toHaveBeenCalledTimes(3));
  });

  it('approves a finished chore or sends it back with a note', async () => {
    const chore = { id: 'chore:set-table:kid-one:2026-11-28', kind: 'chore', title: 'Set the table', person: 'kid-one', day: '2026-11-28', currency: 'silver', amount: 2, mode: 'live', createdAt: '2026-11-29T01:00:00Z' };
    api.overview.mockResolvedValue({ ok: true, value: { ...OVERVIEW, approvals: [chore] } });
    renderPage(<EconomyWaiting />);
    expect(await screen.findByText('Set the table')).toBeInTheDocument();
    expect(screen.getByText('Chore for Saturday, Nov 28')).toBeInTheDocument();
    expect(screen.queryByText(/pays nothing/)).toBeNull();
    api.waiting.decide.mockResolvedValue({ ok: true, value: {} });
    fireEvent.change(screen.getByLabelText('Note for Kid One'), { target: { value: 'Forks too' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send back' }));
    await waitFor(() => expect(api.waiting.decide).toHaveBeenCalledWith(chore.id, false, 'Forks too'));
    await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Sent back' })));
  });

  it('says that a dry run pays nothing, and drops a chore somebody else already decided', async () => {
    const chore = { id: 'chore:a', kind: 'chore', title: 'Set the table', person: 'kid-one', day: '2026-11-28', currency: 'silver', amount: 2, mode: 'dry-run', createdAt: '2026-11-29T01:00:00Z' };
    api.overview.mockResolvedValueOnce({ ok: true, value: { ...OVERVIEW, approvals: [chore] } });
    api.overview.mockResolvedValue({ ok: true, value: { ...OVERVIEW, approvals: [] } });
    renderPage(<EconomyWaiting />);
    expect(await screen.findByText('Dry run: approving pays nothing.')).toBeInTheDocument();
    api.waiting.decide.mockResolvedValue({ ok: false, code: 'NO_APPROVAL', message: 'nothing waiting with that id' });
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Nothing to approve.')).toBeInTheDocument();
  });

  it('pays out a certificate after the grown-up confirms the handover', async () => {
    renderPage(<EconomyWaiting />);
    fireEvent.click(await screen.findByRole('button', { name: 'Paid out' }));
    expect(screen.getByText('Hand Kid One $4.00, then confirm.')).toBeInTheDocument();
    expect(api.waiting.redeem).not.toHaveBeenCalled();
    api.waiting.redeem.mockResolvedValue({ ok: true, value: { state: 'redeemed' } });
    fireEvent.click(screen.getByRole('button', { name: 'I handed it over' }));
    await waitFor(() => expect(api.waiting.redeem).toHaveBeenCalledWith('dsx:certificate:c1'));
  });

  it('records cash for any roster child (even one with no coins) and says the child must confirm at the reader', async () => {
    renderPage(<EconomyWaiting />);
    const select = await screen.findByRole('textbox', { name: 'Child' });
    fireEvent.click(select);
    fireEvent.click(await screen.findByRole('option', { name: 'Kid Two' }));
    fireEvent.change(screen.getByLabelText('Dollars'), { target: { value: '5' } });
    api.waiting.cashIn.mockResolvedValue({ ok: true, value: { id: 'i1', state: 'open' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record cash' }));
    await waitFor(() => expect(api.waiting.cashIn).toHaveBeenCalledWith('kid-two', 5));
    expect(await screen.findByText('Kid Two must touch the reader at the garage to take the coins.')).toBeInTheDocument();
  });

  it('before the ledger switch Record cash is not offered', async () => {
    api.overview.mockResolvedValue({ ok: true, value: { ...OVERVIEW, ledgerStore: 'per-user' } });
    renderPage(<EconomyWaiting />);
    const select = await screen.findByRole('textbox', { name: 'Child' });
    fireEvent.click(select);
    fireEvent.click(await screen.findByRole('option', { name: 'Kid Two' }));
    fireEvent.change(screen.getByLabelText('Dollars'), { target: { value: '5' } });
    const button = screen.getByRole('button', { name: 'Record cash' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('title', 'Cash-in waits for the ledger switch');
  });

  it('starts family time on a device and pauses spending', async () => {
    renderPage(<EconomyWaiting />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'Device' }), { target: { value: 'living-room' } });
    api.waiting.familyTime.mockResolvedValue({ ok: true, value: {} });
    fireEvent.click(screen.getByRole('button', { name: 'Start family time' }));
    await waitFor(() => expect(api.waiting.familyTime).toHaveBeenCalledWith('living-room'));
    api.waiting.switches.mockResolvedValue({ ok: true, value: { spending_paused: true } });
    fireEvent.click(screen.getByLabelText('Spending paused'));
    await waitFor(() => expect(api.waiting.switches).toHaveBeenCalledWith({ spending_paused: true }));
  });
});

it('requires named confirmation before disqualifying both Gem participants and keeps Pearl disputes separate', async () => {
  const item = { kind: 'result', person: 'kid-one', reviewer: 'kid-two', state: 'disputed', score: 17, week: '2026-11-23' };
  api.overview.mockResolvedValueOnce({ ok: true, value: { ...OVERVIEW, approvals: [
    { ...item, id: 'gem', title: 'Reflex Ball', participants: ['kid-one', 'kid-two'] },
    { ...item, id: 'pearl', title: 'Jump rope' },
  ] } });
  api.waiting.deadlock.mockResolvedValueOnce({ ok: true });
  renderPage(<EconomyWaiting />);
  expect(await screen.findAllByText(/Disputed by Kid Two/)).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Declare deadlock' }));
  expect(api.waiting.deadlock).not.toHaveBeenCalled();
  expect(await screen.findByRole('dialog')).toHaveTextContent(/Kid One and Kid Two.*Reflex Ball.*Nov 23/);
  fireEvent.click(screen.getByRole('button', { name: 'Disqualify both' }));
  await waitFor(() => expect(api.waiting.deadlock).toHaveBeenCalledWith('gem', ['kid-one', 'kid-two'], null));
  await waitFor(() => expect(api.overview).toHaveBeenCalledTimes(2));
});
