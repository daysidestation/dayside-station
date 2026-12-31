import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider, Menu } from '@mantine/core';
import { ContextMenu } from './ContextMenu.jsx';

const show = (props) => render(<MantineProvider><ContextMenu {...props} /></MantineProvider>);

describe('ContextMenu', () => {
  it('shows its items at the pointer; choosing one closes the menu, then runs it', () => {
    const onClose = vi.fn(); const play = vi.fn(); const del = vi.fn();
    show({ at: { x: 40, y: 60 }, onClose, items: [{ title: 'O Little Town' }, { label: 'Play segment', onSelect: play, keys: 'P' }, 'divider', { label: 'Delete', onSelect: del, danger: true, disabled: true }] });
    expect(screen.getByText('O Little Town')).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Delete/ }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('menuitem', { name: /Play segment/ }));
    expect(onClose).toHaveBeenCalled();
    expect(play).toHaveBeenCalledTimes(1);
    expect(del).not.toHaveBeenCalled();
  });
  it('takes entries of its owner\'s own form, and Tab closes it', () => {
    const onClose = vi.fn();
    show({ at: { x: 40, y: 60 }, onClose, children: <Menu.Item>Play here</Menu.Item> });
    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Play here' }), { key: 'Tab' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('renders nothing open when `at` is null', () => {
    show({ at: null, onClose: () => {}, items: [{ label: 'Play segment' }] });
    expect(screen.queryByRole('menuitem')).toBeNull();
  });
});
