import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';
import ConfigIndex from './ConfigIndex.jsx';

vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: vi.fn() }));
afterEach(cleanup);

it('shows the affected file, key and fix even if the file is unreadable', () => {
  const warning = {
    app: 'agenda', path: 'household/agendas/config.yml', key: 'enabled',
    code: 'config.shape.invalid', remedy: 'Use a boolean.', line: 3,
  };
  const page = () => <MantineProvider><MemoryRouter><ConfigIndex /></MemoryRouter></MantineProvider>;
  useApiResource.mockReturnValue({ data: { files: [], warnings: [warning] }, loading: false });
  const view = render(page());
  const alert = screen.getByRole('alert');
  for (const text of [warning.path, warning.key, warning.remedy, 'line 3']) expect(alert).toHaveTextContent(text);
  useApiResource.mockReturnValue({ data: { files: [], warnings: [] }, loading: false });
  view.rerender(page());
  expect(screen.queryByRole('alert')).toBeNull();
});
