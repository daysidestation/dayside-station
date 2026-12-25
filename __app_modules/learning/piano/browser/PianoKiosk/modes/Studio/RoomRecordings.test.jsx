import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => vi.fn());
const who = vi.hoisted(() => ({ user: null }));
vi.mock('../../../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: api, DaysideMediaPath: (path) => `/${path}` }));
vi.mock('../../../../../../../frontend/src/lib/auth.js', () => ({ getUser: () => who.user }));

import RoomRecordings from './RoomRecordings.jsx';

const ready = { id: '20260102-190000-ab12', title: 'Recital', startedAt: 1767409200000, durationMs: 3_725_000, state: 'ready' };

beforeEach(() => { who.user = null; api.mockReset(); api.mockResolvedValue({ recordings: [ready] }); });

describe('RoomRecordings', () => {
  it('plays and names a recording, and offers no Delete to an unsigned screen', async () => {
    const { container } = render(<RoomRecordings />);
    fireEvent.click(await screen.findByRole('button', { name: /Recital.*1:02:05/ }));
    expect(container.querySelector('audio').getAttribute('src')).toBe('/api/v1/piano/room-recordings/20260102-190000-ab12/audio');
    expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Name Recital' }));
    fireEvent.change(screen.getByLabelText('Recording name'), { target: { value: ' Winter recital ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api).toHaveBeenCalledWith('api/v1/piano/room-recordings/20260102-190000-ab12', { title: 'Winter recital' }, 'PATCH'));
  });

  it('lets a signed-in parent delete, after asking', async () => {
    who.user = { sub: 'pat', roles: ['parent'] };
    render(<RoomRecordings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Recital' }));
    expect(api).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
    await waitFor(() => expect(api).toHaveBeenCalledWith('api/v1/piano/room-recordings/20260102-190000-ab12', {}, 'DELETE'));
  });

  it('shows one that is still arriving without a play button', async () => {
    api.mockResolvedValue({ recordings: [{ ...ready, title: null, startedAt: null, durationMs: null, state: 'receiving' }] });
    render(<RoomRecordings />);
    expect(await screen.findByText('Recording or still being sent')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
