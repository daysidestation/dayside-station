import React from 'react';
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
const { guard } = vi.hoisted(() => ({ guard: vi.fn() }));
vi.mock('../shared/useUnsavedGuard.js', () => ({ useUnsavedGuard: (...args) => guard(...args) }));
import HomeAssistantBridge from './HomeAssistantBridge.jsx';
import { RETRY_DELAYS_MS, SAVE_DELAY_MS } from './useExposureAutosave.js';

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

const expand = gate => fireEvent.click(screen.getByRole('button', { name: `Show subjects for ${gate}` }));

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
  guard.mockReset();
  serve();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('HomeAssistantBridge', () => {
  it('shows an empty preview and offers every candidate when nothing is exposed', () => {
    renderPage();
    expect(screen.getByText(/Home Assistant sees nothing yet/)).toBeInTheDocument();
    expand('Homework done');
    expand('Quiet hours');
    expect(screen.getByRole('switch', { name: 'Show Homework done for Avery' })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'Show Homework done for Blake' })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'Show Quiet hours for Household' })).not.toBeChecked();
    expect(screen.getByText('Story time')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Home Assistant can press Story time' })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'Story time sends events to Home Assistant' })).not.toBeChecked();
  });

  it('shows learners by name with their photo, never their id', () => {
    renderPage();
    expand('Homework done');
    expect(screen.getAllByText('Avery').length).toBeGreaterThan(0);
    expect(screen.queryByText('learner-a')).toBeNull();
    const photo = screen.getAllByRole('img', { name: 'Avery' })[0];
    expect(photo.getAttribute('src')).toContain('/static/img/users/learner-a');
  });

  it('persists a gate the moment it is turned on, with its subject and name', async () => {
    renderPage();
    expand('Homework done');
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
    expand('Homework done');
    const toggle = screen.getByRole('switch', { name: 'Show Homework done for Avery' });
    fireEvent.click(toggle);
    await settle();
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Show Homework done for Avery' })).not.toBeChecked());
    expect(notifyFailure).toHaveBeenCalledWith(expect.objectContaining({
      message: 'The last change was undone: gates[0].name is required',
    }));
  });

  it('saves a rename as it is made, and there is no Save button', async () => {
    serve({ [`${BASE}/exposure`]: {
      gates: [{ id: 'school.homework_done', subject: { kind: 'learner', id: 'learner-a' }, name: 'Avery homework done', uniqueId: 'gate__x' }],
      triggers: [],
    } });
    renderPage();
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Rename Homework done for Avery: Avery homework done' }));
    const input = screen.getByRole('textbox', { name: 'Name in Home Assistant for Homework done for Avery' });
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
    expect(screen.getByText('Story time')).toBeInTheDocument();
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

  it('names a skipped entry from the current exposure, never by its unique id', async () => {
    serve({
      [`${BASE}/exposure`]: {
        gates: [{ id: 'old.gate', subject: { kind: 'household', id: 'house-a' }, name: 'Old gate', uniqueId: 'gate__old.gate__household__house-a' }],
        triggers: [],
      },
      [`${BASE}/preview`]: {
        device: { name: 'Dayside Station' },
        entities: [],
        skipped: [{ uniqueId: 'gate__old.gate__household__house-a', reason: 'GATE_NOT_IN_POLICY' }],
      },
    });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /^Rename Gate for Household/ }));
    const input = screen.getByRole('textbox', { name: /^Name in Home Assistant/ });
    fireEvent.change(input, { target: { value: 'Retired gate' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    const skipped = screen.getByTestId('preview-skipped-gate__old.gate__household__house-a');
    expect(within(skipped).getByText('Retired gate')).toBeInTheDocument();
    expect(within(skipped).queryByText('gate__old.gate__household__house-a')).toBeNull();
    await settle();
    expect(puts()).toHaveLength(1);
    expect(screen.getByText('Saved')).toBeInTheDocument();
  });

  it('holds gate switches until learner names have loaded, so no default name is built from an id', () => {
    serve({ [HOUSEHOLD]: undefined });
    renderPage();
    expand('Homework done');
    for (const toggle of screen.getAllByRole('switch', { name: /^Show Homework done for/ })) expect(toggle).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add Homework done for each learner' })).toBeDisabled();
  });

  it('folds a gate nobody uses to its header line, and keeps gates in use open', () => {
    serve({ [`${BASE}/exposure`]: {
      gates: [{ id: 'school.homework_done', subject: { kind: 'learner', id: 'learner-a' }, name: 'Avery homework done', uniqueId: 'gate__x' }],
      triggers: [],
    } });
    renderPage();
    expect(screen.getByRole('switch', { name: 'Show Homework done for Avery' })).toBeChecked();
    expect(screen.queryByRole('switch', { name: 'Show Quiet hours for Household' })).toBeNull();
    expect(screen.getByText('Quiet hours')).toBeInTheDocument();
    expand('Quiet hours');
    expect(screen.getByRole('switch', { name: 'Show Quiet hours for Household' })).not.toBeChecked();
  });

  it('leaves the name cell empty for a trigger that is off', () => {
    renderPage();
    const row = screen.getByTestId('trigger-row-den|nfc|04a1b2');
    expect(within(row).getAllByText('Story time')).toHaveLength(1);
  });

  describe('entries the file could not read', () => {
    const INVALID = [
      { index: 1, kind: 'trigger', field: 'triggers[1].type', reason: 'triggers[1].type must be one of nfc, state, barcode, voice' },
      { index: 0, kind: 'gate', field: 'gates[0].subject.kind', reason: 'gates[0].subject.kind is required' },
    ];

    it('says how many were ignored and that saving drops them, then clears after a save', async () => {
      serve({ [`${BASE}/exposure`]: { gates: [], triggers: [], invalid: INVALID } });
      renderPage();
      expect(screen.getByText('2 entries in the file could not be read and are ignored; saving here will drop them.')).toBeInTheDocument();
      expand('Homework done');
      fireEvent.click(screen.getByRole('switch', { name: 'Show Homework done for Avery' }));
      await settle();
      expect(puts()[0][1]).not.toHaveProperty('invalid');
      expect(screen.queryByText(/could not be read/)).toBeNull();
    });

    it('lists each unreadable entry, folded under the notice', () => {
      serve({ [`${BASE}/exposure`]: { gates: [], triggers: [], invalid: [
        ...INVALID,
        { index: null, kind: 'gate', field: 'gates', reason: 'gates must be a list' },
      ] } });
      renderPage();
      const toggle = screen.getByText('Show the entries');
      const details = toggle.closest('details');
      expect(details).not.toHaveAttribute('open');
      const items = within(details).getAllByRole('listitem').map(item => item.textContent);
      expect(items).toEqual([
        'Trigger 2 · triggers[1].type: triggers[1].type must be one of nfc, state, barcode, voice',
        'Gate 1 · gates[0].subject.kind: gates[0].subject.kind is required',
        'Gates list · gates: gates must be a list',
      ]);
    });

    it('uses the singular for one entry, and shows nothing when every entry was read', () => {
      serve({ [`${BASE}/exposure`]: { gates: [], triggers: [], invalid: INVALID.slice(0, 1) } });
      const { unmount } = renderPage();
      expect(screen.getByText('1 entry in the file could not be read and is ignored; saving here will drop it.')).toBeInTheDocument();
      unmount();
      serve({ [`${BASE}/exposure`]: { gates: [], triggers: [], invalid: [] } });
      renderPage();
      expect(screen.queryByText(/could not be read/)).toBeNull();
    });
  });

  describe('typed triggers', () => {
    const openAdd = () => fireEvent.click(screen.getByRole('button', { name: 'Add a barcode or voice trigger' }));
    const fill = ({ type, location, value }) => {
      if (type) {
        fireEvent.click(screen.getByRole('textbox', { name: 'Trigger type' }));
        fireEvent.click(screen.getByRole('option', { name: type }));
      }
      fireEvent.change(screen.getByRole('textbox', { name: 'Location' }), { target: { value: location } });
      fireEvent.change(screen.getByRole('textbox', { name: 'Value' }), { target: { value } });
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    };

    it('adds a typed trigger that sends events and cannot be pressed until asked', async () => {
      renderPage();
      openAdd();
      fill({ type: 'Voice', location: 'kitchen', value: 'play jazz' });
      await settle();
      expect(puts()[0][1].triggers).toEqual([
        { location: 'kitchen', type: 'voice', value: 'play jazz', name: 'play jazz', inbound: false, outbound: true },
      ]);
      expect(screen.getByRole('switch', { name: 'Home Assistant can press play jazz' })).not.toBeChecked();
      expect(screen.getByRole('switch', { name: 'play jazz sends events to Home Assistant' })).toBeChecked();
    });

    it('finds a voice trigger already exposed under its keyword', async () => {
      serve({ [`${BASE}/exposure`]: {
        gates: [],
        triggers: [{ location: 'kitchen', type: 'voice', value: 'play_jazz', name: 'Jazz', inbound: false, outbound: true, uniqueId: 'trigger__kitchen__voice__play_jazz' }],
      } });
      renderPage();
      openAdd();
      fill({ type: 'Voice', location: 'kitchen', value: 'Play Jazz' });
      await settle();
      expect(puts()).toHaveLength(0);
      expect(screen.getByTestId('trigger-row-kitchen|voice|play_jazz')).toHaveClass('ha-bridge__row--flash');
    });

    it('removes a typed trigger from its row menu', async () => {
      serve({ [`${BASE}/exposure`]: {
        gates: [],
        triggers: [{ location: 'kitchen', type: 'barcode', value: '0123', name: 'Cereal', inbound: false, outbound: true, uniqueId: 'trigger__k' }],
      } });
      renderPage();
      fireEvent.click(screen.getByRole('button', { name: 'Actions for Cereal' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove' }));
      await settle();
      expect(puts()[0][1].triggers).toEqual([]);
    });

    it('points at a trigger already listed instead of adding it twice', async () => {
      serve({ [`${BASE}/exposure`]: {
        gates: [],
        triggers: [{ location: 'kitchen', type: 'barcode', value: '0123', name: 'Cereal', inbound: false, outbound: true, uniqueId: 'trigger__k' }],
      } });
      renderPage();
      openAdd();
      fill({ location: 'kitchen', value: '0123' });
      await settle();
      expect(puts()).toHaveLength(0);
      const row = screen.getByTestId('trigger-row-kitchen|barcode|0123');
      expect(row).toHaveClass('ha-bridge__row--flash');
      await act(async () => { vi.advanceTimersByTime(2_100); });
      expect(row).not.toHaveClass('ha-bridge__row--flash');
      openAdd();
      fill({ location: 'kitchen', value: '0123' });
      expect(screen.getByTestId('trigger-row-kitchen|barcode|0123')).toHaveClass('ha-bridge__row--flash');
    });
  });

  describe('saving, timed', () => {
    beforeEach(() => {
      vi.useRealTimers();
      vi.useFakeTimers();
    });

    const step = async (ms) => {
      await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    };
    const toggleAvery = () => fireEvent.click(screen.getByRole('switch', { name: 'Show Homework done for Avery' }));
    const toggleBlake = () => fireEvent.click(screen.getByRole('switch', { name: 'Show Homework done for Blake' }));

    it('gathers a burst of changes into one save', async () => {
      renderPage();
      expand('Homework done');
      toggleAvery();
      await step(SAVE_DELAY_MS / 2);
      toggleBlake();
      await step(SAVE_DELAY_MS / 2);
      expect(puts()).toHaveLength(0);
      await step(SAVE_DELAY_MS);
      expect(puts()).toHaveLength(1);
      expect(puts()[0][1].gates).toHaveLength(2);
    });

    it('sends one more save for changes made while a save was on its way', async () => {
      const answers = [];
      api.mockImplementation((path, body, method) => (method === 'PUT'
        ? new Promise(resolve => answers.push(() => resolve(body)))
        : Promise.resolve(body)));
      renderPage();
      expand('Homework done');
      toggleAvery();
      await step(SAVE_DELAY_MS);
      expect(puts()).toHaveLength(1);
      toggleBlake();
      await step(SAVE_DELAY_MS);
      fireEvent.click(screen.getByRole('switch', { name: 'Show Homework done for Blake' }));
      fireEvent.click(screen.getByRole('switch', { name: 'Show Homework done for Blake' }));
      await step(SAVE_DELAY_MS);
      expect(puts()).toHaveLength(1);
      await act(async () => { answers[0](); });
      await step(0);
      expect(puts()).toHaveLength(2);
      expect(puts()[1][1].gates).toHaveLength(2);
      await act(async () => { answers[1](); });
      await step(SAVE_DELAY_MS);
      expect(puts()).toHaveLength(2);
      expect(screen.getByText('Saved')).toBeInTheDocument();
    });

    it('keeps the change and retries when the server is unreachable', async () => {
      let calls = 0;
      api.mockImplementation(async (path, body, method) => {
        if (method !== 'PUT') return body;
        calls += 1;
        if (calls === 1) throw Object.assign(new Error('HTTP 503'), { status: 503, transient: true });
        return body;
      });
      renderPage();
      expand('Homework done');
      toggleAvery();
      await step(SAVE_DELAY_MS);
      expect(screen.getByRole('switch', { name: 'Show Homework done for Avery' })).toBeChecked();
      expect(screen.getByText('Not saved, retrying')).toBeInTheDocument();
      expect(notifyFailure).not.toHaveBeenCalled();
      expect(guard).toHaveBeenLastCalledWith(true, expect.anything());
      await step(RETRY_DELAYS_MS[0]);
      expect(puts()).toHaveLength(2);
      expect(screen.getByText('Saved')).toBeInTheDocument();
      expect(guard).toHaveBeenLastCalledWith(false, expect.anything());
    });

    const holdPuts = () => {
      const answers = [];
      api.mockImplementation((path, body, method, options) => {
        if (method !== 'PUT' || options?.keepalive) return Promise.resolve(body);
        return new Promise((resolve, reject) => answers.push({ resolve: () => resolve(body), reject }));
      });
      return answers;
    };

    it('stops for good when a save still on its way at close fails', async () => {
      const answers = holdPuts();
      const view = renderPage();
      expand('Homework done');
      toggleAvery();
      await step(SAVE_DELAY_MS);
      expect(puts()).toHaveLength(1);
      view.unmount();
      await act(async () => { answers[0].reject(Object.assign(new Error('offline'), { transient: true })); });
      await act(async () => { await vi.runAllTimersAsync(); });
      expect(puts()).toHaveLength(1);
      expect(notifyFailure).not.toHaveBeenCalled();
    });

    it('sends newer edits once, with keepalive, after the save on its way at close lands', async () => {
      const answers = holdPuts();
      const view = renderPage();
      expand('Homework done');
      toggleAvery();
      await step(SAVE_DELAY_MS);
      toggleBlake();
      view.unmount();
      expect(puts()).toHaveLength(1);
      await act(async () => { answers[0].resolve(); });
      await step(0);
      expect(puts()).toHaveLength(2);
      expect(puts()[1][1].gates).toHaveLength(2);
      expect(puts()[1][3]).toEqual({ keepalive: true });
      await act(async () => { await vi.runAllTimersAsync(); });
      expect(puts()).toHaveLength(2);
    });

    it('sends edits made after pagehide once, with keepalive, when the save on its way lands', async () => {
      const answers = holdPuts();
      const view = renderPage();
      expand('Homework done');
      toggleAvery();
      await step(SAVE_DELAY_MS);
      act(() => { window.dispatchEvent(new Event('pagehide')); });
      expect(puts()).toHaveLength(1);
      toggleBlake();
      await act(async () => { answers[0].resolve(); });
      await step(0);
      expect(puts()).toHaveLength(2);
      expect(puts()[1][1].gates).toHaveLength(2);
      expect(puts()[1][3]).toEqual({ keepalive: true });
      await step(60_000);
      view.unmount();
      expect(puts()).toHaveLength(2);
    });

    it('a page restored from the back-forward cache takes its status from what is really unsaved', async () => {
      api.mockImplementation(async (path, body, method, options) => {
        if (method === 'PUT' && !options?.keepalive) throw Object.assign(new Error('offline'), { transient: true });
        return body;
      });
      renderPage();
      expand('Homework done');
      toggleAvery();
      await step(SAVE_DELAY_MS);
      expect(screen.getByText('Not saved, retrying')).toBeInTheDocument();
      act(() => { window.dispatchEvent(new Event('pagehide')); });
      const restored = Object.assign(new Event('pageshow'), {});
      Object.defineProperty(restored, 'persisted', { value: true });
      act(() => { window.dispatchEvent(restored); });
      expect(screen.queryByText('Not saved, retrying')).toBeNull();
      expect(guard).toHaveBeenLastCalledWith(false, expect.anything());
      const sent = puts().length;
      await step(RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1]);
      expect(puts()).toHaveLength(sent);
      api.mockImplementation(async (path, body) => body);
      toggleBlake();
      await step(SAVE_DELAY_MS);
      expect(puts()).toHaveLength(sent + 1);
      expect(screen.getByText('Saved')).toBeInTheDocument();
    });

    it('saves normally after a StrictMode remount', async () => {
      render(
        <React.StrictMode>
          <MantineProvider>
            <MemoryRouter>
              <HomeAssistantBridge />
            </MemoryRouter>
          </MantineProvider>
        </React.StrictMode>
      );
      expand('Homework done');
      toggleAvery();
      await step(SAVE_DELAY_MS);
      expect(puts()).toHaveLength(1);
      expect(puts()[0][3]).toBeUndefined();
      expect(screen.getByText('Saved')).toBeInTheDocument();
    });

    it('undoes a change whose save failed for no stated reason, and does not retry', async () => {
      api.mockImplementation(async (path, body, method) => {
        if (method === 'PUT') throw new Error('Unreadable response');
        return body;
      });
      renderPage();
      expand('Homework done');
      toggleAvery();
      await step(SAVE_DELAY_MS);
      expect(screen.getByRole('switch', { name: 'Show Homework done for Avery' })).not.toBeChecked();
      expect(notifyFailure).toHaveBeenCalledWith(expect.objectContaining({ title: 'Change undone' }));
      await step(RETRY_DELAYS_MS.reduce((sum, ms) => sum + ms, 0));
      expect(puts()).toHaveLength(1);
    });

    it('arms the unsaved guard from the first change until the save lands', async () => {
      renderPage();
      expand('Homework done');
      expect(guard).toHaveBeenLastCalledWith(false, expect.anything());
      toggleAvery();
      expect(guard).toHaveBeenLastCalledWith(true, expect.anything());
      expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
      await step(SAVE_DELAY_MS);
      expect(guard).toHaveBeenLastCalledWith(false, expect.anything());
    });

    it('sends unsaved changes with keepalive when the page closes', async () => {
      const view = renderPage();
      expand('Homework done');
      toggleAvery();
      view.unmount();
      expect(api).toHaveBeenCalledWith(`${BASE}/exposure`, expect.objectContaining({ gates: [expect.objectContaining({ name: 'Avery homework done' })] }), 'PUT', { keepalive: true });
      await step(SAVE_DELAY_MS);
      expect(puts()).toHaveLength(1);
    });

    it('sends unsaved changes with keepalive on pagehide, and only once', async () => {
      renderPage();
      expand('Homework done');
      toggleAvery();
      act(() => { window.dispatchEvent(new Event('pagehide')); });
      expect(puts()).toHaveLength(1);
      expect(puts()[0][3]).toEqual({ keepalive: true });
      await step(SAVE_DELAY_MS);
      expect(puts()).toHaveLength(1);
    });
  });

  describe('names', () => {
    const exposed = () => serve({ [`${BASE}/exposure`]: {
      gates: [{ id: 'school.homework_done', subject: { kind: 'learner', id: 'learner-a' }, name: 'Avery homework done', uniqueId: 'gate__x' }],
      triggers: [],
    } });
    const rename = () => screen.getByRole('button', { name: /^Rename Homework done for Avery/ });

    it('Escape puts the name back and saves nothing', async () => {
      exposed();
      renderPage();
      fireEvent.click(rename());
      const input = screen.getByRole('textbox', { name: /^Name in Home Assistant/ });
      fireEvent.change(input, { target: { value: 'Something else' } });
      fireEvent.keyDown(input, { key: 'Escape' });
      fireEvent.blur(input);
      await settle();
      expect(puts()).toHaveLength(0);
      expect(rename()).toHaveTextContent('Avery homework done');
      expect(rename()).toHaveFocus();
    });

    it('Enter keeps the name and returns focus to it', async () => {
      exposed();
      renderPage();
      fireEvent.click(rename());
      const input = screen.getByRole('textbox', { name: /^Name in Home Assistant/ });
      fireEvent.change(input, { target: { value: 'Avery homework' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(rename()).toHaveFocus();
      expect(rename()).toHaveTextContent('Avery homework');
    });
  });

  it('announces the pairing code and not its countdown', async () => {
    api.mockImplementation(async (path, body, method) => {
      if (path === `${BASE}/pairings/code` && method === 'POST') return { code: 'K7Q2-M9XD', expiresAt: Date.now() + 600_000 };
      return body;
    });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Create pairing code' }));
    const live = await screen.findByRole('status');
    expect(live).toHaveTextContent(/^$/);
    await waitFor(() => expect(live).toHaveTextContent(/^K7Q2-M9XD$/));
    expect(within(live).queryByText(/Expires/)).toBeNull();
  });
});
