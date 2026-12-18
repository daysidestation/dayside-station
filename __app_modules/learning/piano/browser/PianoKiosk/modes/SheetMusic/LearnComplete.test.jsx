import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import LearnComplete from './LearnComplete.jsx';

describe('LearnComplete', () => {
  it('renders nothing when closed', () => {
    const { container } = render(<LearnComplete open={false} onReplay={() => {}} onPolish={() => {}} />);
    expect(container.firstChild).toBeNull();
  });

  it('shows a headline and fires Practice again / Polish it', () => {
    const onReplay = vi.fn();
    const onPolish = vi.fn();
    render(<LearnComplete open onReplay={onReplay} onPolish={onPolish} />);
    expect(screen.getByRole('dialog', { name: /complete/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /practice again/i }));
    expect(onReplay).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /polish it/i }));
    expect(onPolish).toHaveBeenCalled();
  });

  it('uses plain typography — no emoji headline, no arrow glyph on the action (C3/C4)', () => {
    render(<LearnComplete open onReplay={() => {}} onPolish={() => {}} />);
    expect(screen.getByText('You played every note!')).toBeInTheDocument(); // no 🎉
    expect(screen.getByRole('button', { name: 'Polish it' }).textContent).toBe('Polish it'); // no →
  });

  it('guided Perform: its own headline, Play again, no Polish, and no buttons at all without a replay', () => {
    const onReplay = vi.fn();
    const { unmount } = render(<LearnComplete open label="Piece complete" headline="You played the whole piece!" replayLabel="Play again" onReplay={onReplay} />);
    expect(screen.getByRole('dialog', { name: 'Piece complete' })).toBeInTheDocument();
    expect(screen.getByText('You played the whole piece!')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /polish/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Play again' }));
    expect(onReplay).toHaveBeenCalled();
    unmount();
    render(<LearnComplete open headline="Done" note="Play the first key to go again." />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Play the first key to go again.')).toBeInTheDocument();
  });
});
