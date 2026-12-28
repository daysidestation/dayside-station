// @vitest-environment dayside-dom
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { AppChrome } from '../AppChrome.jsx';
import { DismissStackProvider } from '../dismiss/DismissStackProvider.jsx';
import { Sheet } from '../Sheet.jsx';

function fixture(commands, nested = false, closeNested) {
  return <MemoryRouter><MantineProvider><DismissStackProvider>
    <AppChrome app="Life" commands={commands}><textarea /><button>Trigger</button>
      <Sheet open={nested} title="Details" onClose={closeNested} />
    </AppChrome>
  </DismissStackProvider></MantineProvider></MemoryRouter>;
}

it.each(['ctrlKey','metaKey'])('respects editing with %s', async modifier => {
  const run = vi.fn();
  render(fixture([{ id: 'log', label: 'Log', kind: 'action', enabled: true, run },
    { id: 'admin', label: 'Admin', kind: 'app', enabled: false, shortcut: 'A', run }]));
  const key = {key:'k',[modifier]:true};
  fireEvent.keyDown(screen.getByRole('textbox'),key);
  expect(screen.queryByRole('dialog')).toBeNull();
  const trigger = screen.getByText('Trigger');
  trigger.focus();
  fireEvent.keyDown(document.body,key);
  expect(screen.getByRole('dialog')).toBeVisible();
  expect(screen.queryByText('Admin')).toBeNull();
  fireEvent.keyDown(screen.getByRole('dialog'),{key:'Escape'});
  await waitFor(() => expect(trigger).toHaveFocus());
  fireEvent.keyDown(document.body,{key:'?'});
  expect(screen.getByRole('dialog')).toBeVisible();
  expect(screen.queryByText('Admin')).toBeNull();
  fireEvent.keyDown(screen.getByRole('dialog'),{key:'Escape'});
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(run).not.toHaveBeenCalled();
});

it('tracks app permissions in the logo and palette, and runs a selection once', async () => {
  const run = vi.fn();
  const apps = ['Life', 'Admin'].map((label, i) => ({ id: label, label, kind: 'app', enabled: !i, run }));
  const view = render(fixture(apps));
  const switcher = screen.getByRole('button', { name: 'Switch app' });
  expect(switcher).toHaveAccessibleDescription('Life');
  fireEvent.click(switcher);
  expect(await screen.findByRole('menuitem', { name: 'Life' })).toBeVisible();
  expect(screen.queryByText('Admin')).toBeNull();
  fireEvent.keyDown(screen.getByRole('menuitem'), { key: 'Escape' });
  fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
  expect(screen.getByRole('button', { name: 'Life' })).toBeVisible();
  view.rerender(fixture(apps.map(entry => ({ ...entry, enabled: !entry.enabled }))));
  expect(screen.queryByRole('button', { name: 'Life' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Admin' }));
  expect(run).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('leaves Escape to the newest sheet', async () => {
  const commands = [{ id: 'log', label: 'Log', kind: 'page', enabled: true, run: vi.fn() }];
  const view = render(fixture(commands));
  fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
  const closeNested = vi.fn(() => view.rerender(fixture(commands)));
  view.rerender(fixture(commands, true, closeNested));
  fireEvent.keyDown(screen.getByRole('dialog', { name: 'Details' }), { key: 'Escape' });
  await waitFor(() => expect(closeNested).toHaveBeenCalledTimes(1));
  expect(screen.getByRole('dialog', { name: 'Commands' })).toBeVisible();
  fireEvent.keyDown(document.body, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});
