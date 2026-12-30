import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { expect, it, vi } from 'vitest';
import { SetupGuide } from './SetupGuide.jsx';
import { DaysideAPI } from '../../../lib/api.mjs';

vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: vi.fn(async () => ({})) }));

it('remembers interests without requesting downloads', async () => {
  const reload = vi.fn();
  render(<MemoryRouter><MantineProvider env="test">
    <SetupGuide progress={{ step: 'services', interests: [], revision: 'v1' }} reload={reload} apps={[]} />
  </MantineProvider></MemoryRouter>);
  fireEvent.click(screen.getByLabelText('Fitness'));
  fireEvent.click(screen.getByText('Choose starter content'));
  await waitFor(() => expect(reload).toHaveBeenCalled());
  expect(DaysideAPI.mock.calls).toEqual([['api/v1/admin/setup/onboarding', { revision: 'v1', answers: { step: 'library', interests: ['fitness'] } }, 'POST']]);
});
