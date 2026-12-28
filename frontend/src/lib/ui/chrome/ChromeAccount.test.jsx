// @vitest-environment dayside-dom
import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { it, vi, expect } from 'vitest';
import { AppChrome } from '../AppChrome.jsx';

it('keeps the draft when a switch is cancelled', async () => {
  const requestSwitch = vi.fn();
  render(<MantineProvider><AppChrome title="Life" account={{
    currentId: 'bob', members: [{ id: 'bob', name: 'Bob' }, { id: 'sam', name: 'Sam' }],
    dirty: true, requestSwitch,
  }}>
    <input defaultValue="unfinished" />
  </AppChrome></MantineProvider>);
  const trigger = screen.getByRole('button', { name: 'Switch household member' });
  fireEvent.click(trigger);
  await screen.findByRole('menuitem', { name: 'Sam' });
  expect(screen.queryByText('Settings')).toBeNull();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Sam' }));
  await screen.findByRole("button", { name: "Cancel" });
  fireEvent.click(screen.getByRole('button',{name:'Cancel'}))
  expect(requestSwitch).not.toHaveBeenCalled()
  expect(screen.getByDisplayValue('unfinished')).toBeVisible()
  expect(trigger).toHaveFocus();
});

it('offers a roster retry', () => {
  const retry = vi.fn();
  render(<MantineProvider><AppChrome title="Life" account={{ members: [], retry }} /></MantineProvider>);
  fireEvent.click(screen.getByRole('button',{name:'Retry household members'}))
  expect(retry).toHaveBeenCalledTimes(1)
});

it('keeps identity and authorized settings during roster failure', async () => {
  const settings = vi.fn();
  const retry = vi.fn();
  render(<MantineProvider><AppChrome title="Life" account={{
    currentId: 'bob', currentName: 'Bob', members: [], settings, retry,
  }} /></MantineProvider>);
  expect(screen.getByText('Bob')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Account' }));
  expect(await screen.findByRole('menuitem', { name: 'Settings' })).toBeVisible();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Retry household members' }));
  expect(retry).toHaveBeenCalledTimes(1);
});

it('shows a single member’s name and an opt-in appearance action', () => {
  render(<MantineProvider><AppChrome title="Life" appearance account={{
    currentId: 'bob', members: [{ id: 'bob', name: 'Bob' }],
  }} /></MantineProvider>);
  expect(screen.getByText('Bob')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Appearance' })).toBeVisible();
});

it('cancels a pending switch when the roster becomes unavailable', async () => {
  const requestSwitch = vi.fn();
  const account = {
    currentId: 'bob', members: [{ id: 'bob', name: 'Bob' }, { id: 'sam', name: 'Sam' }],
    dirty: true, requestSwitch, settings: vi.fn(),
  };
  const fixture = retry => (
    <MantineProvider>
      <AppChrome title="Life" account={{ ...account, retry }}>
        <input defaultValue="unfinished" />
      </AppChrome>
    </MantineProvider>
  );
  const { rerender } = render(fixture());
  fireEvent.click(screen.getByRole('button', { name: 'Switch household member' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Sam' }));
  const confirm = await screen.findByRole('button', { name: 'Switch' });
  rerender(fixture(vi.fn()));
  fireEvent.click(confirm);
  expect(requestSwitch).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue('unfinished')).toBeVisible();
  rerender(fixture());
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it.each([true, false])('drops the previous owner’s switch state when dirty is %s', async dirty => {
  const requestSwitch = vi.fn().mockResolvedValue(false);
  const members = ['Bob', 'Sam', 'Ann'].map(name => ({ id: name, name }));
  const fixture = currentId => <MantineProvider>
    <AppChrome title="Life" account={{ currentId, members, requestSwitch, dirty }} />
  </MantineProvider>;
  const { rerender } = render(fixture('Bob'));
  fireEvent.click(screen.getByRole('button', { name: 'Switch household member' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Sam' }));
  if (dirty) await screen.findByRole('dialog');
  else await waitFor(() => expect(requestSwitch).toHaveBeenCalledWith('Sam'));
  rerender(fixture('Ann'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'Switch household member' }));
  await screen.findByRole('menuitem', { name: 'Bob' });
  expect(screen.queryByRole('menuitem', { name: 'Retry switch' })).toBeNull();
});
