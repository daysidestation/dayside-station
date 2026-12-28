// @vitest-environment dayside-dom
import { useEffect, useState } from 'react';
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AppChrome } from '../AppChrome.jsx';
import { DismissStackProvider } from '../dismiss/DismissStackProvider.jsx';
import { Sheet } from '../Sheet.jsx';
import { Toast, ToastRegion } from '../Toast.jsx';
import { ChromeTools } from './ChromeTools.jsx';

function Assistant() {
  const [open, show] = useState(false);
  return <><button onClick={() => show(true)}>Coach</button>
    <Sheet open={open} title="Coach" onClose={() => show(false)} /></>;
}

function Fixture({ view, tools }) {
  const [active, onChange] = useState(false);
  return <AppChrome app="Life" tabs={[{ id: 'read', label: 'Read' }]} activeTab="read"
    focusMode={{ active, onChange }} tools={tools}><input key={view} aria-label={view} /></AppChrome>;
}

function mount(props) {
  const page = options => <MantineProvider><DismissStackProvider><Fixture {...options} /></DismissStackProvider></MantineProvider>;
  const result = render(page(props));
  return options => result.rerender(page(options));
}

it('restores focus and keeps playback alive', async () => {
  let mounts = 0;
  function Player() { useEffect(() => { mounts++; }, []); return null; }
  const undo = vi.fn();
  const tools = { assistant: <Assistant />, player: <Player />, feedback: <ToastRegion>
    <Toast message="Saved"><button onClick={undo}>Undo</button></Toast></ToastRegion> };
  const change = mount({ view: 'First', tools });
  const trigger = screen.getByRole('button',{name:'Coach'});
  trigger.focus();
  fireEvent.click(trigger);
  fireEvent.keyDown(screen.getByRole('dialog'),{key:'Escape'});
  await waitFor(() => expect(trigger).toHaveFocus());
  change({ view: 'Second', tools: { ...tools, assistant: null } });
  expect(screen.getByRole('textbox', { name: 'Second' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Coach' })).toBeNull();
  expect(mounts).toBe(1);
  expect(screen.queryByText('Search')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Undo'}));
  expect(undo).toHaveBeenCalledOnce();
});

it('exits focus mode without losing the current view', async () => {
  let mounts = 0;
  function Player() { useEffect(() => { mounts++; }, []); return null; }
  mount({ view: 'Draft', tools: { player: <Player />, assistant: <Assistant /> } });
  const draft = screen.getByRole('textbox');
  const enter = screen.getByRole('button',{name:'Enter focus mode'});
  fireEvent.click(enter);
  expect(screen.queryByRole('navigation')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Coach' }));
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(screen.getByRole('button',{name:'Exit focus mode'}));
  await waitFor(() => expect(enter).toHaveFocus());
  fireEvent.click(enter);
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(enter).toHaveFocus());
  expect(await screen.findByRole('navigation')).toBeVisible();
  expect(screen.getByRole('textbox')).toBe(draft);
  expect(mounts).toBe(1);
});

it('groups contextual tools and removes the toolbar when empty', () => {
  const controls = Object.fromEntries(['date','search','capture','history'].map(key => [key, <button>{key}</button>]));
  const { rerender } = render(<ChromeTools tools={controls} />);
  expect(within(screen.getByRole('toolbar')).getAllByRole('button')).toHaveLength(4);
  rerender(<ChromeTools tools={{ assistant: <button>Coach</button> }} />);
  expect(screen.queryByRole('toolbar')).toBeNull();
});

it('places notifications in the header and counts them toward the action cap', () => {
  const tools = { notifications: <button>Alerts</button> };
  const { rerender } = render(<AppChrome app="Life" tools={tools} />);
  expect(within(screen.getByRole('banner')).getByRole('button', { name: 'Alerts' })).toBeVisible();
  expect(() => rerender(<AppChrome app="Life" tools={tools} headerActions={[1, 2, 3]} />)).toThrow(/at most 3/);
});

it('preserves notification state across focus mode toggles', () => {
  function Notifications() {
    const [read, setRead] = useState(false);
    return <button onClick={() => setRead(true)}>{read ? 'All read' : 'Mark read'}</button>;
  }
  mount({ view: 'Draft', tools: { notifications: <Notifications /> } });
  fireEvent.click(screen.getByRole('button', { name: 'Mark read' }));
  fireEvent.click(screen.getByRole('button', { name: 'Enter focus mode' }));
  expect(screen.getByRole('button', { name: 'All read' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Exit focus mode' }));
  expect(screen.getByRole('button', { name: 'All read' })).toBeVisible();
});
