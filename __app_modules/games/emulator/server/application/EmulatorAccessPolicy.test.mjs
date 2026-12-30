// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { EmulatorAccessPolicy, createPlayerVerification, SCAN_WINDOW_MS, PLAY_WINDOW_MS } from './EmulatorAccessPolicy.mjs';
import { createSentGames } from './sentGames.mjs';
import { createHmac } from 'node:crypto';
import { createRomTickets as makeTickets, TICKET_TTL_MS } from './romTickets.mjs';

const createRomTickets = ({ secret, ...rest }) => makeTickets({ sign: (t) => createHmac('sha256', secret).update(t).digest('base64url'), ...rest });

describe('createPlayerVerification', () => {
  it('a scan opens a short window to start; playing keeps a longer one open', () => {
    let t = 1_000_000;
    const v = createPlayerVerification({ now: () => t });
    v.recordScan('User_5');
    expect(v.isVerified('user_5')).toBe(true);
    t += SCAN_WINDOW_MS + 1;
    expect(v.isVerified('user_5')).toBe(false);
    v.recordScan('user_5');
    v.recordPlay('user_5');
    t += PLAY_WINDOW_MS - 1;
    expect(v.isVerified('user_5')).toBe(true);
    t += 2;
    expect(v.isVerified('user_5')).toBe(false);
  });

  it('a player never scanned is not verified', () => {
    expect(createPlayerVerification().isVerified('someone')).toBe(false);
  });
});

describe('EmulatorAccessPolicy', () => {
  const policy = (verified = () => true) => new EmulatorAccessPolicy({
    verification: { isVerified: verified, recordPlay() {} },
    effectScreens: () => ['garage-tv'],
    identityScreens: () => ['garage-tv'],
  });

  it('a signed-in person wins over a screen header on the same request', () => {
    expect(policy().callerOf({ user: { sub: 'u1' }, screen: { id: 'garage-tv' } })).toEqual({ userId: 'u1', screenId: null, deviceId: null, screenCertain: false });
  });

  it('a config read that throws closes the door rather than opening it', () => {
    const p = new EmulatorAccessPolicy({
      verification: { isVerified: () => true },
      effectScreens: () => { throw new Error('unreadable'); },
      identityScreens: () => { throw new Error('unreadable'); },
    });
    expect(p.effects({ screenId: 'garage-tv' }).ok).toBe(false);
    expect(p.saveUser({ screenId: 'garage-tv' }, 'u1', { system: 'gb', gameId: 'sample-game' }).ok).toBe(false);
  });

  it('a screen must name the player; a person need not', () => {
    const game = { system: 'gb', gameId: 'sample-game' };
    expect(policy().saveUser({ screenId: 'garage-tv' }, null, game)).toMatchObject({ ok: false, code: 'player_required' });
    expect(policy().saveUser({ userId: 'U1' }, null, game)).toEqual({ ok: true, user: 'u1', grant: null });
  });
});

describe('EmulatorAccessPolicy and a game sent to a screen', () => {
  const game = { system: 'gb', gameId: 'sample-game' };
  const send = { sendId: 'send-1', screenId: 'office-tv', ...game, catalogId: 'gb/sample-game-usa', player: 'child-a', startedBy: 'adult-a', start: 'new' };
  const office = { screenId: 'office-tv', screenCertain: true };
  function setup(...sends) {
    const clock = { now: 1_000_000 };
    const now = () => clock.now;
    const sentGames = createSentGames({ now });
    const verification = createPlayerVerification({ now });
    sends.forEach(sentGames.record);
    const access = new EmulatorAccessPolicy({
      verification, sentGames, identityScreens: () => ['garage-tv', 'office-tv'],
      mayStartFor: (sender, player) => sender === 'adult-a' && ['child-a', 'Child-C'].includes(player),
    });
    return { access, clock, sentGames, verification };
  }

  it('opens the named player\'s saves for that game on that screen', () => {
    const { access } = setup(send);
    expect(access.saveUser(office, 'Child-A', game)).toMatchObject({ ok: true, user: 'child-a', grant: { sendId: 'send-1' } });
  });

  it('a screen known only by the name it claims, from outside, uses no grant', () => {
    const { access } = setup(send);
    const outside = { ...office, screenCertain: false };
    expect(access.viewer(outside).sent).toBeNull();
    expect(access.saveUser(outside, 'child-a', game)).toMatchObject({ ok: false, code: 'identity_not_verified' });
  });

  it('a screen is certain when it is paired or the request comes from home, whoever is signed in on it', () => {
    const certain = (paired, home, req = { screen: { id: 'office-tv' } }) => new EmulatorAccessPolicy({
      verification: createPlayerVerification(), isPairedScreen: () => paired, fromHome: () => home,
    }).callerOf(req).screenCertain;
    expect([certain(true, false), certain(false, true), certain(false, false)]).toEqual([true, true, false]);
    const signedIn = { user: { sub: 'adult-b' }, deviceId: 'fleet:office-tv', deviceIdSource: 'header' };
    expect([certain(false, true, signedIn), certain(false, false, signedIn), certain(false, true, { user: { sub: 'adult-b' } })]).toEqual([true, false, false]);
  });

  it('refuses another game, player or screen, an old grant and a game sent for nobody', () => {
    const { access, clock } = setup(send, { ...send, sendId: 'send-2', gameId: 'nobodys-game', player: null });
    const refused = { ok: false, status: 403, code: 'identity_not_verified' };
    expect(access.saveUser(office, 'child-a', { ...game, gameId: 'other-game' })).toEqual(refused);
    expect(access.saveUser(office, 'child-b', game)).toEqual(refused);
    expect(access.saveUser({ ...office, screenId: 'garage-tv' }, 'child-a', game)).toEqual(refused);
    expect(access.saveUser(office, 'child-a', { ...game, gameId: 'nobodys-game' })).toEqual(refused);
    clock.now += PLAY_WINDOW_MS + 1;
    expect(access.saveUser(office, 'child-a', game)).toEqual(refused);
  });

  it('a save under a grant keeps the grant open and opens the player on no other screen', () => {
    const { access, clock, verification } = setup(send);
    clock.now += PLAY_WINDOW_MS;
    access.notePlay({ caller: office, ...access.saveUser(office, 'child-a', game) });
    expect(verification.isVerified('child-a')).toBe(false);
    clock.now += PLAY_WINDOW_MS;
    expect(access.saveUser(office, 'child-a', game).ok).toBe(true);
    expect(access.saveUser({ ...office, screenId: 'garage-tv' }, 'child-a', game).ok).toBe(false);
  });

  it('says who started the play and where: the sender, the scanned player or the signed-in person', () => {
    const { access, verification } = setup(send);
    const playedBy = (caller, asked) => access.playedBy({ caller, ...access.saveUser(caller, asked, game) });
    expect(playedBy(office, 'child-a')).toEqual({ actor: 'adult-a', deviceId: 'office-tv' });
    verification.recordScan('child-b');
    expect(playedBy(office, 'child-b')).toEqual({ actor: 'child-b', deviceId: 'office-tv' });
    expect(playedBy({ userId: 'adult-a', deviceId: 'browser:one' }, 'child-a')).toEqual({ actor: 'adult-a', deviceId: 'browser:one' });
  });

  describe('a save that names its send', () => {
    const second = { ...send, sendId: 'send-2', startedBy: 'adult-b' };
    const save = (access, sendId, caller = office) => ({ caller, ...access.saveUser(caller, 'child-a', game, { sendId }) });

    it('goes under that send, never under a newer one', () => {
      const { access, clock } = setup(send, second);
      const late = save(access, 'send-1');
      expect(late.grant.sendId).toBe('send-1');
      expect(access.playedBy(late).actor).toBe('adult-a');
      access.notePlay(late, { reset: true });
      expect(access.viewer(office).sent).toMatchObject({ sendId: 'send-2', start: 'new' });
      clock.now += 1;
      expect(access.playedBy(save(access, undefined)).actor).toBe('adult-b');
    });

    it('from a send that has ended is let in by a newer send of the game, which it neither names nor uses', () => {
      const { access, clock, sentGames } = setup(send);
      clock.now += PLAY_WINDOW_MS + 1;
      expect(save(access, 'send-1')).toMatchObject({ ok: false, status: 403 });
      sentGames.record(second);
      const late = save(access, 'send-1');
      expect(late).toMatchObject({ ok: true, user: 'child-a', grant: null, late: true });
      expect(access.playedBy(late)).toEqual({ actor: null, deviceId: 'office-tv' });
      access.notePlay(late, { reset: true });
      expect(access.viewer(office).sent.start).toBe('new');
      clock.now += PLAY_WINDOW_MS + 1;
      expect(access.viewer(office).sent).toBeNull();
    });

    it('opens no other player and no other game', () => {
      const { access } = setup(send);
      expect(access.saveUser(office, 'child-b', game, { sendId: 'send-1' }).ok).toBe(false);
      expect(access.saveUser(office, 'child-a', { ...game, gameId: 'other-game' }, { sendId: 'send-1' }).ok).toBe(false);
    });

    it('from a signed-in person is still that person\'s, and uses only a send of theirs', () => {
      const { access } = setup({ ...send, screenId: 'browser:one' }, { ...second, screenId: 'browser:one' });
      const caller = { userId: 'adult-a', screenId: null, deviceId: 'browser:one' };
      expect(save(access, 'send-1', caller).grant.sendId).toBe('send-1');
      const other = save(access, 'send-2', caller);
      expect(other).toMatchObject({ ok: true, grant: null });
      expect(access.playedBy(other).actor).toBe('adult-a');
    });
  });

  it('a screen that reads no fingerprints asks for the game to be sent, not for a finger', () => {
    const { access } = setup();
    expect(access.saveUser({ ...office, screenId: 'den-tv' }, 'child-a', game)).toEqual({ ok: false, status: 403, code: 'game_not_sent' });
  });

  it('only an accepted reset turns a new game into one to resume', () => {
    const { access } = setup(send);
    const who = { caller: office, ...access.saveUser(office, 'child-a', game) };
    access.notePlay(who);
    expect(access.viewer(office).sent.start).toBe('new');
    access.notePlay(who, { reset: true });
    expect(access.viewer(office).sent.start).toBe('resume');
  });

  it('a signed-in parent may name their child; anyone else names only themselves', () => {
    const { access } = setup();
    expect(access.saveUser({ userId: 'adult-a' }, 'child-a', game)).toEqual({ ok: true, user: 'child-a', grant: null });
    // Member ids keep their capitals; save folders do not.
    expect(access.saveUser({ userId: 'adult-a' }, 'Child-C', game)).toMatchObject({ ok: true, user: 'child-c' });
    expect(access.saveUser({ userId: 'child-b' }, 'child-a', game)).toMatchObject({ ok: false, code: 'save_identity_mismatch' });
    expect(access.saveUser({ userId: 'adult-a' }, 'child-b', game)).toMatchObject({ ok: false, code: 'save_identity_mismatch' });
  });

  it('each screen sees only what was last sent to it', () => {
    const { access } = setup(send, { ...send, sendId: 'send-2', screenId: 'den-tv', player: null, start: 'resume' });
    expect(access.viewer(office).sent).toEqual({ sendId: 'send-1', ...game, player: 'child-a', startedBy: 'adult-a', start: 'new' });
    expect(access.viewer({ ...office, screenId: 'den-tv' }).sent).toMatchObject({ sendId: 'send-2', player: null });
    expect(access.viewer({ ...office, screenId: 'garage-tv' }).sent).toBeNull();
    expect(access.viewer({ userId: null, screenId: null }).sent).toBeNull();
  });

  it('a game sent to a screen is the screen\'s, whoever is signed in on it', () => {
    const { access, clock, sentGames } = setup(send);
    const other = { userId: 'child-b', screenId: null, deviceId: 'office-tv', screenCertain: true };
    expect(access.viewer(other)).toMatchObject({ userId: 'child-b', sent: { sendId: 'send-1', player: 'child-a' } });
    const save = access.saveUser(other, 'child-a', game, { sendId: 'send-1' });
    expect(save).toMatchObject({ ok: true, user: 'child-a', grant: { sendId: 'send-1' } });
    // The sender started it, not the person whose sign-in the screen happens to hold.
    expect(access.playedBy({ caller: other, ...save })).toEqual({ actor: 'adult-a', deviceId: 'office-tv' });
    expect(access.saveUser(other, 'child-a', { ...game, gameId: 'other-game' })).toMatchObject({ ok: false, code: 'save_identity_mismatch' });
    expect(access.viewer({ ...other, screenCertain: false }).sent).toBeNull();
    clock.now += PLAY_WINDOW_MS + 1;
    sentGames.record({ ...send, sendId: 'send-2' });
    expect(access.playedBy({ caller: other, ...access.saveUser(other, 'child-a', game, { sendId: 'send-1' }) }).actor).toBeNull();
  });

  it('a signed-in browser sees what its own person sent to it, by the device id it sends', () => {
    const { access } = setup({ ...send, screenId: 'browser:one' }, { ...send, sendId: 'send-2' });
    const caller = (sub, deviceId, deviceIdSource = 'header') => access.callerOf({ user: { sub }, deviceId, deviceIdSource });
    expect(access.viewer(caller('adult-a', 'browser:one')).sent.sendId).toBe('send-1');
    expect(access.viewer(caller('adult-a', 'fleet:office-tv')).sent.sendId).toBe('send-2');
    expect(access.viewer(caller('adult-b', 'browser:one')).sent).toBeNull();
    expect(access.viewer(caller('adult-a', 'browser:two')).sent).toBeNull();
    expect(access.viewer(caller('adult-a', 'browser:one', 'user-agent')).sent).toBeNull();
  });

  it('a save from that browser keeps its grant open too, and gives a person no saves they may not name', () => {
    const { access, clock } = setup({ ...send, screenId: 'browser:one' }, { ...send, sendId: 'send-2', screenId: 'browser:two', startedBy: 'child-b' });
    const caller = access.callerOf({ user: { sub: 'adult-a' }, deviceId: 'browser:one', deviceIdSource: 'header' });
    clock.now += PLAY_WINDOW_MS;
    access.notePlay({ caller, ...access.saveUser(caller, 'child-a', game) }, { reset: true });
    clock.now += PLAY_WINDOW_MS;
    expect(access.viewer(caller).sent.start).toBe('resume');
    const sibling = { userId: 'child-b', screenId: null, deviceId: 'browser:two' };
    expect(access.saveUser(sibling, 'child-a', game)).toMatchObject({ ok: false, code: 'save_identity_mismatch' });
  });
});

describe('createRomTickets', () => {
  it('a ticket names one game, survives a restart with the same secret, and expires', () => {
    let t = Date.UTC(2026, 10, 28, 12);
    const a = createRomTickets({ secret: 's', now: () => t });
    const ticket = a.issue('gb', 'g1');
    expect(createRomTickets({ secret: 's', now: () => t }).verify('gb', 'g1', ticket)).toBe(true);
    expect(createRomTickets({ secret: 'other', now: () => t }).verify('gb', 'g1', ticket)).toBe(false);
    expect(a.verify('gb', 'g2', ticket)).toBe(false);
    expect(a.verify('gb', 'g1', 'nonsense')).toBe(false);
    t += TICKET_TTL_MS + 2 * 24 * 3600 * 1000;
    expect(a.verify('gb', 'g1', ticket)).toBe(false);
  });

  it('repeats the same URL within a day so the browser cache holds', () => {
    let t = Date.UTC(2026, 10, 28, 1);
    const a = createRomTickets({ secret: 's', now: () => t });
    const first = a.issue('gb', 'g1');
    t += 60 * 60 * 1000;
    expect(a.issue('gb', 'g1')).toBe(first);
  });
});

describe('EV2: the scan window runs from the scan, not from its delivery', () => {
  const START = 50_000_000;
  const at = (t, store) => createPlayerVerification({ now: () => t.now, store });

  it('a delayed detection opens only what is left of its window', () => {
    const t = { now: START + 9 * 60_000 };
    const v = at(t);
    expect(v.recordScan('player_1', START)).toBe(true);
    expect(v.isVerified('player_1')).toBe(true);
    t.now = START + SCAN_WINDOW_MS + 1;
    expect(v.isVerified('player_1')).toBe(false);
  });

  it('a detection delivered after its window, from the future or without a time opens nothing', () => {
    const v = at({ now: START });
    expect(v.recordScan('player_1', START - SCAN_WINDOW_MS - 1)).toBe(false);
    expect(v.recordScan('player_1', START + 60_000)).toBe(false);
    expect(v.recordScan('player_1', NaN)).toBe(false);
    expect(v.isVerified('player_1')).toBe(false);
  });

  it('a duplicate or reversed detection moves nothing', () => {
    const t = { now: START };
    const v = at(t);
    v.recordScan('player_1', START);
    t.now = START + 5 * 60_000;
    expect(v.recordScan('player_1', START)).toBe(false);
    expect(v.recordScan('player_1', START - 60_000)).toBe(false);
    t.now = START + SCAN_WINDOW_MS;
    expect(v.isVerified('player_1')).toBe(true);
    t.now += 1;
    expect(v.isVerified('player_1')).toBe(false);
  });

  it('a new scan never shortens a longer play window', () => {
    const t = { now: START };
    const v = at(t);
    v.recordScan('player_1');
    v.recordPlay('player_1');
    t.now = START + 60_000;
    expect(v.recordScan('player_1')).toBe(false);
    t.now = START + PLAY_WINDOW_MS;
    expect(v.isVerified('player_1')).toBe(true);
  });

  it('a saved window survives a restart with its own end; a saved time in the future does not', () => {
    const t = { now: START };
    let file = {};
    const store = { read: () => file, write: (s) => { file = structuredClone(s); } };
    at(t, store).recordScan('player_1', START);
    t.now = START + 4 * 60_000;
    const after = at(t, store);
    expect(after.isVerified('player_1')).toBe(true);
    expect(after.recordScan('player_1', START)).toBe(false);
    t.now = START + SCAN_WINDOW_MS + 1;
    expect(after.isVerified('player_1')).toBe(false);
    file = { player_2: { at: START + 24 * 3600_000, kind: 'scan' } };
    expect(at(t, store).isVerified('player_2')).toBe(false);
  });
});

describe('createPlayerVerification across a restart', () => {
  it('a verified player is still verified after the backend restarts', () => {
    let t = 5_000_000;
    let file = {};
    const store = { read: () => file, write: (s) => { file = JSON.parse(JSON.stringify(s)); } };
    const before = createPlayerVerification({ now: () => t, store });
    before.recordScan('user_5');
    before.recordPlay('user_5');
    t += 30 * 60 * 1000;
    const after = createPlayerVerification({ now: () => t, store });
    expect(after.isVerified('user_5')).toBe(true);
    expect(after.isVerified('user_4')).toBe(false);
  });

  it('an unreadable store starts empty instead of failing', () => {
    const v = createPlayerVerification({ store: { read: () => { throw new Error('bad'); }, write() {} } });
    expect(v.isVerified('user_5')).toBe(false);
  });
});
