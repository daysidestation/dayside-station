import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { daysideApiResponse } from '@/lib/api.mjs';
import { useApiResource } from '@/lib/hooks/useApiResource.js';
import { JournalSources, PhotoSources } from './StoryMedia.jsx';

vi.mock('@/lib/api.mjs', async get => ({ ...await get(), daysideApiResponse: vi.fn() }));
vi.mock('@/lib/hooks/useApiResource.js', async get => ({ ...await get(), useApiResource: vi.fn() }));

const date = '2024-02-29';
const display = vi.fn(items => <p>{items.map(item => item.label).join(', ')}</p>);
const journal = text => ({ ok: true, text: async () => text });
afterEach(() => vi.resetAllMocks());

describe('Journal sources for one story day', () => {
  it('offers only entries from the requested day, using the signed-in journal', async () => {
    daysideApiResponse.mockResolvedValue(journal(`# Journal
## Friday, March 1, 2024
* Another day mentions Thursday, February 29, 2024.
## Thursday, February 29, 2024
* *Morning*: A walk.
* Lunch by the lake.
## Wednesday, February 28, 2024
* An earlier day.`));
    render(<JournalSources date={date} renderItems={display} />);
    expect(screen.getByRole('status')).toHaveTextContent(/journal/i);
    expect(await screen.findByText(/Journal entry 1/)).toBeVisible();
    expect(daysideApiResponse.mock.calls[0][0]).toBe('/api/v1/journalist/journal');
    expect(display).toHaveBeenLastCalledWith([
      { key: 'journal:2024-02-29:0', label: 'Journal entry 1', date, kind: 'journal', text: 'Morning · A walk.' },
      { key: 'journal:2024-02-29:1', label: 'Journal entry 2', date, kind: 'journal', text: 'Lunch by the lake.' },
    ]);
  });

  it('retries a refusal and an empty day without rendering the rest of the journal', async () => {
    daysideApiResponse.mockResolvedValueOnce({ ok: false, status: 403 })
      .mockResolvedValueOnce(journal('## 2024-02-28\n* An earlier day.'))
      .mockResolvedValueOnce(journal('## 2024-02-29\n* An updated entry.'));
    render(<JournalSources date={date} renderItems={display} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/sign in/i);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(/No journal entries/)).toBeVisible();
    expect(display).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Journal entry 1')).toBeVisible();
  });

  it('cancels the old day and ignores a late response', async () => {
    let finish;
    daysideApiResponse.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(journal('## 2024-03-01\n* New day.'));
    const view = render(<JournalSources date={date} renderItems={display} />);
    view.rerender(<JournalSources date="2024-03-01" renderItems={display} />);
    expect(daysideApiResponse.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => finish(journal('## 2024-02-29\n* Old day.')));
    expect(display).toHaveBeenLastCalledWith([expect.objectContaining({ date: '2024-03-01', text: 'New day.' })]);
  });
});

describe('Photo sources for one story day', () => {
  it('requests minimal day metadata and exposes only visible photographs captured on that local day', () => {
    const photo = { id: 'immich:p1', title: 'Garden.jpg', thumbnail: 'https://outside.test', metadata: {
      localDateTime: date + 'T23:30:00', capturedAt: '2024-03-01T07:30:00Z', caption: 'New blooms',
      exif: { model: 'Private' }, people: [{ name: 'Private' }], location: 'Private',
    } };
    useApiResource.mockReturnValue({ data: { items: [
      photo, photo, null, { ...photo, id: 'immich:album:abc' }, { ...photo, id: 'immich:../bad' },
      { ...photo, id: 'immich:p2', metadata: { ...photo.metadata, isHidden: true } },
      { ...photo, id: 'immich:p3', metadata: { ...photo.metadata, localDateTime: '2024-03-01' } },
      { ...photo, id: 'immich:p4', metadata: { ...photo.metadata, type: 'video' } },
      { ...photo, id: 'immich:p5', metadata: {} },
    ] } });
    render(<PhotoSources date={date} renderItems={display} />);
    const path = useApiResource.mock.calls[0][0];
    expect(path).toContain('source=immich');
    expect(path).toContain('time=2024-02-29');
    expect(path).not.toMatch(/withPeople|withExif/);
    expect(display).toHaveBeenCalledWith([{
      key: 'photo:immich:p1', label: 'Garden.jpg', kind: 'photo', date, text: 'Photo · Garden.jpg · New blooms',
      thumbnail: expect.stringContaining('/api/v1/proxy/immich/assets/p1/thumbnail'),
    }]);
  });

  it('distinguishes a failed load from a day with no photos and retries each', () => {
    const reload = vi.fn();
    const view = <PhotoSources date={date} renderItems={display} />;
    useApiResource.mockReturnValue({ loading: true });
    const { rerender } = render(view);
    expect(screen.getByRole('status')).toHaveTextContent(/photos/i);
    useApiResource.mockReturnValue({ error: new Error('Private'), reload });
    rerender(<PhotoSources date={date} renderItems={display} />);
    expect(screen.getByRole('alert')).not.toHaveTextContent('Private');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    useApiResource.mockReturnValue({ data: { items: [] }, reload });
    rerender(<PhotoSources date={date} renderItems={display} />);
    expect(screen.getByRole('status')).toHaveTextContent(/No photos/);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(reload).toHaveBeenCalledTimes(2);
    expect(display).not.toHaveBeenCalled();
  });
});

it('keeps both readers idle until given a real calendar day', () => {
  useApiResource.mockReturnValue({});
  render(<><JournalSources date="" renderItems={display} /><PhotoSources date="2024-02-30" renderItems={display} /></>);
  expect(daysideApiResponse).not.toHaveBeenCalled();
  expect(useApiResource).toHaveBeenCalledWith(null, expect.anything());
  expect(display).not.toHaveBeenCalled();
});
