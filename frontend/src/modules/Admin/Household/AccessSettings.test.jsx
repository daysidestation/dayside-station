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

it('says that detailed access control is off when the station has none', () => {
  open(404);
  expect(screen.getByText('Detailed access control is turned off')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps the failure message for any other error', () => {
  open(503);
  expect(screen.getByRole('alert').textContent).toBe('Access settings unavailable.');
});
