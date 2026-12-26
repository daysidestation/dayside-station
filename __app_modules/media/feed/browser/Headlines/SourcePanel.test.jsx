import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { SourcePanel, decodeEntities, repeatsTitle, stripPublisher } from "./SourcePanel.jsx";

const { apiMock } = vi.hoisted(() => ({ apiMock: vi.fn().mockResolvedValue({}) }));
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: (...args) => apiMock(...args) }));

const source = {
  id: 'daily',
  label: 'Daily News',
  siteUrl: 'https://daily.example',
  items: [{ id: 'story-1', title: 'A useful headline', link: 'https://daily.example/story', desc: 'Story context' }],
};

describe('SourcePanel', () => {
  test.beforeEach(() => {
    apiMock.mockReset().mockResolvedValue({});
  });

  test('keeps source navigation and refresh as separate controls', () => {
    render(<SourcePanel source={source} col={0} totalCols={1} onRefresh={vi.fn()} />);

    expect(screen.getByRole('link', { name: 'Daily News' })).toHaveAttribute('href', 'https://daily.example');
    expect(screen.getByRole('button', { name: 'Refresh Daily News' }).closest('a')).toBeNull();
    expect(screen.getByRole('button', { name: 'Refresh Daily News' })).toHaveClass('ds-touch-target');
  });

  test('preserves navigation parameters while stripping explicit tracking parameters', () => {
    const sourceWithSearchLink = {
      ...source,
      items: [{
        ...source.items[0],
        link: 'https://dayside.example/feed/search?source=bbc&ref=featured&utm_medium=rss',
      }],
    };
    render(<SourcePanel source={sourceWithSearchLink} col={0} totalCols={1} onRefresh={vi.fn()} />);

    expect(screen.getByRole('link', { name: 'A useful headline' })).toHaveAttribute(
      'href',
      'https://dayside.example/feed/search?source=bbc&ref=featured',
    );
  });

  test('mounts preview content only while the story is focused', () => {
    const { container } = render(<SourcePanel source={source} col={0} totalCols={1} onRefresh={vi.fn()} />);
    expect(container.querySelector('.headline-tooltip')).toBeNull();

    fireEvent.focus(screen.getByRole('link', { name: 'A useful headline' }));
    expect(container.querySelector('.headline-tooltip')).toHaveTextContent('Story context');

    fireEvent.blur(screen.getByRole('link', { name: 'A useful headline' }), { relatedTarget: null });
    expect(container.querySelector('.headline-tooltip')).toBeNull();
  });

  test('keeps a failed source refresh actionable', async () => {
    apiMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({});
    const onRefresh = vi.fn().mockResolvedValue({});
    render(<SourcePanel source={source} col={0} totalCols={1} onRefresh={onRefresh} />);

    fireEvent.click(screen.getByRole('button', { name: 'Refresh Daily News' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Refresh failed for Daily News.');

    expect(screen.getByRole('button', { name: 'Try again: refresh Daily News' })).toHaveClass('ds-touch--secondary');
    fireEvent.click(screen.getByRole('button', { name: 'Try again: refresh Daily News' }));
    expect(screen.getByRole('region', { name: 'Headlines from Daily News' })).toHaveFocus();
    await waitFor(() => expect(apiMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  test('names a source only when it trails the edition, and never by a letter tile', () => {
    const edition = '2026-12-25T12:00:00.000Z';
    const { container, rerender } = render(<SourcePanel source={{ ...source, lastHarvest: '2026-12-25T11:30:00.000Z' }} col={0} totalCols={1} editionHarvest={edition} onRefresh={vi.fn()} />);
    expect(container.querySelector('.source-stale')).toBeNull();

    rerender(<SourcePanel source={{ ...source, lastHarvest: '2026-06-01T11:30:00.000Z' }} col={0} totalCols={1} editionHarvest={edition} onRefresh={vi.fn()} />);
    expect(container.querySelector('.source-stale')).toHaveTextContent(/^Stale · /);

    fireEvent.error(container.querySelector('.source-favicon'));
    expect(container.querySelector('.source-favicon')).toBeNull();
    expect(screen.getByRole('link', { name: 'Daily News' })).toBeInTheDocument();
  });

  test('shows an aggregator headline without its publisher suffix or escaped entities', () => {
    const aggregated = {
      ...source,
      url: 'https://news.google.com/rss/search?q=site:daily.example',
      items: [{ id: 'story-2', title: 'Markets rise &mdash; again - Daily News', link: 'https://daily.example/markets', desc: 'Markets rise &mdash; again Daily News' }],
    };
    const { container } = render(<SourcePanel source={aggregated} col={0} totalCols={1} onRefresh={vi.fn()} />);
    const link = screen.getByRole('link', { name: 'Markets rise \u2014 again' });

    fireEvent.focus(link);
    expect(container.querySelector('.headline-tooltip-desc')).toBeNull();
  });
});

describe('headline text helpers', () => {
  test('decode named and numeric entities and leave unknown ones alone', () => {
    expect(decodeEntities('A &amp; B &#8212; C &#x2019; &bogus;')).toBe('A & B \u2014 C \u2019 &bogus;');
  });

  test('strip only a trailing publisher', () => {
    expect(stripPublisher('Supreme Court seeks views - Reuters')).toBe('Supreme Court seeks views');
    expect(stripPublisher('Winter storm leaves damage')).toBe('Winter storm leaves damage');
  });

  test('spot a description that only repeats its title', () => {
    expect(repeatsTitle('Supreme Court seeks views Reuters', 'Supreme Court seeks views - Reuters')).toBe(true);
    expect(repeatsTitle('The court asked the administration for its position.', 'Supreme Court seeks views')).toBe(false);
  });
});
