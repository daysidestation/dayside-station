// @vitest-environment dayside-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const together = vi.hoisted(() => {
  const api = { lobby: vi.fn(), invite: vi.fn(), cancel: vi.fn() };
  return { api, refresh: vi.fn(async () => {}), handle: { api, out: null, refresh: null } };
});
together.handle.refresh = together.refresh;
vi.mock('../../../../games/together/browser/together.mjs', () => ({
  setHandoff: vi.fn(),
  useTogether: () => together.handle,
}));

import ChessLobby from './ChessLobby.jsx';
import { SELECTION_NOTES } from '../game-platform/input/useNoteSelection.js';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const lobbyWith = (...invite) => together.api.lobby.mockResolvedValue({ lobby: { invite } });
const labels = () => screen.getAllByRole('button').map((button) => button.querySelector('b')?.textContent);

describe('the chess lobby', () => {
  it('lists the invites, then "Let a visitor join", then "Play the computer"', async () => {
    lobbyWith({ screenId: 'office', name: 'Office', available: true }, { screenId: 'den', name: 'Den', available: false, because: 'The den is off' });
    render(<ChessLobby screenId="piano" player={null} activeNotes={null} onComputer={vi.fn()} onPerson={vi.fn()} onVisitor={vi.fn()} />);
    await screen.findByText('Invite the office');
    expect(labels()).toEqual(['Invite the office', 'Invite the den', 'Let a visitor join', 'Play the computer']);
  });

  it('opens the visitor offer by tap and by its own note slot, without calling the invitation routes', async () => {
    lobbyWith({ screenId: 'office', name: 'Office', available: true });
    const onVisitor = vi.fn();
    const view = render(<ChessLobby screenId="piano" player={null} activeNotes={null} onComputer={vi.fn()} onPerson={vi.fn()} onVisitor={onVisitor} />);
    const visitor = await screen.findByRole('button', { name: /Let a visitor join/ });
    // Invite the office takes the first slot, the visitor the second, the computer the third.
    expect(visitor.querySelector('.chess-choices__key').textContent).toMatch(/^D4$/);
    fireEvent.click(visitor);
    expect(onVisitor).toHaveBeenCalledTimes(1);
    expect(together.api.invite).not.toHaveBeenCalled();

    const held = (note) => new Map([[note, { velocity: 80, timestamp: Date.now() }]]);
    view.rerender(<ChessLobby screenId="piano" player={null} activeNotes={held(SELECTION_NOTES[1])} onComputer={vi.fn()} onPerson={vi.fn()} onVisitor={onVisitor} />);
    await waitFor(() => expect(onVisitor.mock.calls.length).toBeGreaterThan(1));
  });

  it('has no visitor choice when the host cannot open one', async () => {
    lobbyWith({ screenId: 'office', name: 'Office', available: true });
    render(<ChessLobby screenId="piano" player={null} activeNotes={null} onComputer={vi.fn()} onPerson={vi.fn()} />);
    await screen.findByText('Invite the office');
    expect(labels()).toEqual(['Invite the office', 'Play the computer']);
  });
});
