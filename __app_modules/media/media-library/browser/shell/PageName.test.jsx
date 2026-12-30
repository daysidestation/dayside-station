import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NavProvider, useNav } from './NavProvider.jsx';
import { PageName } from './PageName.jsx';

let nav;
const Probe = () => { nav = useNav(); return null; };
const open = () => render(<NavProvider><Probe /><PageName /></NavProvider>);
const said = () => screen.getByTestId('page-name').textContent;

beforeEach(() => { document.title = 'Before'; window.history.replaceState(null, '', '/library'); });
afterEach(() => window.history.replaceState(null, '', '/'));

describe('PageName', () => {
  it('names the page first, also after Back, and gives the title back when the Library closes', async () => {
    const { unmount } = open();
    expect(document.title).toBe('Today · Dayside Library');
    act(() => nav.push('catalog', { path: 'plex/movies', label: 'Movies' }));
    expect(document.title).toBe('Movies · Dayside Library');
    act(() => nav.push('history'));
    expect(document.title).toBe('History · Dayside Library');
    act(() => nav.pop());
    await waitFor(() => expect(document.title).toBe('Movies · Dayside Library'));
    expect(said()).toBe('Movies');
    unmount();
    expect(document.title).toBe('Before');
  });

  it('says a page once: not the first, and one opened by its id when its name is known', () => {
    open();
    expect(said()).toBe('');
    act(() => nav.push('catalog', {}));
    expect(said()).toBe('Catalog');
    act(() => nav.push('item', { contentId: 'plex:1' }));
    expect(document.title).toBe('Dayside Library');
    expect(said()).toBe('Catalog');
    act(() => nav.nameEntry('Sample film'));
    expect(document.title).toBe('Sample film · Dayside Library');
    expect(said()).toBe('Sample film');
  });

  it('an address that leads nowhere has a name too', () => {
    window.history.replaceState(null, '', '/library/nowhere/at/all');
    open();
    expect(document.title).toBe('Not in the Library · Dayside Library');
  });
});
