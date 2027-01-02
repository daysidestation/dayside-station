import { describe, expect, it, vi } from 'vitest';
import { LiveChessService } from './LiveChessService.mjs';
import { ScreenInvitations } from './ScreenInvitations.mjs';

const KID_A = { id: 'kid-a', name: 'Kid A' };
const KID_B = { id: 'kid-b', name: 'Kid B' };
const SCREENS = [{ id: 'piano', name: 'Piano' }, { id: 'office', name: 'Office' }];

function harness() {
  let now = Date.parse('2027-01-02T16:00:00Z');
  let n = 0;
  const live = new LiveChessService({
    clock: () => now, idFactory: () => `g${++n}`, isHousehold: (id) => ['kid-a', 'kid-b', 'guest'].includes(id),
  });
  const invitations = new ScreenInvitations({ screens: SCREENS, liveChess: live, clock: () => now, logger: { info: vi.fn(), warn: vi.fn() } });
  const advance = (ms) => { now += ms; };
  const bothHere = () => { invitations.hello('piano', { player: KID_A }); invitations.hello('office', { player: KID_B }); };
  const offerFrom = async (host, deviceId) => (await live.offer({ host, deviceId })).id;
  return { live, invitations, advance, bothHere, offerFrom };
}
const code = async (promise) => promise.then(() => null, (error) => error.code);

describe('ScreenInvitations', () => {
  it('lists the other screen as unavailable, with a reason, until it checks in', () => {
    const h = harness();
    const view = h.invitations.hello('piano', { player: KID_A });
    expect(view.screens).toEqual([{ id: 'office', name: 'Office', available: false, player: null, reason: 'The office is off' }]);
    h.invitations.hello('office', { player: KID_B });
    expect(h.invitations.hello('piano', { player: KID_A }).screens[0]).toMatchObject({ available: true, player: KID_B });
    h.advance(11_000);
    expect(h.invitations.hello('piano', { player: KID_A }).screens[0].available).toBe(false);
  });

  it('refuses to invite a screen that is off', async () => {
    const h = harness();
    h.invitations.hello('piano', { player: KID_A });
    const gameId = await h.offerFrom(KID_A, 'piano');
    await expect(h.invitations.invite({ title: 'chess', from: 'piano', to: 'office', player: KID_A, gameId })).rejects.toMatchObject({ code: 'screen_unavailable', message: 'The office is off' });
  });

  it('shows the invitation to the other screen at once, and Play starts the game on both', async () => {
    const h = harness();
    h.bothHere();
    const gameId = await h.offerFrom(KID_A, 'piano');
    const sent = await h.invitations.invite({ title: 'chess', from: 'piano', to: 'office', player: KID_A, gameId });
    expect(sent.state).toBe('pending');
    const shown = h.invitations.hello('office', { player: KID_B }).incoming;
    expect(shown).toMatchObject({ id: sent.id, from: { screenName: 'Piano', player: KID_A } });
    const answered = await h.invitations.answer(sent.id, { screenId: 'office', yes: true, player: KID_B });
    expect(answered.state).toBe('accepted');
    expect(h.live.get(gameId)).toMatchObject({ state: 'playing', guest: { id: 'kid-b' } });
    expect(h.invitations.hello('piano', { player: KID_A }).outgoing.state).toBe('accepted');
    expect(h.invitations.hello('office', { player: KID_B }).incoming).toBeNull();
  });

  it('Not now tells the inviter, and withdraws the open game', async () => {
    const h = harness();
    h.bothHere();
    const gameId = await h.offerFrom(KID_A, 'piano');
    const sent = await h.invitations.invite({ title: 'chess', from: 'piano', to: 'office', player: KID_A, gameId });
    await h.invitations.answer(sent.id, { screenId: 'office', yes: false });
    expect(h.invitations.hello('piano', { player: KID_A }).outgoing.state).toBe('declined');
    await Promise.resolve();
    expect(h.live.get(gameId).state).toBe('ended');
  });

  it('can be cancelled by the inviter only, and then leaves the invited screen', async () => {
    const h = harness();
    h.bothHere();
    const gameId = await h.offerFrom(KID_A, 'piano');
    const sent = await h.invitations.invite({ title: 'chess', from: 'piano', to: 'office', player: KID_A, gameId });
    expect(await code(h.invitations.cancel(sent.id, { screenId: 'office' }))).toBe('not_your_invitation');
    await h.invitations.cancel(sent.id, { screenId: 'piano' });
    expect(h.invitations.hello('office', { player: KID_B }).incoming).toBeNull();
    expect(await code(h.invitations.answer(sent.id, { screenId: 'office', yes: true, player: KID_B }))).toBe('not_pending');
  });

  it('runs out after two minutes', async () => {
    const h = harness();
    h.bothHere();
    const gameId = await h.offerFrom(KID_A, 'piano');
    const sent = await h.invitations.invite({ title: 'chess', from: 'piano', to: 'office', player: KID_A, gameId });
    h.advance(119_000);
    h.bothHere();
    expect(h.invitations.hello('office', { player: KID_B }).incoming?.id).toBe(sent.id);
    h.advance(2_000);
    h.bothHere();
    expect(h.invitations.hello('office', { player: KID_B }).incoming).toBeNull();
    expect(h.invitations.hello('piano', { player: KID_A }).outgoing.state).toBe('expired');
  });

  it('inviting again replaces the earlier invitation from that screen', async () => {
    const h = harness();
    h.bothHere();
    const gameId = await h.offerFrom(KID_A, 'piano');
    const first = await h.invitations.invite({ title: 'chess', from: 'piano', to: 'office', player: KID_A, gameId });
    const second = await h.invitations.invite({ title: 'chess', from: 'piano', to: 'office', player: KID_A, gameId });
    expect(h.invitations.hello('office', { player: KID_B }).incoming.id).toBe(second.id);
    expect(await code(h.invitations.answer(first.id, { screenId: 'office', yes: true, player: KID_B }))).toBe('not_pending');
  });

  it('puts two screens that invite each other in one game', async () => {
    const h = harness();
    h.bothHere();
    const pianoGame = await h.offerFrom(KID_A, 'piano');
    await h.invitations.invite({ title: 'chess', from: 'piano', to: 'office', player: KID_A, gameId: pianoGame });
    const officeGame = await h.offerFrom(KID_B, 'office');
    const crossed = await h.invitations.invite({ title: 'chess', from: 'office', to: 'piano', player: KID_B, gameId: officeGame });
    expect(crossed).toMatchObject({ crossed: true, gameId: pianoGame, state: 'accepted' });
    expect(h.live.get(pianoGame)).toMatchObject({ state: 'playing', guest: { id: 'kid-b' } });
    await Promise.resolve();
    expect(h.live.get(officeGame).state).toBe('ended');
    expect(h.invitations.hello('office', { player: KID_B }).incoming).toBeNull();
  });

  it('seats an unnamed screen as the guest', async () => {
    const h = harness();
    h.bothHere();
    const gameId = await h.offerFrom(KID_A, 'piano');
    const sent = await h.invitations.invite({ title: 'chess', from: 'piano', to: 'office', player: KID_A, gameId });
    await h.invitations.answer(sent.id, { screenId: 'office', yes: true });
    expect(h.live.get(gameId).guest).toMatchObject({ id: 'guest' });
  });

  it('says the game is gone when the inviter left before the answer', async () => {
    const h = harness();
    h.bothHere();
    const gameId = await h.offerFrom(KID_A, 'piano');
    const sent = await h.invitations.invite({ title: 'chess', from: 'piano', to: 'office', player: KID_A, gameId });
    await h.live.leave(gameId, { by: 'kid-a' });
    expect(await code(h.invitations.answer(sent.id, { screenId: 'office', yes: true, player: KID_B }))).toBe('not_pending');
  });

  it('stops showing an invitation once its inviter has left the game', async () => {
    const h = harness();
    h.bothHere();
    const gameId = await h.offerFrom(KID_A, 'piano');
    await h.invitations.invite({ title: 'chess', from: 'piano', to: 'office', player: KID_A, gameId });
    await h.live.leave(gameId, { by: 'kid-a' });
    expect(h.invitations.hello('office', { player: KID_B }).incoming).toBeNull();
    expect(h.invitations.hello('piano', { player: KID_A }).outgoing.state).toBe('cancelled');
  });
});
