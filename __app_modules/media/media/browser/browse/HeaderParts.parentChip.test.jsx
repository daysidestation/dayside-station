import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { ParentChip } from "./HeaderParts.jsx";

const chip = (parent) => render(<MantineProvider><ParentChip parent={parent} onOpen={() => {}} /></MantineProvider>);

describe('ParentChip without a picture', () => {
  it('shows a sign for the kind, never the first letter of the name', () => {
    chip({ contentId: 'plex:1', title: 'Zelda Rae', role: 'Artist', kind: 'artist', thumbnail: null });
    const art = screen.getByTestId('parent-chip-art');
    expect(art.querySelector('svg')).not.toBeNull();
    expect(art.textContent).toBe('');
    expect(screen.getByRole('button', { name: 'Artist: Zelda Rae' })).toBeInTheDocument();
  });

  it('falls back to a general sign for a kind it has no picture for', () => {
    chip({ contentId: 'plex:2', title: 'Season 2', role: 'Season', kind: 'season', thumbnail: null });
    expect(screen.getByTestId('parent-chip-art').querySelector('svg')).not.toBeNull();
  });
});
