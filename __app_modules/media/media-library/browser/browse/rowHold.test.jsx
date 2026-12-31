import React, { useRef } from 'react';
import { createPortal } from 'react-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { rowHoldProps } from './rowHold.js';

const open = vi.fn();
function Row() {
  const state = useRef({ timer: 0, fired: false });
  return <div data-testid="row" {...rowHoldProps(state.current, open)}>row{createPortal(<p>menu</p>, document.body)}</div>;
}
const rightClick = (node, init) => { const event = createEvent.contextMenu(node, init); fireEvent(node, event); return event; };

describe('a mouse’s right-click on a row', () => {
  const { matchMedia } = window;
  afterEach(() => { open.mockClear(); window.matchMedia = matchMedia; });

  it('opens its menu in place of the browser’s, and Shift keeps the browser’s', () => {
    window.matchMedia = () => ({ matches: false });
    render(<Row />);
    const row = screen.getByTestId('row');
    expect(rightClick(row).defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledWith(row);
    expect(rightClick(row, { shiftKey: true }).defaultPrevented).toBe(false);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('is not one inside the open menu', () => {
    window.matchMedia = () => ({ matches: false });
    render(<Row />);
    rightClick(screen.getByText('menu'));
    expect(open).not.toHaveBeenCalled();
  });
});
