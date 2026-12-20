import React from 'react';
import { MantineProvider } from '@mantine/core';
import { it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import ListsFolder from './ListsFolder.jsx';

vi.mock('../../../../frontend/src/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(async () => {
    throw Object.assign(new Error('refused'), {
      status: 403,
      body: { code: 'resource_moved', adminUrl: '/admin/content/agendas/meeting' },
    });
  }),
}));

it('stays on a refused list without offering or following another address', async () => {
  render(
    <MantineProvider env="test">
      <MemoryRouter initialEntries={['/admin/content/lists/menus/meeting']}>
        <Routes>
          <Route path="/admin/content/lists/:type/:name" element={<ListsFolder agendasIndexUrl="/admin/content/agendas" />} />
          <Route path="/admin/content/agendas/:id" element={<div>Agenda owner</div>} />
        </Routes>
      </MemoryRouter>
    </MantineProvider>
  );
  await screen.findByText('Could not load the list');
  expect(screen.queryByText('Agenda owner')).toBeNull();
  expect(screen.queryByText('Browse agendas')).toBeNull();
});
