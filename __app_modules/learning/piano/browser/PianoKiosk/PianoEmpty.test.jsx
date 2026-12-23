import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import PianoEmpty from './PianoEmpty.jsx';
import ScoreGrid from './modes/SheetMusic/ScoreGrid.jsx';
import AlbumGrid from './modes/Music/AlbumGrid.jsx';

vi.mock('./usePianoList.js', () => ({ default: () => ({ data: [], error: 'HTTP 404 {"error":"Unknown source"}' }) }));

describe('empty and failed piano lists', () => {
  it('shows a title with its hint', () => {
    render(<PianoEmpty title="Exercises unavailable" hint="The exercise workspace could not be loaded." />);
    expect(screen.getByText('Exercises unavailable')).toBeTruthy();
    expect(screen.getByText('The exercise workspace could not be loaded.')).toBeTruthy();
  });

  it('words a failed sheet music or album list plainly', () => {
    render(<ScoreGrid groups={[{ label: null, ref: 'x', listPath: 'api/v1/list/x' }]} onSelect={() => {}} />);
    expect(screen.getByText('The sheet music could not be loaded.')).toBeTruthy();
    render(<AlbumGrid music={{ collection: '1' }} onSelect={() => {}} />);
    expect(screen.getByText('The music could not be loaded.')).toBeTruthy();
    expect(screen.queryByText(/HTTP/)).toBeNull();
  });
});
