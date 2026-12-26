import React from 'react';
import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';

const resource = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
import AccessSettings from './AccessSettings.jsx';

function open(status) {
  resource.mockReturnValue({ data: null, loading: false, error: Object.assign(new Error('Not Found'), { status }), reload: vi.fn() });
  render(<MemoryRouter><MantineProvider><AccessSettings /></MantineProvider></MemoryRouter>);
}

it('points into the Access view when the station has no editors, and never says access is off', () => {
  open(404);
  expect(screen.queryByText(/turned off/)).toBeNull();
  expect(screen.getByRole('link', { name: 'Open Access' }).getAttribute('href')).toBe('/admin/access');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps the failure message for any other error', () => {
  open(503);
  expect(screen.getByRole('alert').textContent).toBe('Access settings unavailable.');
});
