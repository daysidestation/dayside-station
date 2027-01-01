import { it, expect, vi } from 'vitest';
import { Profiler } from 'react';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import Give from './Give.jsx';
import { marketApi } from '../../market/marketApi.js';

vi.mock('../../market/marketApi.js', () => ({ marketApi: { previewTransfer: vi.fn() } }));

it('requires the current recipient and amount preview from the first commit through late replies', async () => {
  const confirm = vi.fn();
  const replies = [];
  const commits = [];
  marketApi.previewTransfer.mockImplementation(() => new Promise(resolve => replies.push(resolve)));
  const allow = message => ({ ok: true, value: { outcome: 'allow', message } });
  render(<Profiler id="give" onRender={() => commits.push([
    document.body.textContent.includes('first preview'), document.querySelector('.bank-primary')?.disabled,
  ])}><Give bank={{ balances: { silver: 20 } }} person="sender" targets={['first', 'second']}
    nameOf={id => id} confirm={confirm} /></Profiler>);
  const give = () => screen.getByRole('button', { name: /^Give 1/ });
  expect(give()).toBeDisabled();
  await waitFor(() => expect(replies).toHaveLength(1));
  await act(async () => replies[0](allow('first preview')));
  expect(give()).toBeEnabled();
  commits.length = 0;
  fireEvent.click(screen.getByLabelText('second'));
  expect(commits[0]).toEqual([false, true]);
  fireEvent.click(give());
  expect(confirm).not.toHaveBeenCalled();
  await waitFor(() => expect(replies).toHaveLength(2));
  fireEvent.click(screen.getByLabelText('Amount plus'));
  await waitFor(() => expect(replies).toHaveLength(3));
  await act(async () => replies[2](allow('current preview')));
  await act(async () => replies[1](allow('old amount')));
  expect(screen.queryByText('old amount')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Give 2/ }));
  expect(confirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    request: { owner: 'sender', action: 'transfer', details: { to: 'second', amount: 2, currency: 'silver' } },
  }));
});
