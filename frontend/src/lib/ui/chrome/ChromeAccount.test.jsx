// @vitest-environment dayside-dom
import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen } from '@testing-library/react';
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
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Sam' }));
  await screen.findByRole("button", { name: "Cancel" });
  fireEvent.click(screen.getByRole('button',{name:'Cancel'}))
  expect(requestSwitch).not.toHaveBeenCalled()
  expect(screen.getByDisplayValue('unfinished')).toBeVisible()
  expect(screen.queryByText('Settings')).toBeNull()
  expect(trigger).toHaveFocus();
});

it('offers a roster retry', () => {
  const retry = vi.fn();
  render(<MantineProvider><AppChrome title="Life" account={{ members: [], retry }} /></MantineProvider>);
  fireEvent.click(screen.getByRole('button',{name:'Retry household members'}))
  expect(retry).toHaveBeenCalledTimes(1)
});
