import React, { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./ItemActionRow.jsx', () => ({
  ItemActionRow: () => { const [open, setOpen] = useState(false); return <button type="button" aria-expanded={open} onClick={() => setOpen(true)}>More</button>; },
}));
import { BrowseHeader } from './BrowseHeader.jsx';

afterEach(() => vi.unstubAllGlobals());

describe('BrowseHeader', () => {
  it('a tablet turned from 600 to 960 px moves the row of actions, with the menu open on it', () => {
    const list = Object.assign(new EventTarget(), { matches: true, addListener() {}, removeListener() {} });
    vi.stubGlobal('matchMedia', () => list);
    render(<MantineProvider><BrowseHeader item={{ id: 'plex:1', title: 'Sample show', type: 'show', description: 'About it.' }} contentId="plex:1" /></MantineProvider>);
    const row = screen.getByRole('button', { name: 'More' });
    const summary = () => screen.getByText('About it.');
    fireEvent.click(row);
    expect(row.compareDocumentPosition(summary()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    act(() => { list.matches = false; list.dispatchEvent(Object.assign(new Event('change'), { matches: false })); });
    expect(row.compareDocumentPosition(summary()) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(screen.getByRole('button', { name: 'More' })).toBe(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
  });
});
