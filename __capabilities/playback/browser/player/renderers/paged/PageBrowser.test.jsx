import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PageBrowser, { sectionsOf } from './PageBrowser.jsx';

const pages = Array.from({ length: 8 }, (_, i) => ({ index: i + 1, url: `/api/v1/p/${i + 1}`, thumbnail: `/api/v1/p/${i + 1}?w=300`, label: `Page ${i + 1}`, description: `Page ${i + 1}` }));
const contents = [{ title: 'Tail Power', page: 3 }, { title: 'Kaziranga', page: 6 }];
const manifest = { title: 'August 2010', series: 'Example Magazine', totalPages: 8, pages, contents };
const mount = (props) => {
  const calls = { onOpen: vi.fn(), onClose: vi.fn() };
  render(<PageBrowser manifest={manifest} page={4} {...calls} {...props} />);
  return calls;
};
const press = (key) => fireEvent.keyDown(document.activeElement, { key });
afterEach(cleanup);

describe('PageBrowser', () => {
  it('divides the pages into articles', () => {
    const shape = (list) => list.map(({ title, pages: held }) => [title, held.map((page) => page.index)]);
    expect(shape(sectionsOf(pages, contents))).toEqual([[null, [1, 2]], ['Tail Power', [3, 4, 5]], ['Kaziranga', [6, 7, 8]]]);
    expect(shape(sectionsOf(pages))).toEqual([[null, [1, 2, 3, 4, 5, 6, 7, 8]]]);
  });

  it('opens on the page being read, and opens the page that is clicked', () => {
    const { onOpen } = mount();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Page 4' }));
    expect(screen.getByRole('button', { name: /Tail Power/ }).getAttribute('aria-current')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Page 7' }));
    expect(onOpen).toHaveBeenLastCalledWith(7);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Contents' })).getByRole('button', { name: /Kaziranga/ }));
    expect(onOpen).toHaveBeenLastCalledWith(6);
  });

  it('is worked with the keyboard, and keeps its keys from the reader and the screen', () => {
    const outside = vi.fn();
    window.addEventListener('keydown', outside);
    const { onOpen, onClose } = mount();
    press('ArrowRight'); press('Enter');
    expect(onOpen).toHaveBeenLastCalledWith(5);
    press(']'); press('Enter');
    expect(onOpen).toHaveBeenLastCalledWith(6);
    press('Home'); press('ArrowLeft'); press('Enter');
    expect(onOpen).toHaveBeenLastCalledWith(1);
    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(outside).not.toHaveBeenCalled();
    window.removeEventListener('keydown', outside);
  });
});
