// @vitest-environment dayside-dom
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { AppChrome } from '../AppChrome.jsx';
import { DismissStackProvider } from '../dismiss/DismissStackProvider.jsx';
import { launcherColumns } from './DaysideWordmark.jsx';
import { PublicAuthContext } from '../../../modules/Auth/PublicAuthContext.jsx';
import GuardedLink from '../../../modules/Admin/shared/GuardedLink.jsx';
import { UnsavedGuardContext } from '../../../modules/Admin/shared/UnsavedGuardContext.jsx';

it.each([[9, 3, 3], [10, 2, 5], [8, 2, 4], [6, 3, 2], [11, 4, 3]])('lays out %i links as %i columns and %i rows', (count, columns, rows) => {
  expect(launcherColumns(count)).toBe(columns);
  expect(Math.ceil(count / columns)).toBe(rows);
});

function Page(props) {
  const location = useLocation();
  return <AppChrome app="Study" {...props}>{location.pathname + location.search}</AppChrome>;
}

function mount(props) {
  render(<MemoryRouter initialEntries={['/study?lesson=42']}><MantineProvider><DismissStackProvider>
    <Page {...props} />
  </DismissStackProvider></MantineProvider></MemoryRouter>);
  return screen.getByRole('button', { name: 'Dayside Study' });
}

it('links home and routes from the branded app grid', () => {
  const trigger = mount();
  fireEvent.click(trigger);
  expect(screen.getByRole('main', { hidden: true }).textContent).toBe('/study?lesson=42');
  expect(trigger).not.toHaveAttribute('title');
  const dialog = screen.getByRole('dialog', { name: 'Dayside Station' });
  expect(dialog.textContent).not.toContain('Dayside Station');
  expect(within(dialog).getByRole('link', { name: 'Station' })).toHaveAttribute('href', '/');
  expect(within(dialog).getByRole('link', { current: 'page' })).toHaveTextContent('Study');
  for (const link of within(dialog).getAllByRole('link')) expect(link.querySelector('svg')).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('link', { name: 'Notes' }));
  expect(screen.getByRole('main', { hidden: true }).textContent).toBe('/notes');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('toggles, dismisses outside, and restores focus on Escape', async () => {
  const trigger = mount();
  fireEvent.click(trigger);
  fireEvent.click(trigger);
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(trigger);
  fireEvent.mouseDown(document.body);
  expect(screen.queryByRole('dialog')).toBeNull();
  trigger.focus();
  fireEvent.click(trigger);
  const first = within(screen.getByRole('dialog')).getAllByRole('link')[0];
  await waitFor(() => expect(first).toHaveFocus());
  fireEvent.keyDown(first, { key: 'Escape' });
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('allows an editor to guard every destination', () => {
  const guard = vi.fn(event => event.preventDefault());
  const trigger = mount({ onBrandNavigate: guard });
  fireEvent.doubleClick(trigger);
  for (const name of ['Study', 'Notes']) {
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('link', { name }));
  }
  expect(guard.mock.calls.map(([, href]) => href)).toEqual(['/study', '/study', '/notes']);
  expect(screen.getByRole('main', { hidden: true }).textContent).toBe('/study?lesson=42');
});

it('resets the app view once for either home action', () => {
  const onHome = vi.fn();
  const trigger = mount({ onHome });
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('link', { current: 'page' }));
  expect(onHome).toHaveBeenCalledTimes(1);
  fireEvent.doubleClick(trigger);
  expect(onHome).toHaveBeenCalledTimes(2);
});

it('passes both home actions through Admin’s guarded link', () => {
  const prepareNavigation = vi.fn(() => false);
  render(<MemoryRouter initialEntries={['/admin/edit']}><MantineProvider>
    <UnsavedGuardContext.Provider value={{ prepareNavigation }}>
      <PublicAuthContext.Provider value={{ data: { browserAccess: { signedIn: true, apps: ['admin'] } } }}>
        <Page app="Admin" linkComponent={GuardedLink} />
      </PublicAuthContext.Provider>
    </UnsavedGuardContext.Provider>
  </MantineProvider></MemoryRouter>);
  const trigger = screen.getByRole('button', { name: 'Dayside Admin' });
  fireEvent.doubleClick(trigger);
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('link', { current: 'page' }));
  expect(prepareNavigation.mock.calls).toEqual([['/admin'], ['/admin']]);
  expect(screen.getByRole('main', { hidden: true }).textContent).toBe('/admin/edit');
});
