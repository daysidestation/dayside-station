import { MantineProvider } from '@mantine/core';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: vi.fn(async () => ({ items: [] })) }));
vi.mock('../shared/ConfigFormWrapper.jsx', () => ({ default: ({ children }) => children({ data: {}, setData() {} }) }));
import TextEditionsConfig from './TextEditionsConfig.jsx';

it('says what the page is for when no text has a second edition', async () => {
  render(<MantineProvider><TextEditionsConfig /></MantineProvider>);
  expect(await screen.findByText('No text here has more than one edition')).toBeVisible();
  expect(screen.getByText(/this page is where you choose/)).toBeVisible();
});
