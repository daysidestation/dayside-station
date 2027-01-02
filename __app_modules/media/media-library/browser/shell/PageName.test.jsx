import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NavProvider, useNav } from './NavProvider.jsx';
import { PageName } from './PageName.jsx';
import { MantineProvider } from '@mantine/core';
import { NotFoundView } from './NotFoundView.jsx';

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

  it('withdraws a learned shelf name without dropping an independent navigation label', () => {
    open();
    act(() => nav.push('catalog', { shelf: 'films' }));
    act(() => nav.nameEntry('Private films', 'films'));
    expect(document.title).toBe('Private films · Dayside Library');
    expect(said()).toBe('Private films');
    act(() => nav.nameEntry(null, 'films'));
    expect(document.title).toBe('Dayside Library');
    expect(said()).toBe('');
    expect(window.history.state.mediaNavStack.at(-1).params).not.toHaveProperty('shelfTitle', 'Private films');
    act(() => nav.push('item', { contentId: 'plex:1' }));
    expect(said()).toBe('');
    act(() => nav.push('catalog', { shelf: 'music', label: 'Known label' }));
    act(() => nav.nameEntry(null, 'music'));
    expect(document.title).toBe('Known label · Dayside Library');
  });

  it('an address that leads nowhere has a name too', () => {
    window.history.replaceState(null, '', '/library/nowhere/at/all');
    open();
    expect(document.title).toBe('Not in the Library · Dayside Library');
  });

  it('so has a page whose item is missing, while it is; what it was called stays with its entry', () => {
    window.history.replaceState(null, '', '/library/item/plex:404');
    const Page = ({ gone }) => (useNav().view === 'item' && gone ? <NotFoundView /> : null);
    const page = (gone) => <MantineProvider><NavProvider><Probe /><PageName /><Page gone={gone} /></NavProvider></MantineProvider>;
    const { rerender } = render(page(true));
    expect(document.title).toBe('Not in the Library · Dayside Library');
    act(() => nav.push('history'));
    expect(document.title).toBe('History · Dayside Library');
    expect(said()).toBe('History');
    act(() => nav.push('item', { contentId: 'plex:404', label: 'Arrival' }));
    expect(document.title).toBe('Not in the Library · Dayside Library');
    expect(nav.params.label).toBe('Arrival');
    rerender(page(false));
    expect(document.title).toBe('Arrival · Dayside Library');
  });
});
