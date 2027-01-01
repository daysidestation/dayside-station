// A right-click, a press and hold, or the menu key on any title opens its menu there; Shift leaves the browser its own.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const h = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('./useItemVerbs.jsx', async (real) => ({ ...await real(), useItemVerbs: () => ({ run: h.run, overlays: null }) }));

import { CoverArt } from '../shared/CoverArt.jsx';
import { OwnCover } from '../shared/OwnCover.jsx';
import { ItemMenu } from './ItemMenu.jsx';
import { TitleMenuProvider } from './TitleMenu.jsx';
import { titleProps } from './titleAt.js';

const film = { id: 'plex:1', title: 'Sample Film', type: 'movie', itemType: 'leaf' };
const other = { id: 'plex:2', title: 'Other Film', type: 'movie', itemType: 'leaf' };
const onOpen = vi.fn();
const onVerb = vi.fn();

const show = (children) => render(<MantineProvider><TitleMenuProvider><main>{children}</main></TitleMenuProvider></MantineProvider>);
const Cover = ({ item }) => <li><button type="button" onClick={onOpen}><CoverArt item={item} /><span>{item.title}</span></button></li>;
const menu = () => screen.queryByTestId('title-menu-menu');
const rightClick = (target, more) => fireEvent.contextMenu(target, { clientX: 40, clientY: 60, ...more });
const touch = (target, type, at = {}) => fireEvent(target, Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 10, clientY: 10, ...at }), { pointerType: 'touch', isPrimary: true }));

beforeEach(() => { [h.run, onOpen, onVerb].forEach((fn) => fn.mockReset()); });
afterEach(() => { vi.useRealTimers(); });

describe('the menu of a title', () => {
  it('a right-click on a cover or on its words opens it, named, and not the page; one press plays', async () => {
    show(<ul><Cover item={film} /><Cover item={other} /></ul>);
    expect(rightClick(screen.getByText('Sample Film'))).toBe(false);
    expect(await screen.findByTestId('title-menu-menu-title')).toHaveTextContent('Sample Film');
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('title-menu-verb-playHere'));
    expect(h.run).toHaveBeenCalledWith('playHere', expect.objectContaining({ id: 'plex:1' }));
    expect(menu()).toBeNull();
  });

  it('with Shift held, on an empty part of the list and in a field, the browser keeps its own', () => {
    show(<><ul data-testid="list"><Cover item={film} /></ul><input aria-label="words" /></>);
    expect(rightClick(screen.getByText('Sample Film'), { shiftKey: true })).toBe(true);
    expect(rightClick(screen.getByTestId('list'))).toBe(true);
    expect(rightClick(screen.getByLabelText('words'))).toBe(true);
    expect(menu()).toBeNull();
  });

  it('beside a ⋯ it is that menu, with all the row knows', async () => {
    show(<ul><li><button type="button"><CoverArt item={film} />words</button><ItemMenu item={film} onVerb={onVerb} testId="row" removable watched /></li></ul>);
    rightClick(screen.getByText('words'));
    fireEvent.click(await screen.findByTestId('title-menu-verb-more-more'));
    fireEvent.click(screen.getByTestId('title-menu-verb-hide'));
    expect(onVerb).toHaveBeenCalledWith('hide');
    expect(h.run).not.toHaveBeenCalled();
  });

  it('a row says itself which title it is, before the picture in it', async () => {
    show(<div {...titleProps(other)}><CoverArt item={film} testId="art" /></div>);
    rightClick(screen.getByTestId('art'));
    expect(await screen.findByTestId('title-menu-menu-title')).toHaveTextContent('Other Film');
  });

  it('on a title’s own page its cover has it, and the words beside keep the browser’s', async () => {
    const { container } = show(<div><OwnCover item={film} /><p>What it is about</p></div>);
    expect(rightClick(screen.getByText('What it is about'))).toBe(true);
    expect(rightClick(container.querySelector('.own-cover'))).toBe(false);
    expect(await screen.findByTestId('title-menu-menu-title')).toHaveTextContent('Sample Film');
  });

  it.each([['ContextMenu', {}], ['F10', { shiftKey: true }]])('%s opens it for the focused title, and Escape gives the focus back', async (key, more) => {
    show(<ul><Cover item={film} /></ul>);
    const cover = screen.getByRole('button');
    cover.focus();
    fireEvent.keyDown(cover, { key, ...more });
    const dropdown = await screen.findByTestId('title-menu-menu');
    fireEvent.keyDown(dropdown, { key: 'Escape' });
    expect(menu()).toBeNull();
    expect(cover).toHaveFocus();
  });

  it('half a second of holding opens it, and the release does not open the page', () => {
    vi.useFakeTimers();
    show(<ul><Cover item={film} /></ul>);
    const cover = screen.getByRole('button');
    touch(cover, 'pointerdown');
    act(() => { vi.advanceTimersByTime(499); });
    expect(menu()).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(menu()).not.toBeNull();
    touch(cover, 'pointerup');
    fireEvent.click(cover);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('a tap, and a finger that moves on, open no menu', () => {
    vi.useFakeTimers();
    show(<ul><Cover item={film} /></ul>);
    const cover = screen.getByRole('button');
    touch(cover, 'pointerdown');
    touch(cover, 'pointermove', { clientY: 40 });
    act(() => { vi.advanceTimersByTime(600); });
    touch(cover, 'pointerup');
    touch(cover, 'pointerdown');
    touch(cover, 'pointerup');
    fireEvent.click(cover);
    act(() => { vi.advanceTimersByTime(600); });
    expect(menu()).toBeNull();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
