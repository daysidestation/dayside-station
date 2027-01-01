import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';
import AppSetup from './AppSetup.jsx';

vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: vi.fn() }));
afterEach(() => { cleanup(); useApiResource.mockReset(); });

function openHandEditedApp(id, title, path) {
  const app = { id, title, path, state: 'by-hand', revision: 'old', answers: {}, questions: [] };
  useApiResource.mockReturnValue({ data: { apps: [app], people: [] } });
  render(<MantineProvider><MemoryRouter><AppSetup /></MemoryRouter></MantineProvider>);
  fireEvent.click(screen.getByText(title));
}

it('refers hand-edited OMR settings to the operator without linking to Config', () => {
  openHandEditedApp('omr-readers', 'Sheet readers', 'household/hardware/omr/readers.yml');
  expect(screen.getByText(/station operator/)).toBeTruthy();
  expect(screen.queryByText('Config')).toBeNull();
  expect(screen.queryByText('Save Sheet readers')).toBeNull();
});

it('still links hand-edited, writable settings to Config', () => {
  openHandEditedApp('school', 'School', 'household/school/school.yml');
  expect(screen.getByText('Config').getAttribute('href')).toBe('/admin/system/config');
});
