import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';

const resource = vi.fn();
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: (...args) => resource(...args) }));
const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../../../lib/api.mjs', async (importOriginal) => ({ ...(await importOriginal()), DaysideAPI: (...args) => api(...args) }));
const { notifySuccess, notifyFailure } = vi.hoisted(() => ({ notifySuccess: vi.fn(), notifyFailure: vi.fn() }));
vi.mock('../shared/feedback.js', () => ({ notifySuccess, notifyFailure }));
import HomeAssistantBridge from './HomeAssistantBridge.jsx';
import { SAVE_DELAY_MS } from './useExposureAutosave.js';

const BASE = '/api/v1/home-assistant/admin';
const HOUSEHOLD = '/api/v1/admin/household';

const CANDIDATES = {
  gates: [
    { id: 'school.homework_done', subjectKinds: ['learner'] },
    { id: 'evening.quiet_hours', subjectKinds: ['household'] },
  ],
  subjects: [
    { kind: 'household', id: 'house-a' },
    { kind: 'learner', id: 'learner-a' },
    { kind: 'learner', id: 'learner-b' },
  ],
  triggers: [
    { location: 'den', type: 'nfc', value: '04a1b2', label: 'Story time' },
    { location: 'office', type: 'state', value: 'focus', label: 'focus' },
  ],
};
const MEMBERS = { members: [
  { username: 'learner-a', display_name: 'Avery' },
  { username: 'learner-b', display_name: 'Blake' },
] };

let data;
let reloads;

function serve(overrides = {}) {
  data = {
    [`${BASE}/exposure`]: { gates: [], triggers: [] },
    [`${BASE}/candidates`]: CANDIDATES,
    [`${BASE}/preview`]: { device: { name: 'Dayside Station' }, entities: [], skipped: [] },
    [`${BASE}/pairings`]: [{ id: 'pair-1', label: 'Home Assistant', createdAt: 1_000, lastSeenAt: null, connected: true }],
    [HOUSEHOLD]: MEMBERS,
    ...overrides,
  };
  reloads = {};
  resource.mockImplementation((path) => {
    reloads[path] ??= vi.fn();
    return { data: data[path], loading: false, error: null, reload: reloads[path], refresh: reloads[path] };
  });
}

const renderPage = () => render(
  <MantineProvider>
    <MemoryRouter>
      <HomeAssistantBridge />
    </MemoryRouter>
  </MantineProvider>
);

const puts = () => api.mock.calls.filter(([path, , method]) => path === `${BASE}/exposure` && method === 'PUT');

async function settle() {
  await act(async () => { vi.advanceTimersByTime(SAVE_DELAY_MS + 50); });
  await act(async () => {});
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  resource.mockReset();
  api.mockReset();
  api.mockImplementation(async (path, body) => body);
  notifySuccess.mockReset();
  notifyFailure.mockReset();
  serve();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('HomeAssistantBridge', () => {
  it('shows an empty preview and offers every candidate when nothing is exposed', () => {
    renderPage();
    expect(screen.getByText(/Home Assistant sees nothing yet/)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Show Homework done for Avery' })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'Show Homework done for Blake' })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'Show Quiet hours for Household' })).not.toBeChecked();
    expect(screen.getAllByText('Story time').length).toBeGreaterThan(0);
    expect(screen.getByRole('switch', { name: 'Home Assistant can press Story time' })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'Story time sends events to Home Assistant' })).not.toBeChecked();
  });

  it('shows learners by name with their photo, never their id', () => {
    renderPage();
    expect(screen.getAllByText('Avery').length).toBeGreaterThan(0);
    expect(screen.queryByText('learner-a')).toBeNull();
    const photo = screen.getAllByRole('img', { name: 'Avery' })[0];
    expect(photo.getAttribute('src')).toContain('/static/img/users/learner-a');
  });

  it('persists a gate the moment it is turned on, with its subject and name', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('switch', { name: 'Show Homework done for Avery' }));
    expect(screen.getByRole('switch', { name: 'Show Homework done for Avery' })).toBeChecked();
    expect(puts()).toHaveLength(0);
    await settle();
    expect(puts()).toHaveLength(1);
    expect(puts()[0][1]).toEqual({
      gates: [{ id: 'school.homework_done', subject: { kind: 'learner', id: 'learner-a' }, name: 'Avery homework done' }],
      triggers: [],
    });
    expect(reloads[`${BASE}/preview`]).toHaveBeenCalled();
  });

  it('reverts the toggle and says why when the server refuses the exposure', async () => {
    api.mockImplementation(async (path, body, method) => {
      if (method === 'PUT') {
        throw Object.assign(new Error('HTTP 400'), { status: 400, body: { error: 'gates[0].name is required', code: 'INVALID_EXPOSURE' } });
      }
      return body;
    });
    renderPage();
    const toggle = screen.getByRole('switch', { name: 'Show Homework done for Avery' });
    fireEvent.click(toggle);
    await settle();
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Show Homework done for Avery' })).not.toBeChecked());
    expect(notifyFailure).toHaveBeenCalledWith(expect.objectContaining({ message: 'gates[0].name is required' }));
  });

  it('saves a rename as it is made, and there is no Save button', async () => {
    serve({ [`${BASE}/exposure`]: {
      gates: [{ id: 'school.homework_done', subject: { kind: 'learner', id: 'learner-a' }, name: 'Avery homework done', uniqueId: 'gate__x' }],
      triggers: [],
    } });
    renderPage();
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Rename Avery homework done' }));
    const input = screen.getByRole('textbox', { name: 'Name in Home Assistant' });
    fireEvent.change(input, { target: { value: 'Avery homework' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await settle();
    expect(puts()).toHaveLength(1);
    expect(puts()[0][1].gates[0]).toEqual({
      id: 'school.homework_done', subject: { kind: 'learner', id: 'learner-a' }, name: 'Avery homework',
    });
  });

  it('adds a row for each learner in one action', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Add Homework done for each learner' }));
    await settle();
    expect(puts()[0][1].gates).toEqual([
      { id: 'school.homework_done', subject: { kind: 'learner', id: 'learner-a' }, name: 'Avery homework done' },
      { id: 'school.homework_done', subject: { kind: 'learner', id: 'learner-b' }, name: 'Blake homework done' },
    ]);
  });

  it('exposes a trigger in each direction on its own', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('switch', { name: 'Story time sends events to Home Assistant' }));
    await settle();
    expect(puts()[0][1].triggers).toEqual([
      { location: 'den', type: 'nfc', value: '04a1b2', name: 'Story time', inbound: false, outbound: true },
    ]);
  });

  it('shows a new pairing code once, with its expiry, and not after a reload', async () => {
    api.mockImplementation(async (path, body, method) => {
      if (path === `${BASE}/pairings/code` && method === 'POST') return { code: 'K7Q2-M9XD', expiresAt: Date.now() + 600_000 };
      return body;
    });
    const first = renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Create pairing code' }));
    expect(await screen.findByText('K7Q2-M9XD')).toBeInTheDocument();
    expect(screen.getByText(/shown once/i)).toBeInTheDocument();
    expect(screen.getByText(/Expires in 10:00|Expires in 9:5\d/)).toBeInTheDocument();
    first.unmount();
    renderPage();
    expect(screen.queryByText('K7Q2-M9XD')).toBeNull();
  });

  it('revokes a pairing from its row menu', async () => {
    api.mockResolvedValue(null);
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Home Assistant' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Revoke' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(api).toHaveBeenCalledWith(`${BASE}/pairings/pair-1`, {}, 'DELETE'));
    await waitFor(() => expect(reloads[`${BASE}/pairings`]).toHaveBeenCalled());
  });

  it('shows what loaded and a notice for the part that did not', () => {
    serve({ [`${BASE}/candidates`]: { ...CANDIDATES, gates: [], errors: [{ part: 'gates', code: 'POLICY_UNAVAILABLE' }] } });
    renderPage();
    expect(screen.getByText(/State gates could not be loaded/)).toBeInTheDocument();
    expect(screen.getAllByText('Story time').length).toBeGreaterThan(0);
  });

  it('keeps an exposed gate that is no longer in the policy, so it can be turned off', async () => {
    serve({ [`${BASE}/exposure`]: {
      gates: [{ id: 'old.gate', subject: { kind: 'household', id: 'house-a' }, name: 'Old gate', uniqueId: 'gate__old' }],
      triggers: [],
    } });
    renderPage();
    const toggle = screen.getByRole('switch', { name: 'Show Gate for Household' });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    await settle();
    expect(puts()[0][1]).toEqual({ gates: [], triggers: [] });
  });

  it('lists what Home Assistant sees, and what it skips', () => {
    serve({
      [`${BASE}/exposure`]: {
        gates: [{ id: 'old.gate', subject: { kind: 'household', id: 'house-a' }, name: 'Old gate', uniqueId: 'gate__old' }],
        triggers: [{ location: 'den', type: 'nfc', value: '04a1b2', name: 'Story time', inbound: true, outbound: false, uniqueId: 'trigger__den' }],
      },
      [`${BASE}/preview`]: {
        device: { name: 'Dayside Station' },
        entities: [{ platform: 'button', uniqueId: 'trigger__den', name: 'Story time' }],
        skipped: [{ uniqueId: 'gate__old', reason: 'GATE_NOT_IN_POLICY' }],
      },
    });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /What Home Assistant sees/ }));
    expect(screen.getByText('button.dayside_station_story_time')).toBeInTheDocument();
    expect(screen.getByText(/not in the state gates policy/)).toBeInTheDocument();
  });
});
