import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: api, normalizeImageUrl: (url) => url }));
vi.mock('./FitnessModuleMenu.jsx', () => ({ default: () => null }));

import FitnessMenu from './FitnessMenu.jsx';
import { isFitnessNotSetUp } from './FitnessNotSetUp.jsx';

const failure = (status, body) => Object.assign(new Error(`HTTP ${status}: ${JSON.stringify(body)}`), { status, body });

afterEach(cleanup);

describe('Fitness without settings', () => {
  it('says so in plain words instead of printing the response', async () => {
    api.mockRejectedValue(failure(404, { error: 'Fitness configuration not found', code: 'FITNESS_NOT_SET_UP' }));
    render(<MantineProvider><FitnessMenu /></MantineProvider>);
    expect(await screen.findByText('Fitness is not set up yet')).toBeTruthy();
    expect(screen.queryByText(/HTTP 404/)).toBeNull();
  });

  it('still reports a real failure', async () => {
    const error = failure(500, { error: 'boom' });
    expect(isFitnessNotSetUp(error)).toBe(false);
    api.mockRejectedValue(error);
    render(<MantineProvider><FitnessMenu /></MantineProvider>);
    expect(await screen.findByText(/Error loading fitness shows: HTTP 500/)).toBeTruthy();
  });
});
