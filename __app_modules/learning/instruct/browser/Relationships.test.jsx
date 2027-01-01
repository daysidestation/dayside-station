import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { Relationships } from './Relationships.jsx';

const grant = { id: 'g', personId: 't', name: 'Taylor', resourceId: 'run', title: 'Geometric drawing',
  condition: 'standing', active: true, actions: ['activity'], effective: ['activity'], effect: 'allow',
  canRevoke: true, startsAt: 1, expiresAt: 2100000000000 };
const settle = ms => act(() => vi.advanceTimersByTimeAsync(ms));
const click = name => fireEvent.click(screen.getByRole('button', { name }));

it.each([
  ['the request fails', () => Promise.reject(new Error('offline'))],
  ['the server refuses', async () => ({ error: 'Try later.' })],
])('says access is still active when %s, keeps the confirm step and survives the refresh', async (_, failure) => {
  vi.useFakeTimers();
  try {
    let rows = [grant];
    const api = {
      relationships: vi.fn(async () => ({ relationships: rows })),
      revoke: vi.fn().mockImplementationOnce(failure).mockImplementationOnce(async () => { rows = []; return { grantId: 'g' }; }),
    };
    render(<MemoryRouter><Relationships api={api} participantId="a" /></MemoryRouter>);
    await settle(0);
    click('Revoke access');
    click('Confirm revoke');
    await settle(0);
    const failed = screen.getByRole('alert');
    expect(failed.textContent).toMatch(/Access was NOT revoked/);
    expect(failed.textContent).toMatch(/still active/);
    expect(screen.getByText('Taylor')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Confirm revoke' })).toBeTruthy();
    await settle(11000);
    expect(api.relationships.mock.calls.length).toBeGreaterThan(2);
    expect(screen.getByRole('alert').textContent).toMatch(/Access was NOT revoked/);
    click('Confirm revoke');
    await settle(0);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Access revoked.')).toBeTruthy();
    expect(screen.queryByText('Taylor')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('keeps the list and an armed confirm step when a background refresh fails', async () => {
  vi.useFakeTimers();
  try {
    const api = { relationships: vi.fn(async () => ({ relationships: [grant] })), revoke: vi.fn() };
    render(<MemoryRouter><Relationships api={api} participantId="a" /></MemoryRouter>);
    await settle(0);
    click('Revoke access');
    api.relationships.mockRejectedValueOnce(new Error('offline'));
    await settle(5000);
    expect(screen.getByText(/could not be refreshed/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Confirm revoke' })).toBeTruthy();
    await settle(5000);
    expect(screen.queryByText(/could not be refreshed/)).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('shows a separate drop-in grant as conditional on an eligible call', async () => {
  const row = { ...grant, actions: ['dropIn'], effective: ['dropIn'] };
  const api = { relationships: async () => ({ relationships: [row] }) };
  render(<MemoryRouter><Relationships api={api} participantId="a" /></MemoryRouter>);
  expect((await screen.findByLabelText('Effective permissions')).textContent).toBe('Automatic connection for eligible calls');
  expect(screen.queryByText('Inactive')).toBeNull();
});
