import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const { block } = vi.hoisted(() => ({
  block: { terms: { unit: 'show' }, relations: { tree: [], credits: [] }, art: { url: '/a', shape: 'poster' } },
}));

vi.mock('@/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(async (path) => (path === '/api/v1/fitness/menu/5'
    ? { items: [{ id: 'plex:20', label: 'Sample Workouts', type: 'show', list: { plex: '20' }, ...block }] }
    : { fitness: { plex: { nav_items: [{ type: 'collection', name: 'Workouts', target: { collection_id: 5 } }] } } })),
  normalizeImageUrl: (url) => url,
}));
vi.mock('./FitnessModuleMenu.jsx', () => ({ default: () => null }));

import FitnessMenu from './FitnessMenu.jsx';

afterEach(cleanup);

describe('FitnessMenu, adding to the queue', () => {
  it("queues a card with what home says it is, its label and type unchanged", async () => {
    const setFitnessPlayQueue = vi.fn();
    render(<FitnessMenu onContentSelect={() => {}} setFitnessPlayQueue={setFitnessPlayQueue} />);
    fireEvent.pointerDown(await screen.findByTitle('Add to play queue'));
    const [queued] = setFitnessPlayQueue.mock.calls[0][0]([]);
    expect(queued).toMatchObject({ contentId: 'plex:20', title: 'Sample Workouts', type: 'show', ...block });
  });
});
