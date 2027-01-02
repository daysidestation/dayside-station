import { describe, it, expect, beforeEach, vi } from 'vitest';
import { InvitationService, TogetherError } from './InvitationService.mjs';
import { INVITE_TTL_MS } from '../../portable/together.mjs';

const NAMES = { piano: 'Piano', office: 'Office', tv: 'Garage', desk: 'Desk' };
const person = (name, extra = {}) => ({ id: name.toLowerCase(), name, guest: false, ...extra });

function setup({ reach } = {}) {
  const clock = { now: 1_000_000 };
  const screens = {
    nameOf: vi.fn((id) => NAMES[id] ?? null),
    reach: vi.fn(reach ?? (async () => ({ ok: true }))),
  };
  let n = 0;
  const games = {
    start: vi.fn(async () => ({ gameId: `game-${++n}` })),
    stateOf: vi.fn(),
  };
  const announcer = { changed: vi.fn(), screenChanged: vi.fn() };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const service = new InvitationService({
    screens, games, announcer, logger,
    clock: () => clock.now,
    idFactory: () => `inv-${++n}`,
  });
  return { service, clock, screens, games, announcer };
}

const ask = (service, from, to, extra = {}) => service.invite({
  title: 'chess', from: { screenId: from, player: person('Mother') }, to, ...extra,
});
const reject = async (promise) => promise.then(() => null, (e) => e);

describe('InvitationService', () => {
  let ctx;
  beforeEach(() => { ctx = setup(); });

  it('invite creates a waiting invitation expiring at createdAt + 120000', async () => {
    const inv = await ask(ctx.service, 'piano', 'office');
    expect(inv.state).toBe('waiting');
    expect(inv.expiresAt - inv.createdAt).toBe(120000);
    expect(inv.expiresAt - inv.createdAt).toBe(INVITE_TTL_MS);
    expect(inv.from).toMatchObject({ screenId: 'piano', screenName: 'Piano' });
    expect(inv.to).toEqual({ screenId: 'office', screenName: 'Office' });
    expect(ctx.announcer.changed).toHaveBeenCalledWith('created', expect.objectContaining({ id: inv.id }));
  });

  it('refuses an unknown title', async () => {
    const err = await reject(ctx.service.invite({ title: 'go', from: { screenId: 'piano', player: person('M') }, to: 'office' }));
    expect(err).toBeInstanceOf(TogetherError);
    expect(err.code).toBe('unknown_title');
  });

  it('a second invite from the same screen replaces the first', async () => {
    const first = await ask(ctx.service, 'piano', 'office');
    const second = await ask(ctx.service, 'piano', 'tv');
    expect(ctx.service.forScreen('piano').out.id).toBe(second.id);
    expect(ctx.service.forScreen('office').shown).toBeNull();
    expect(ctx.announcer.changed).toHaveBeenCalledWith('replaced', expect.objectContaining({ id: first.id, state: 'replaced' }));
  });

  it.each(['off', 'unreachable'])('refuses an invite to a screen that is %s', async (why) => {
    const c = setup({ reach: async () => ({ ok: false, why }) });
    const err = await reject(ask(c.service, 'piano', 'office'));
    expect(err.code).toBe('screen_unavailable');
    expect(err.reason).toBe(why);
    expect(c.service.forScreen('office').shown).toBeNull();
  });

  it('cancel before answer sets cancelled and removes it from the target', async () => {
    const inv = await ask(ctx.service, 'piano', 'office');
    const out = ctx.service.cancel(inv.id, { by: 'piano' });
    expect(out.state).toBe('cancelled');
    expect(ctx.service.forScreen('office').shown).toBeNull();
    expect(ctx.announcer.changed).toHaveBeenCalledWith('cancelled', expect.objectContaining({ id: inv.id }));
  });

  it('cancel by a screen other than the inviter is refused', async () => {
    const inv = await ask(ctx.service, 'piano', 'office');
    expect(() => ctx.service.cancel(inv.id, { by: 'office' })).toThrow(TogetherError);
    expect(ctx.service.forScreen('office').shown.id).toBe(inv.id);
  });

  it('answer play:false declines with the reason text', async () => {
    const inv = await ask(ctx.service, 'piano', 'office');
    const out = await ctx.service.answer(inv.id, { by: 'office', play: false });
    expect(out.state).toBe('declined');
    expect(out.reason).toBe('Not this time');
    expect(ctx.games.start).not.toHaveBeenCalled();
  });

  it('answer play:true starts one game with both players and accepts', async () => {
    const inv = await ask(ctx.service, 'piano', 'office');
    const invitee = person('Father');
    const out = await ctx.service.answer(inv.id, { by: 'office', play: true, invitee });
    expect(out.state).toBe('accepted');
    expect(out.gameId).toMatch(/^game-/);
    expect(ctx.games.start).toHaveBeenCalledTimes(1);
    expect(ctx.games.start).toHaveBeenCalledWith({
      title: 'chess',
      inviter: { screenId: 'piano', player: person('Mother') },
      invitee: { screenId: 'office', player: invitee },
    });
    const err = await reject(ctx.service.answer(inv.id, { by: 'office', play: true }));
    expect(err.code).toBe('already_answered');
    expect(ctx.games.start).toHaveBeenCalledTimes(1);
  });

  it('only the invited screen may answer', async () => {
    const inv = await ask(ctx.service, 'piano', 'office');
    const err = await reject(ctx.service.answer(inv.id, { by: 'piano', play: true }));
    expect(err.code).toBe('wrong_screen');
  });

  it('sweep expires after 120000ms and answering afterwards is refused', async () => {
    const inv = await ask(ctx.service, 'piano', 'office');
    ctx.clock.now += 119_999;
    ctx.service.sweep();
    expect(ctx.service.forScreen('office').shown.id).toBe(inv.id);
    ctx.clock.now += 1;
    ctx.service.sweep();
    expect(ctx.announcer.changed).toHaveBeenCalledWith('expired', expect.objectContaining({ id: inv.id, state: 'expired' }));
    expect(ctx.service.forScreen('office').shown).toBeNull();
    const err = await reject(ctx.service.answer(inv.id, { by: 'office', play: true }));
    expect(err.code).toBe('expired');
    expect(ctx.games.start).not.toHaveBeenCalled();
  });

  it('answering an invitation past its time expires it even before a sweep', async () => {
    const inv = await ask(ctx.service, 'piano', 'office');
    ctx.clock.now += INVITE_TTL_MS;
    const err = await reject(ctx.service.answer(inv.id, { by: 'office', play: true }));
    expect(err.code).toBe('expired');
  });

  it('shows one invitation at a time and queues the rest in order', async () => {
    const first = await ask(ctx.service, 'piano', 'office');
    ctx.clock.now += 10;
    const second = await ask(ctx.service, 'tv', 'office');
    expect(ctx.service.forScreen('office')).toMatchObject({ shown: { id: first.id }, queued: 1 });
    ctx.announcer.screenChanged.mockClear();
    await ctx.service.answer(first.id, { by: 'office', play: false });
    expect(ctx.service.forScreen('office')).toMatchObject({ shown: { id: second.id }, queued: 0 });
    expect(ctx.announcer.screenChanged).toHaveBeenCalledWith('office');
  });

  it('report blocked marks the invitation blocked and the inviter sees it', async () => {
    const inv = await ask(ctx.service, 'piano', 'office');
    const out = ctx.service.report(inv.id, { by: 'office', blocked: { reason: 'Finish school first' } });
    expect(out).toMatchObject({ state: 'blocked', reason: 'Finish school first' });
    expect(ctx.service.forScreen('piano').out).toMatchObject({ id: inv.id, state: 'blocked', reason: 'Finish school first' });
    expect(ctx.service.forScreen('office').shown).toBeNull();
    expect(() => ctx.service.report(inv.id, { by: 'piano', blocked: { reason: 'x' } })).toThrow(TogetherError);
  });

  it('mutual invite of the same title starts one game', async () => {
    const a = await ask(ctx.service, 'piano', 'office');
    ctx.clock.now += 5;
    const b = await ctx.service.invite({ title: 'chess', from: { screenId: 'office', player: person('Father') }, to: 'piano' });
    expect(ctx.games.start).toHaveBeenCalledTimes(1);
    const call = ctx.games.start.mock.calls[0][0];
    expect(call.inviter).toMatchObject({ screenId: 'piano', player: person('Mother') });
    expect(call.invitee).toMatchObject({ screenId: 'office', player: person('Father') });
    expect(b.state).toBe('accepted');
    expect(ctx.service.forScreen('piano').out).toMatchObject({ id: a.id, state: 'accepted', gameId: b.gameId });
    expect(ctx.service.forScreen('office').out).toMatchObject({ id: b.id, state: 'accepted', gameId: b.gameId });
    expect(ctx.service.forScreen('office').shown).toBeNull();
    expect(ctx.service.forScreen('piano').shown).toBeNull();
  });

  it('mutual invite of different titles throws earlier_invitation and creates nothing', async () => {
    const a = await ask(ctx.service, 'piano', 'office');
    const err = await reject(ctx.service.invite({ title: 'checkers', from: { screenId: 'office', player: person('Father') }, to: 'piano' }));
    expect(err.code).toBe('earlier_invitation');
    expect(err.invitation.id).toBe(a.id);
    expect(ctx.service.forScreen('office').out).toBeNull();
    expect(ctx.service.forScreen('piano').shown).toBeNull();
    expect(ctx.service.forScreen('office').shown.id).toBe(a.id);
  });

  it('invitations to screen C do not change forScreen(D)', async () => {
    await ask(ctx.service, 'piano', 'office');
    expect(ctx.service.forScreen('desk')).toEqual({ shown: null, queued: 0, out: null });
  });

  it('inviting a screen that is mid-game is allowed and checks only reach', async () => {
    const inv = await ask(ctx.service, 'piano', 'office');
    expect(ctx.screens.reach).toHaveBeenCalledWith('office');
    const used = ctx.screens.nameOf.mock.calls.length;
    expect(used).toBeGreaterThan(0);
    expect(ctx.games.stateOf).not.toHaveBeenCalled();
    expect(ctx.games.start).not.toHaveBeenCalled();
    expect(ctx.service.forScreen('office').shown.id).toBe(inv.id);
  });

  it('mutual invites fired at the same moment, same title: one game, both accepted', async () => {
    const c = setup({ reach: () => new Promise((r) => setTimeout(() => r({ ok: true }), 5)) });
    const [x, y] = await Promise.all([
      ask(c.service, 'piano', 'office'),
      c.service.invite({ title: 'chess', from: { screenId: 'office', player: person('Father') }, to: 'piano' }),
    ]);
    expect([x, y].every(Boolean)).toBe(true);
    expect(c.games.start).toHaveBeenCalledTimes(1);
    const p = c.service.forScreen('piano');
    const o = c.service.forScreen('office');
    expect(p.out.state).toBe('accepted');
    expect(o.out.state).toBe('accepted');
    expect(p.out.gameId).toBeTruthy();
    expect(p.out.gameId).toBe(o.out.gameId);
    expect(p.shown).toBeNull();
    expect(o.shown).toBeNull();
  });

  it('mutual invites fired at the same moment, different titles: one survives, one throws', async () => {
    const c = setup({ reach: () => new Promise((r) => setTimeout(() => r({ ok: true }), 5)) });
    const results = await Promise.all([
      reject(ask(c.service, 'piano', 'office')),
      reject(c.service.invite({ title: 'checkers', from: { screenId: 'office', player: person('Father') }, to: 'piano' })),
    ]);
    const errors = results.filter((r) => r instanceof TogetherError);
    expect(errors).toHaveLength(1);
    expect(errors[0].code).toBe('earlier_invitation');
    expect(c.games.start).not.toHaveBeenCalled();
    const waiting = [c.service.forScreen('piano'), c.service.forScreen('office')].filter((s) => s.shown);
    expect(waiting).toHaveLength(1);
  });

  it('the optional side and timing reach games.start', async () => {
    const timing = { mode: 'down', initial_ms: 600000, increment_ms: 0 };
    const inv = await ctx.service.invite({
      title: 'chess', from: { screenId: 'piano', player: person('Mother', { color: 'b' }) }, to: 'office', timing,
    });
    expect(inv.timing).toEqual(timing);
    await ctx.service.answer(inv.id, { by: 'office', play: true, invitee: person('Father') });
    const call = ctx.games.start.mock.calls[0][0];
    expect(call.inviter.player.color).toBe('b');
    expect(call.inviter.timing).toEqual(timing);
  });

  it('a failing game start leaves the invitation blocked, not accepted', async () => {
    ctx.games.start.mockRejectedValueOnce(new Error('boom'));
    const inv = await ask(ctx.service, 'piano', 'office');
    const err = await reject(ctx.service.answer(inv.id, { by: 'office', play: true }));
    expect(err.code).toBe('game_unavailable');
    expect(ctx.service.forScreen('piano').out.state).toBe('blocked');
  });
});
