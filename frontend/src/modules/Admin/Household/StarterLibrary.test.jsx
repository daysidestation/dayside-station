import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { expect, it, vi } from 'vitest';

vi.mock('../../../lib/hooks/useApiResource.js', () => ({
  useApiResource: () => ({ data: null, loading: false, error: Object.assign(new Error('Not found'), { status: 404 }), reload() {} }),
}));
const { default: StarterLibrary } = await import('./StarterLibrary.jsx');

it('says why there are no packs when the station has no Starter Library', () => {
  render(<MantineProvider env="test"><StarterLibrary /></MantineProvider>);
  expect(screen.getByText('No Starter Library is set up on this station.')).toBeTruthy();
  expect(screen.getByText(/settings do not name one/)).toBeTruthy();
});
