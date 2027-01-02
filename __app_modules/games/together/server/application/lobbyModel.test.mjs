import { describe, expect, it } from 'vitest';
import { lobbyFor } from './lobbyModel.mjs';

const roster = [{ id: 'kiosk', name: 'Piano' }, { id: 'office-tv', name: 'Office' }];
const screens = (reach = {}) => ({ list: () => roster, reach: async (id) => reach[id] ?? { ok: true } });
const inv = (over) => ({ id: 'i1', title: 'chess', state: 'waiting', from: { screenId: 'office-tv' }, to: { screenId: 'kiosk' }, ...over });

describe('lobbyFor', () => {
  it('lists the waiting player, then the screens to invite, then the computer', async () => {
    const lobby = await lobbyFor({ title: 'chess', screenId: 'kiosk', invitations: [inv()], screens: screens() });
    expect(Object.keys(lobby)).toEqual(['waiting', 'invite', 'computer']);
    expect(lobby.waiting.map((i) => i.id)).toEqual(['i1']);
    expect(lobby.invite).toEqual([{ screenId: 'office-tv', name: 'Office', available: true }]);
    expect(lobby.computer).toBe(true);
  });

  it('marks an off screen with its reason', async () => {
    const lobby = await lobbyFor({ title: 'chess', screenId: 'kiosk', invitations: [], screens: screens({ 'office-tv': { ok: false, why: 'off' } }) });
    expect(lobby.invite).toEqual([{ screenId: 'office-tv', name: 'Office', available: false, because: 'The office is off' }]);
  });

  it('marks an unreachable screen', async () => {
    const lobby = await lobbyFor({ title: 'chess', screenId: 'office-tv', invitations: [], screens: screens({ kiosk: { ok: false, why: 'unreachable' } }) });
    expect(lobby.invite[0]).toMatchObject({ screenId: 'kiosk', available: false, because: "The piano can't be reached" });
  });

  it('never offers the asking screen as its own target', async () => {
    const lobby = await lobbyFor({ title: 'chess', screenId: 'kiosk', invitations: [], screens: screens() });
    expect(lobby.invite.map((i) => i.screenId)).not.toContain('kiosk');
  });

  it('has nobody waiting when there is no invitation for this title and screen', async () => {
    const invitations = [
      inv({ id: 'other-title', title: 'checkers' }),
      inv({ id: 'other-screen', to: { screenId: 'office-tv' } }),
      inv({ id: 'answered', state: 'declined' }),
    ];
    const lobby = await lobbyFor({ title: 'chess', screenId: 'kiosk', invitations, screens: screens() });
    expect(lobby.waiting).toEqual([]);
  });
});
