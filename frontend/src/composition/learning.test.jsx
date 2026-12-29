// @vitest-environment dayside-dom
import React from 'react';
import { it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LearningAdmin, MyLessons, lessonClient } from './learning.jsx';
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('opens an installed draft and maps catalog results into native media paths', async () => {
  const draft = { id: 'work', revision: 3, objective: 'Open workbook', beats: [] };
  const fetch = vi.fn(
    async (url) =>
      new Response(
        JSON.stringify(
          url.endsWith('lessons')
            ? [draft]
            : url.endsWith('draft')
              ? draft
              : url.includes('search?')
                ? { items: [{ id: 'plex:123', title: 'Video' }] }
                : [],
        ),
      ),
  );
  vi.stubGlobal('fetch', fetch);
  render(<LearningAdmin />);
  fireEvent.click(await screen.findByText(draft.objective));
  expect((await screen.findByLabelText('Objective')).value).toBe(draft.objective);
  expect(await lessonClient.search('test', false)).toMatchObject([
    { src: '/api/v1/stream/plex%3A123' },
  ]);
  expect(await lessonClient.search('test', true)).toMatchObject([
    { src: '/api/v1/display/plex%3A123' },
  ]);
  await lessonClient.save(draft, 3);
  const [path, options] = fetch.mock.calls.at(-1);
  expect(path.endsWith('/api/v1/admin/content/lessons/work/draft')).toBe(true);
  expect(JSON.parse(options.body)).toEqual({ draft, expectedRevision: 3 });
});

it('shows preparation only to the learner with a lesson', async () => {
  const fetch = vi.fn(async () => Response.json([{ id: 'work', student: 'a', objective: 'Plan' }]));
  vi.stubGlobal('fetch', fetch);
  const { rerender } = render(<MyLessons />);
  expect(fetch).not.toHaveBeenCalled();
  rerender(<MyLessons learnerId="a" />);
  expect(await screen.findByText('My lessons')).toBeTruthy();
  rerender(<MyLessons learnerId="b" />);
  expect(screen.queryByText('My lessons')).toBeNull();
});
