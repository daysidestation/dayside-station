import React from 'react';
import { render, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { FleetContext } from '../fleet/FleetProvider.jsx';
import { PeekContext } from '../peek/PeekContext.js';
import { describeShare, fetchShareTargets, playLinkOn } from '../search/link/shareLinkApi.js';
import { zoomAvailability, joinZoom } from '../meetings/zoomApi.js';
import { shareProposal } from './shareInput.js';
import SharePage, { ShareContent } from './SharePage.jsx';

vi.mock('../search/link/shareLinkApi.js', () => ({ describeShare: vi.fn(), fetchLinkPreview: vi.fn(), fetchShareTargets: vi.fn(), playLinkOn: vi.fn() }));
vi.mock('../meetings/zoomApi.js', () => ({ zoomAvailability: vi.fn(), joinZoom: vi.fn() }));
const devices = [{ id: 'tv', name: 'Living Room TV' }];
const url = 'https://youtu.be/amlOe66kYTw?t=62';
const queue = { playNext: vi.fn(), add: vi.fn() };
const getController = vi.fn(() => ({ queue }));
const onDraft = vi.fn();
const mount = proposal => render(<MantineProvider><FleetContext.Provider value={{ devices }}>
  <PeekContext.Provider value={{ getController }}><ShareContent proposal={proposal} onDraft={onDraft} /></PeekContext.Provider>
</FleetContext.Provider></MantineProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  describeShare.mockResolvedValue({ kind: 'video', title: 'Overture', contentId: 'youtube:amlOe66kYTw', startSeconds: 62 });
  fetchShareTargets.mockResolvedValue({ targets: [{ id: 'living', device: 'tv' }, { id: 'ghost', device: 'unknown' }] });
  playLinkOn.mockResolvedValue({ ok: true });
});

it.each([['Play now', 'play'], ['Play next', 'playNext'], ['Add to queue', 'add']])('one tap on a screen sends with the chosen action: %s', async (label, action) => {
  mount(shareProposal({ url }));
  const screenButton = await screen.findByText('Living Room TV');
  expect(screen.queryByText('ghost')).toBeNull();
  expect(playLinkOn).not.toHaveBeenCalled();
  expect(getController).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText(label));
  fireEvent.click(screenButton);
  if (action === 'play') expect(playLinkOn).toHaveBeenCalledWith(url, 'living');
  else {
    expect(getController).toHaveBeenCalledWith('tv');
    expect(queue[action]).toHaveBeenCalledWith({ contentId: 'youtube:amlOe66kYTw' });
    expect(playLinkOn).not.toHaveBeenCalled();
  }
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Living Room TV'));
});

it('plays on the first tap by default, and can send to a second screen', async () => {
  fetchShareTargets.mockResolvedValue({ targets: [{ id: 'living', device: 'tv' }, { id: 'office', device: 'office' }] });
  mount(shareProposal({ url }));
  fireEvent.click(await screen.findByText('Living Room TV'));
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Sent to Living Room TV'));
  expect(playLinkOn).toHaveBeenCalledTimes(1);
});

it('remembers a sent link and lets it be shared again from the history', async () => {
  localStorage.clear();
  const onSent = vi.fn();
  render(<MantineProvider><FleetContext.Provider value={{ devices }}>
    <PeekContext.Provider value={{ getController }}><ShareContent proposal={shareProposal({ url })} onDraft={onDraft} onSent={onSent} /></PeekContext.Provider>
  </FleetContext.Provider></MantineProvider>);
  fireEvent.click(await screen.findByText('Living Room TV'));
  await waitFor(() => expect(onSent).toHaveBeenCalledWith(expect.objectContaining({ url, screen: 'Living Room TV', action: 'play', title: 'Overture' })));
});

it('never previews, saves or auto-joins invitations', async () => {
  zoomAvailability.mockResolvedValue({ available: true });
  mount(shareProposal({ text: 'Join https://zoom.us/j/123456789?pwd=secret' }));
  await screen.findByText('Join on Living Room TV');
  expect(document.body.textContent).not.toContain('secret');
  expect(screen.queryByText('New note')).toBeNull();
  expect(describeShare).not.toHaveBeenCalled();
  expect(joinZoom).not.toHaveBeenCalled();
});

it('keeps an article in memory for a Read Later draft', async () => {
  describeShare.mockResolvedValue(null);
  mount(shareProposal({ url: 'https://example.org/story' }));
  fireEvent.click(await screen.findByText('Read later'));
  expect(onDraft).toHaveBeenCalledWith({ text: 'https://example.org/story', collection: 'Read Later' });
});

it('offers an editable journal note for text without sending it to preview', () => {
  const Notes = ({ capture }) => <div>{capture.collection} / {capture.text}</div>;
  render(<MemoryRouter><MantineProvider><SharePage takeEntry={() => 'https://home/share#text=Good+morning'} Notes={Notes} /></MantineProvider></MemoryRouter>);
  fireEvent.click(screen.getByText('Journal note'));
  expect(screen.getByText('Journal / Good morning')).toBeTruthy();
  expect(describeShare).not.toHaveBeenCalled();
});

it('keeps a link share in the address, follows back/forward, and lists recent shares', async () => {
  localStorage.clear();
  localStorage.setItem('dayside.share.history', JSON.stringify([{ url: 'https://video.example/old', title: 'Old one', screen: 'Living Room TV', action: 'play', at: Date.now() }]));
  const href = 'http://localhost/share#url=' + encodeURIComponent(url);
  render(<MantineProvider><MemoryRouter><SharePage takeEntry={() => href} Notes={() => null} /></MemoryRouter></MantineProvider>);
  await waitFor(() => expect(location.hash).toBe('#url=' + encodeURIComponent(url)));
  fireEvent.click(await screen.findByLabelText('Share again: Old one'));
  await waitFor(() => expect(location.hash).toBe('#url=' + encodeURIComponent('https://video.example/old')));
  fireEvent.click(screen.getByText('Clear'));
  await waitFor(() => expect(location.hash).toBe(''));
  expect(screen.getByLabelText('Share again: Old one')).toBeTruthy();
});
