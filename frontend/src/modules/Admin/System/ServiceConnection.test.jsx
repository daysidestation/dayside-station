import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: (...args) => api(...args) }));
import ServiceConnection from './ServiceConnection.jsx';

const PATH = '/api/v1/admin/integrations/plex/connection';
const ADDRESS = 'http://plex:32400';
const open = saved => {
  api.mockResolvedValueOnce(saved);
  return render(<MantineProvider><MemoryRouter><ServiceConnection provider="plex" /></MemoryRouter></MantineProvider>);
};
const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = name => fireEvent.click(screen.getByRole('button', { name }));
const empty = { status: 'unconfigured', url: null, editable: true, restartRequired: false };
const connected = { status: 'verified', url: ADDRESS, editable: true, restartRequired: false, libraries: { movies: 'available', tv: 'empty' } };

beforeEach(() => api.mockReset());

describe('ServiceConnection', () => {
  it('tests, then connects, and clears the token from the page', async () => {
    open(empty);
    expect(await screen.findByText('Not connected')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
    fill('Address', ADDRESS); fill('Plex token', 'secret');

    api.mockResolvedValueOnce({ status: 'verified', url: ADDRESS, libraries: { movies: 'available' } });
    press('Test only');
    expect(await screen.findByText(/It is not saved yet/)).toHaveTextContent('Movies: found');
    expect(api).toHaveBeenLastCalledWith(`${PATH}/test`, { url: ADDRESS, credential: 'secret' }, 'POST');

    api.mockResolvedValueOnce({ ...connected, restartRequired: true });
    press('Connect');
    expect(await screen.findByText('Plex is connected.')).toBeInTheDocument();
    expect(api).toHaveBeenLastCalledWith(PATH, { url: ADDRESS, credential: 'secret' }, 'PUT');
    expect(screen.getByLabelText('Plex token')).toHaveValue('');
    expect(screen.getByText('Restart Dayside Station to use this connection.')).toBeInTheDocument();
    expect(screen.getByText('Movies: found · TV: empty')).toBeInTheDocument();
  });

  it('keeps what was typed when the service refuses it', async () => {
    open(empty);
    await screen.findByText('Not connected');
    fill('Address', ADDRESS); fill('Plex token', 'wrong');
    api.mockRejectedValueOnce(Object.assign(new Error('HTTP 400'), { status: 400, body: { code: 'verification_failed', error: 'Plex did not accept this connection.' } }));
    press('Connect');
    expect(await screen.findByRole('alert')).toHaveTextContent('Plex did not accept this connection.');
    expect(screen.getByLabelText('Address')).toHaveValue(ADDRESS);
    expect(screen.getByLabelText('Plex token')).toHaveValue('wrong');
    expect(screen.getByRole('button', { name: 'Connect' })).toBeEnabled();
  });

  it('asks before disconnecting', async () => {
    open(connected);
    await screen.findByText('Connected');
    press('Disconnect'); press('Keep it');
    expect(api).toHaveBeenCalledTimes(1);
    press('Disconnect');
    api.mockResolvedValueOnce({ ...empty, restartRequired: true });
    press('Disconnect Plex');
    expect(await screen.findByText('Restart Dayside Station to stop using Plex.')).toBeInTheDocument();
    expect(api).toHaveBeenLastCalledWith(PATH, { confirm: true }, 'DELETE');
    expect(screen.getByLabelText('Address')).toHaveValue('');
  });

  it('shows a hand-made connection without a form', async () => {
    open({ ...connected, editable: false, reason: 'managed_elsewhere' });
    expect(await screen.findByText(/set up by hand/)).toHaveTextContent(ADDRESS);
    expect(screen.queryByLabelText('Plex token')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
  });

  it('offers another try when the page cannot load', async () => {
    api.mockRejectedValueOnce(Object.assign(new Error('HTTP 401'), { status: 401 }));
    open(empty);
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign in as an administrator');
    press('Try again');
    await waitFor(() => expect(screen.getByText('Not connected')).toBeInTheDocument());
  });
});
