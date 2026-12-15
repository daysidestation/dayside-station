import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const api = vi.hoisted(() => ({
  session: vi.fn(),
  startSession: vi.fn(),
  endSession: vi.fn(),
  playback: vi.fn(),
  householdMembers: vi.fn(),
  gameLibrary: vi.fn(),
}));
const feedback = vi.hoisted(() => ({ notifySuccess: vi.fn(), notifyFailure: vi.fn() }));

vi.mock('./deviceConsoleApi.js', () => ({ default: api }));
vi.mock('../shared/feedback.js', () => feedback);
// The content search is its own tested component; here it only has to hand back a pick.
vi.mock('../../../../../__capabilities/content-catalog/browser/picker.mjs', () => ({
  default: ({ onChange, placeholder }) => (
    <button type="button" onClick={() => onChange('plex:266151', { title: 'A Film' })}>{placeholder}</button>
  ),
}));

import DeviceSessionPanel, { formatRemaining } from './DeviceSessionPanel.jsx';

const MEMBERS = [
  { username: 'parent-a', display_name: 'Parent A', type: 'owner' },
  { username: 'kid-a', display_name: 'Kid A', type: 'family_member' },
  { username: 'kid-b', display_name: 'Kid B', type: 'family_member' },
];
const LIBRARY = {
  systems: { gb: { label: 'Game Boy' }, nes: { label: 'NES' } },
  games: [
    { id: 'game-one', system: 'gb', title: 'Game One' },
    { id: 'game-two', system: 'nes', title: 'Game Two' },
  ],
};
const ACTIVE = {
  ok: true,
  active: true,
  session: {
    rev: 1765300000000,
    for: 'kid-a',
    experience: { kind: 'game', ref: 'game-one', title: 'Game One' },
    durationMs: 1_800_000,
    remainingMs: 754_000,
    startedAt: '2026-12-09T18:00:00.000Z',
    reason: 'Math done',
  },
};

function renderPanel() {
  return render(
    <MantineProvider>
      <DeviceSessionPanel deviceId="tablet" deviceName="Tablet" />
    </MantineProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  api.session.mockResolvedValue({ ok: true, active: false, session: null });
  api.playback.mockResolvedValue(null);
  api.householdMembers.mockResolvedValue(MEMBERS);
  api.gameLibrary.mockResolvedValue(LIBRARY);
  api.startSession.mockResolvedValue({ ok: true });
  api.endSession.mockResolvedValue({ ok: true, ended: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('DeviceSessionPanel', () => {
  it('is left out for a device without the session player', async () => {
    api.session.mockRejectedValue(Object.assign(new Error('This device cannot perform that action'), { code: 'DAYSIDE_ANDROID_UNSUPPORTED', status: 501 }));
    renderPanel();
    await waitFor(() => expect(api.session).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId('device-session-panel')).toBeNull());
    expect(api.householdMembers).not.toHaveBeenCalled();
  });

  it('says no session is running and offers only the family members, with their photos', async () => {
    renderPanel();
    expect(await screen.findByText('No session running', { selector: '[data-testid="device-session-summary"]' })).toBeTruthy();
    expect(screen.queryByText(/Locked|Unlock/)).toBeNull();
    const picker = screen.getByRole('radiogroup', { name: 'Who is it for' });
    await within(picker).findByRole('radio', { name: 'Kid A' });
    expect(within(picker).getByRole('radio', { name: 'Kid B' })).toBeTruthy();
    expect(within(picker).queryByRole('radio', { name: 'Parent A' })).toBeNull();
    const photos = [...picker.querySelectorAll('img')].map(img => img.getAttribute('src'));
    expect(photos.some(src => src.endsWith('/static/img/users/kid-a'))).toBe(true);
  });

  it('starts a game session for the chosen kid with the contract payload', async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole('radio', { name: 'Kid B' }));
    const start = screen.getByRole('button', { name: 'Start session' });
    expect(start.disabled).toBe(true);

    fireEvent.click(screen.getByRole('textbox', { name: 'Game' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Game Two' }));
    fireEvent.click(screen.getByText('15 min'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Reason' }), { target: { value: 'Chores done' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start session' }));

    await waitFor(() => expect(api.startSession).toHaveBeenCalledWith('tablet', {
      for: 'kid-b',
      experience: { kind: 'game', ref: 'game-two', title: 'Game Two' },
      durationMs: 900_000,
      reason: 'Chores done',
    }));
    expect(feedback.notifySuccess).toHaveBeenCalled();
    await waitFor(() => expect(api.session).toHaveBeenCalledTimes(2));
  });

  it('starts a video session picked from the content search, with no reason when none is given', async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole('radio', { name: 'Kid A' }));
    fireEvent.click(screen.getByText('Video'));
    fireEvent.click(await screen.findByRole('button', { name: 'Search for a video…' }));
    fireEvent.click(screen.getByText('1 h'));
    fireEvent.click(screen.getByRole('button', { name: 'Start session' }));

    await waitFor(() => expect(api.startSession).toHaveBeenCalledWith('tablet', {
      for: 'kid-a',
      experience: { kind: 'video', ref: 'plex:266151', title: 'A Film' },
      durationMs: 3_600_000,
    }));
  });

  it('shows who the session is for, what, and a live countdown', async () => {
    api.session.mockResolvedValue(ACTIVE);
    renderPanel();
    const summary = await screen.findByTestId('device-session-summary');
    await waitFor(() => expect(summary.textContent).toContain('Kid A'));
    expect(summary.textContent).toMatch(/^For Kid A · Game One · 12:3\d left/);
    expect(screen.getByText('Running')).toBeTruthy();
    expect(screen.getByText('Math done')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start session' })).toBeNull();

    const before = summary.textContent;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 1100)); });
    expect(summary.textContent).not.toBe(before);
  });

  it('ends the session only after the confirmation', async () => {
    api.session.mockResolvedValue(ACTIVE);
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'End now' }));
    expect(api.endSession).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('End the session now?')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'End now' }));
    await waitFor(() => expect(api.endSession).toHaveBeenCalledWith('tablet'));
  });

  it('shows a cast as playing, not as locked', async () => {
    api.playback.mockResolvedValue({ state: 'playing', currentItem: { contentId: 'plex:1', title: 'A Cozy Fireplace' } });
    renderPanel();
    expect(await screen.findByText('Playing A Cozy Fireplace (cast)')).toBeTruthy();
    expect(screen.getByText('Cast')).toBeTruthy();
  });

  it('says when the session cannot be read', async () => {
    api.session.mockRejectedValue(Object.assign(new Error('The kiosk app is unreachable.'), { code: 'DAYSIDE_ANDROID_UNREACHABLE', status: 502 }));
    renderPanel();
    expect(await screen.findByText('The kiosk app is unreachable.')).toBeTruthy();
  });
});

describe('formatRemaining', () => {
  it.each([
    [754_000, '12:34'],
    [59_001, '1:00'],
    [3_725_000, '1:02:05'],
    [-5, '0:00'],
  ])('%i ms reads %s', (ms, text) => {
    expect(formatRemaining(ms)).toBe(text);
  });
});
