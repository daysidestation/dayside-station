// @vitest-environment dayside-dom
import { MantineProvider } from '@mantine/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { AppChrome } from '../AppChrome.jsx';
import { DismissStackProvider } from '../dismiss/DismissStackProvider.jsx';

function Page(props) {
  const location = useLocation();
  return <AppChrome app="Study" {...props}>{location.pathname + location.search}</AppChrome>;
}

function mount(props) {
  render(<MemoryRouter initialEntries={['/study?lesson=42']}><MantineProvider><DismissStackProvider>
    <Page {...props} />
  </DismissStackProvider></MantineProvider></MemoryRouter>);
  return screen.getByRole('link', { name: 'Dayside Study' });
}

it('links home and routes from the branded app grid', () => {
  const trigger = mount();
  fireEvent.click(trigger);
  expect(screen.getByRole('main').textContent).toBe('/study');
  expect(fireEvent.contextMenu(trigger)).toBe(false);
  const dialog = screen.getByRole('dialog', { name: 'Dayside Station' });
  expect(dialog.textContent).toContain('Dayside Station');
  for (const link of within(dialog).getAllByRole('link')) expect(link.querySelector('svg')).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('link', { name: 'Notes' }));
  expect(screen.getByRole('main').textContent).toBe('/notes');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it.each([{ key: 'ContextMenu' }, { key: 'F10', shiftKey: true }])('opens by $key and restores focus on Escape', async key => {
  const trigger = mount();
  trigger.focus();
  fireEvent.keyDown(trigger, key);
  const first = within(screen.getByRole('dialog')).getAllByRole('link')[0];
  await waitFor(() => expect(first).toHaveFocus());
  fireEvent.keyDown(first, { key: 'Escape' });
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('allows an editor to guard both destinations', () => {
  const guard = vi.fn(event => event.preventDefault());
  const trigger = mount({ onBrandNavigate: guard });
  fireEvent.click(trigger);
  fireEvent.contextMenu(trigger);
  fireEvent.click(screen.getByRole('link', { name: 'Notes' }));
  expect(guard.mock.calls.map(([, href]) => href)).toEqual(['/study', '/notes']);
  expect(screen.getByRole('main').textContent).toBe('/study?lesson=42');
});

it('ignores cancelled touches, suppresses the long press click, then allows a fresh tap', () => {
  const trigger = mount();
  vi.useFakeTimers();
  try {
    const touch = type => fireEvent(trigger, Object.assign(new Event(type, { bubbles: true }), { pointerType: 'touch', isPrimary: true }));
    touch('pointerdown');
    touch('pointercancel');
    act(() => vi.advanceTimersByTime(600));
    expect(screen.queryByRole('dialog')).toBeNull();
    touch('pointerdown');
    act(() => vi.advanceTimersByTime(600));
    touch('pointerup');
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog')).toBeVisible();
    expect(screen.getByRole('main', { hidden: true }).textContent).toBe('/study?lesson=42');
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('dialog')).toBeNull();
    touch('pointerdown');
    touch('pointerup');
    fireEvent.click(trigger);
    expect(screen.getByRole('main').textContent).toBe('/study');
  } finally {
    vi.useRealTimers();
  }
});
