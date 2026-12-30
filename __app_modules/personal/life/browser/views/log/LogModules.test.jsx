import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { DaysideAPI, daysideApiResponse } from '@/lib/api.mjs';
import { useApiResource } from '@/lib/hooks/useApiResource.js';
import { JournalDraftProvider } from '../../hooks/useJournalDraft.jsx';
import { LifeFeatures } from '../../hooks/useLifeFeatures.js';
import { LogBrowser } from './LogBrowser.jsx';
import { PhotoLibrary, Journal, LogTrends, LogMap } from './logModules.js';
import { metrics, sourceCatalog, periodEnding } from './shared/logModels.js';

vi.mock('@/lib/api.mjs', async get => ({ ...await get(), DaysideAPI: vi.fn(), daysideApiResponse: vi.fn() }));
vi.mock('@/lib/hooks/useApiResource.js', async get => ({ ...await get(), useApiResource: vi.fn() }));

const renderView = (view, disabled = []) => render(
  <MantineProvider>
    <MemoryRouter>
      <LifeFeatures.Provider value={{ enabled: id => !disabled.includes(id) }}>{view}</LifeFeatures.Provider>
    </MemoryRouter>
  </MantineProvider>,
);
const days = {
  '2024-02-29': { sources: { fitness: { steps: 300 }, journalist: { wordCount: 27 } } },
  '2024-03-01': { sources: {} },
  '2024-03-02': { sources: { fitness: { steps: 100 } } },
};
const photo = { id: 'immich:abc', title: 'Sunrise', metadata: { localDateTime: '2024-02-29T10:00:00' } };
beforeEach(() => { vi.resetAllMocks(); });

describe('Timeline and records', () => {
  it('moves a rolling window across leap day and never fills missing metrics with zeroes', () => {
    expect(periodEnding('week', '2024-03-02')).toEqual({ start: '2024-02-25', end: '2024-03-02' });
    expect(metrics(sourceCatalog(days, key => key !== 'journal'))).toEqual([{
      title: 'Steps · Fitness',
      values: [{ date: '2024-02-29', value: 300 }, { date: '2024-03-02', value: 100 }],
    }]);
    useApiResource.mockReturnValue({ data: { days } });
    renderView(<LogTrends />, ['journal', 'timeline']);
    expect(screen.getByText('200')).toBeVisible();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('navigates between weeks and longer periods, suppressing disabled module content', async () => {
    useApiResource.mockReturnValue({ data: { days } });
    renderView(<LogBrowser username="test" />, ['journal']);
    expect(screen.queryByText('Journal')).toBeNull();
    expect(screen.queryByText(/Journalist/)).toBeNull();
    expect(screen.getByRole('link', { name: /Feb 29, 2024/ })).toHaveAttribute('href', '/life/log/2024-02-29');
    fireEvent.change(screen.getByLabelText('Ending'), { target: { value: '2024-03-02' } });
    fireEvent.click(screen.getByLabelText('Month'));
    await waitFor(() => expect(useApiResource).toHaveBeenCalledWith('/api/v1/life/log/test/range?start=2024-02-02&end=2024-03-02', expect.anything()));
    expect(screen.getByText(/Week of Feb 26/)).toBeInTheDocument();
  });

  it('does not label another member’s unavailable map as a day without movement', () => {
    useApiResource.mockReturnValue({ error: { status: 403 } });
    renderView(<LogMap />);
    expect(screen.getByText(/Location history is private/)).toBeVisible();
  });
});

describe('Private journal', () => {
  it('reads the author’s journal and reuses the input id on retry, never writing as the selected member', async () => {
    const history = () => Promise.resolve({ ok: true, text: async () => '# Journal\n\n## Monday, June 1, 2026\n\n* The first line.\n' });
    daysideApiResponse.mockImplementationOnce(history).mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ok: true }).mockImplementationOnce(history);
    renderView(<JournalDraftProvider><Journal /></JournalDraftProvider>);
    expect(await screen.findByText('The first line.')).toBeVisible();
    expect(daysideApiResponse.mock.calls[0][0]).toBe('/api/v1/journalist/journal');
    const entry = screen.getByLabelText('What would you like to remember?');
    fireEvent.change(entry, { target: { value: 'An ordinary day.' } });
    const save = screen.getByRole('button', { name: 'Save entry' });
    fireEvent.click(save);
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again');
    expect(entry.value).toBe('An ordinary day.');
    fireEvent.click(save);
    await waitFor(() => expect(entry.value).toBe(''));
    const [, first, second] = daysideApiResponse.mock.calls;
    expect(first[0]).toBe('/api/v1/journalist/text');
    expect(first[1].body).toBe('An ordinary day.');
    expect(first[1].headers['X-Dayside-Input-Id']).toBeTruthy();
    expect(first).toEqual(second);
  });
});

describe('Photo curation', () => {
  it('narrows a day in Immich, browses the album and opens an asset through the media proxy', () => {
    const album = { id: 'immich:album:family', title: 'Family', thumbnail: '/api/v1/proxy/immich/assets/abc/thumbnail' };
    useApiResource.mockImplementation(path => ({
      data: { items: path.startsWith('/api/v1/list/immich/') ? [photo] : [album] },
    }));
    const dialog = Object.getPrototypeOf(document.createElement('dialog'));
    const { showModal, close } = dialog;
    dialog.showModal = function () { this.setAttribute('open', ''); };
    dialog.close = function () { this.removeAttribute('open'); };
    try {
      renderView(<PhotoLibrary />);
      fireEvent.change(screen.getByLabelText('Photo date'), { target: { value: '2024-02-29' } });
      fireEvent.click(screen.getByRole('button', { name: 'Find' }));
      expect(useApiResource).toHaveBeenLastCalledWith(expect.stringContaining('&time=2024-02-29'), expect.anything());
      fireEvent.click(screen.getByRole('button', { name: 'Open Family' }));
      expect(useApiResource).toHaveBeenLastCalledWith('/api/v1/list/immich/album%3Afamily', expect.anything());
      fireEvent.click(screen.getByRole('button', { name: 'Open Sunrise' }));
      expect(screen.getByAltText('Sunrise').src).toContain('/api/v1/proxy/immich/assets/abc/thumbnail?size=preview');
      expect(screen.getByRole('link', { name: /Open Feb 29/ })).toHaveAttribute('href', '/life/log/2024-02-29');
      fireEvent.click(screen.getByRole('button', { name: 'Close viewer' }));
      fireEvent.click(screen.getByText('Back to recent'));
      expect(screen.getByLabelText('Photo date').value).toBe('2024-02-29');
    } finally {
      dialog.showModal = showModal;
      dialog.close = close;
    }
  });

  it('keeps picks together across views and requires deliberate household sharing', async () => {
    useApiResource.mockReturnValue({ data: { items: [photo, { id: 'plex:42', title: 'Unrelated' }] } });
    DaysideAPI.mockResolvedValue({ ok: true });
    renderView(<PhotoLibrary />);
    expect(screen.queryByRole('button', { name: /Unrelated/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Select Sunrise' }));
    fireEvent.change(screen.getByLabelText('Photo collection'), { target: { value: 'Albums' } });
    fireEvent.click(screen.getByRole('button', { name: 'View 1 selected' }));
    fireEvent.click(screen.getByText('Share a playlist'));
    fireEvent.change(screen.getByLabelText('Playlist title'), { target: { value: 'Quiet mornings' } });
    expect(DaysideAPI).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save to household' }));
    expect(await screen.findByText('Playlist saved for the household.')).toBeVisible();
    expect(DaysideAPI).toHaveBeenCalledWith('/api/v1/media/household/playlists', {
      title: 'Quiet mornings', items: [{ id: photo.id, title: photo.title }],
    }, 'POST');
  });
});
