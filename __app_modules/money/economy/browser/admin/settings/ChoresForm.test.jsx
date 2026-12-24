import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ overview: vi.fn(), settings: { get: vi.fn(), draft: vi.fn(), discard: vi.fn(), save: vi.fn(), history: vi.fn(), rollback: vi.fn() } }));
vi.mock('../economyAdminApi.js', () => ({ economyAdminApi: api }));
vi.mock('@/lib/logging/Logger.js', () => ({ default: () => ({ child: () => ({ info() {}, debug() {}, warn() {}, error() {} }) }) }));
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn() } }));

import AreaForm from './AreaForm.jsx';
import ChoresForm from './ChoresForm.jsx';
import { renderPage, settingsValue, draftValue } from '../testHarness.jsx';

const page = () => renderPage(<AreaForm area="chores" title="Chores" keys={['chores']} Form={ChoresForm} />);
const previewPatch = async () => {
  api.settings.draft.mockResolvedValue(draftValue());
  fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
  await waitFor(() => expect(api.settings.draft).toHaveBeenCalled());
  return api.settings.draft.mock.calls.at(-1)[1];
};

beforeEach(() => {
  cleanup(); Object.values(api.settings).forEach((f) => f.mockReset());
  api.overview.mockResolvedValue({ ok: true, value: { kids: [], roster: [{ person: 'kid-one', name: 'Kid One' }] } });
});

describe('ChoresForm', () => {
  it('adds the first chore: who, which days, how many coins', async () => {
    api.settings.get.mockResolvedValue(settingsValue({ currencies: { silver: {} } }));
    page();
    fireEvent.click(await screen.findByRole('button', { name: 'Add chore' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Set the table' } });
    fireEvent.change(screen.getByLabelText('Id'), { target: { value: 'set-table' } });
    fireEvent.change(screen.getByLabelText('Silver coins'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('textbox', { name: 'Who' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Kid One' }));
    fireEvent.click(screen.getByRole('textbox', { name: 'Days' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Sat' }));
    expect((await previewPatch()).chores).toEqual([{ id: 'set-table', title: 'Set the table', who: ['kid-one'], days: ['sat'], coins: 2, approval: true }]);
  });

  it('shows what is set up', async () => {
    api.settings.get.mockResolvedValue(settingsValue({ currencies: { silver: {} }, chores: [{ id: 'dishes', title: 'Wash up', who: ['kid-one'], coins: 3 }] }));
    page();
    expect(await screen.findByDisplayValue('Wash up')).toBeInTheDocument();
    expect((await screen.findAllByText('Kid One')).length).toBeGreaterThan(0);
    expect(screen.getByPlaceholderText('Every day')).toBeInTheDocument();
  });
});
