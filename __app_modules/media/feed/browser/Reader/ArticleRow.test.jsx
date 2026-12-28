import { MantineProvider } from '@mantine/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import { getOfflineEdition, saveOfflineEdition } from '../offline/feedOfflineStore.js';
import ArticleRow from "./ArticleRow.jsx";

vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: vi.fn().mockResolvedValue({ annotations: [] }) }));

// happy-dom lacks the DOM support DOMPurify checks before sanitizing.
vi.mock('dompurify', async original => {
  const { JSDOM } = await import('jsdom');
  return { default: (await original()).default(new JSDOM('').window) };
});

describe('ArticleRow', () => {
  test('exposes expansion and reversible state actions as semantic controls', () => {
    const onMarkRead = vi.fn();
    const onStateAction = vi.fn();
    const article = {
      id: 'freshrss:1',
      title: 'Accessible reading',
      preview: 'A useful summary',
      published: '2026-08-24T12:00:00.000Z',
      state: { isRead: false, isSaved: false, isArchived: false },
    };

    render(<ArticleRow article={article} isNew onMarkRead={onMarkRead} onStateAction={onStateAction} />);
    const disclosure = screen.getByRole('button', { name: /accessible reading/i });
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('New')).toBeInTheDocument();

    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    expect(onMarkRead).toHaveBeenCalledWith(article);
    fireEvent.click(disclosure, { detail: 2 });
    expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    expect(onMarkRead).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onStateAction).toHaveBeenCalledWith(article, 'save');
  });

  test('links only http(s) originals; anything else stays plain text', () => {
    const base = { id: 'freshrss:2', title: 'Hostile', preview: 'x', published: '2026-08-24T12:00:00.000Z', state: {} };
    const { unmount } = render(<ArticleRow article={{ ...base, link: 'javascript:alert(1)' }} onMarkRead={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /hostile/i }));
    expect(screen.queryByRole('link', { name: /open original/i })).toBeNull();
    unmount();

    render(<ArticleRow article={{ ...base, link: 'https://news.example/a' }} onMarkRead={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /hostile/i }));
    expect(screen.getByRole('link', { name: /open original/i })).toHaveAttribute('href', 'https://news.example/a');
  });
});

vi.mock('../offline/feedOfflineStore.js', async original => ({
  ...await original(),
  getOfflineEdition: vi.fn().mockResolvedValue(null),
  saveOfflineEdition: vi.fn().mockResolvedValue(null),
}));

const story = { id: 'rss:文', title: 'Story', isRead: true };
const detail = { sections: [{ type: 'article', data: { html: '<p>Full prose</p><script>bad()</script><p>Last paragraph</p>' } }] };

test('decodes a lead, opens sanitized history in one step and downloads the recovered prose', async () => {
  DaysideAPI.mockClear().mockResolvedValueOnce(detail);
  render(<MantineProvider><ArticleRow history article={{ ...story, summary: '<p>Rock &amp; roll</p>' }} /></MantineProvider>);
  expect(screen.getByText('Rock & roll')).toBeInTheDocument();
  expect(DaysideAPI).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Story'));
  await screen.findByText('Last paragraph');
  expect(document.querySelector('.article-content script, .feed-annotations, .article-readmore')).toBeNull();
  expect(DaysideAPI).toHaveBeenCalledTimes(1);
  expect(DaysideAPI).toHaveBeenCalledWith('/api/v1/feed/items/' + Buffer.from(story.id).toString('base64url'), {}, 'GET', expect.anything());
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Download for offline reading' }));
  expect(saveOfflineEdition.mock.calls[0][1].sections[0].data.html).toContain('Last paragraph');
});

test('aborts collapsed reads and ignores late prose after reopening', async () => {
  const pending = Promise.withResolvers();
  DaysideAPI.mockClear().mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ sections: [] });
  render(<ArticleRow history article={story} />);
  fireEvent.click(screen.getByText('Story'));
  fireEvent.click(screen.getByText('Story'));
  expect(DaysideAPI.mock.calls[0][3].signal.aborted).toBe(true);
  fireEvent.click(screen.getByText('Story'));
  await screen.findByText('No article text is available.');
  await act(async () => pending.resolve(detail));
  expect(screen.queryByText('Full prose')).toBeNull();
  expect(screen.queryByText('Download')).toBeNull();
});

test('retries a transient read and offers only the original for a link-only result', async () => {
  DaysideAPI.mockRejectedValueOnce(new Error('503')).mockResolvedValueOnce({ sections: [] });
  render(<ArticleRow history article={{ ...story, link: 'https://example.org/' }} initiallyExpanded />);
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
  await screen.findByRole('link', { name: 'Open original' });
  expect(screen.queryByText('No article text is available.')).toBeNull();
  expect(screen.queryByText('Download')).toBeNull();
});

test('offline prose renders without network reads', async () => {
  DaysideAPI.mockClear();
  render(<ArticleRow article={{ ...story, content: '<p>Stored copy</p>' }} initiallyExpanded />);
  await screen.findByText('Stored copy');
  expect(DaysideAPI).not.toHaveBeenCalled();
});

test('reading never probes the offline store', () => {
  getOfflineEdition.mockClear();
  render(<ArticleRow article={{ ...story, content: '<p>Stored copy</p>' }} initiallyExpanded />);
  expect(getOfflineEdition).not.toHaveBeenCalled();
  expect(screen.queryByText(/Offline check/)).toBeNull();
});
