import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

vi.mock('../../../../../frontend/src/modules/Admin/shared/ConfigFormWrapper.jsx', () => ({
  default: ({ children }) => children({ data: {}, setData() {} }),
}));
const { default: FinanceConfig } = await import('./FinanceConfig.jsx');

it('says its fields are not in use, and links to the budget file', () => {
  render(<MantineProvider env="test"><MemoryRouter><FinanceConfig /></MemoryRouter></MantineProvider>);
  expect(screen.getByText(/nothing reads these fields yet/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'the budget file' }).getAttribute('href')).toBe('/admin/system/config/household/finance/budget.config.yml');
});
