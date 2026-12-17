import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import GameSoundSheet from './GameSoundSheet.jsx';

describe('GameSoundSheet (shared by Skyline Glider and Skyline Invaders)', () => {
  it("is the screen mixer's Games row (one sound UI): its level buttons, steps and mute move the game's level", () => {
    const onLevel = vi.fn();
    const onToggleMute = vi.fn();
    const { container } = render(<GameSoundSheet level={60} muted={false} onLevel={onLevel} onToggleMute={onToggleMute} classPrefix="skyline-invaders" testIdPrefix="skyline-invaders-sound" />);
    expect(container.querySelector('input[type="range"]')).toBeNull();
    expect(container.querySelector('.touch-volume')).toBeNull();
    expect(container.querySelector('.skyline-invaders__readout')).not.toBeNull();
    expect(screen.getByTestId('skyline-invaders-sound-readout')).toHaveTextContent('Volume 60');
    const row = screen.getByTestId('mix-row-games');
    expect(row.querySelectorAll('.mix-row__level')).toHaveLength(20);
    fireEvent.click(screen.getByRole('button', { name: 'Games 30' }));
    expect(onLevel).toHaveBeenLastCalledWith(30);
    fireEvent.click(screen.getByRole('button', { name: 'Games up' }));
    expect(onLevel).toHaveBeenLastCalledWith(65);
    fireEvent.click(screen.getByRole('button', { name: 'Games down' }));
    expect(onLevel).toHaveBeenLastCalledWith(55);
    fireEvent.click(screen.getByRole('button', { name: 'Mute Games' }));
    expect(onToggleMute).toHaveBeenCalledTimes(1);
  });

  it('a muted sheet says so and lights no level', () => {
    const { container } = render(<GameSoundSheet level={60} muted onLevel={vi.fn()} onToggleMute={vi.fn()} />);
    expect(screen.getByTestId('skyline-sound-readout')).toHaveTextContent('Muted');
    expect(screen.getByRole('button', { name: 'Unmute Games' })).toHaveAttribute('aria-pressed', 'true');
    expect(container.querySelectorAll('.mix-row__level.is-on')).toHaveLength(0);
  });

  it('a step never leaves the 0..100 range', () => {
    const onLevel = vi.fn();
    render(<GameSoundSheet level={100} muted={false} onLevel={onLevel} onToggleMute={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Games up' }));
    expect(onLevel).toHaveBeenLastCalledWith(100);
  });
});
