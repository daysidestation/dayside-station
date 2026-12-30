// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createSentGames } from './sentGames.mjs';

const HOUR = 60 * 60 * 1000;
const START = 1_000_000_000;
const grant = (rest = {}) => ({
  sendId: 'send-1', screenId: 'office-tv', system: 'gb', gameId: 'sample-game', catalogId: 'gb/sample-game-usa',
  player: 'child-a', startedBy: 'adult-a', start: 'resume', ...rest,
});
const asked = ({ screenId, system, gameId, player }) => ({ screenId, system, gameId, player });

function setup(saved = []) {
  const clock = { now: START };
  const file = { grants: saved, writes: 0 };
  const store = { read: () => file.grants, write: (grants) => { file.grants = structuredClone(grants); file.writes += 1; } };
  const logger = { warn: vi.fn() };
  const open = () => createSentGames({ now: () => clock.now, store, logger });
  return { clock, file, logger, open, sent: open() };
}

describe('createSentGames', () => {
  it('finds a grant by its screen, game and player, and by nothing less', () => {
    const { sent } = setup();
    sent.record(grant());
    expect(sent.find(asked(grant()))).toMatchObject({ ...grant(), sentAt: START, at: START });
    for (const other of [{ screenId: 'den-tv' }, { system: 'gbc' }, { gameId: 'other-game' }, { player: 'child-b' }, { player: null }]) {
      expect(sent.find(asked(grant(other))), JSON.stringify(other)).toBeNull();
    }
  });

  it('a page that names its send gets that grant or none, whatever was sent since', () => {
    const { clock, sent } = setup();
    sent.record(grant());
    clock.now += HOUR;
    sent.record(grant({ sendId: 'send-2', startedBy: 'adult-b' }));
    expect(sent.find(asked(grant())).sendId).toBe('send-2');
    expect(sent.find({ ...asked(grant()), sendId: 'send-1' }).startedBy).toBe('adult-a');
    expect(sent.find({ ...asked(grant()), sendId: 'send-3' })).toBeNull();
    expect(sent.find({ ...asked(grant({ player: 'child-b' })), sendId: 'send-1' })).toBeNull();
    clock.now += HOUR + 1;
    expect(sent.find({ ...asked(grant()), sendId: 'send-1' })).toBeNull();
  });

  it('refuses a send that says neither who sent it nor that nobody is known, new or stored', () => {
    const { sent, file, logger } = setup();
    expect(() => sent.record(grant({ startedBy: undefined }))).toThrow(expect.objectContaining({ code: 'ESENDERREQUIRED', message: expect.stringContaining('who sent it') }));
    expect(sent.newest('office-tv')).toBeNull();
    expect(file.writes).toBe(0);
    for (const player of [null, 'child-a']) {
      sent.record(grant({ player, startedBy: null }));
      expect(sent.newest('office-tv')).toMatchObject({ player, startedBy: null });
    }
    expect(logger.warn).not.toHaveBeenCalled();
    expect(setup([{ ...grant({ startedBy: undefined }), sentAt: START, at: START }]).sent.newest('office-tv')).toBeNull();
  });

  it('a grant for nobody opens nobody\'s saves', () => {
    const { sent } = setup();
    sent.record(grant({ player: null }));
    for (const player of [null, undefined, '', 'child-a']) expect(sent.find(asked(grant({ player })))).toBeNull();
    expect(sent.newest('office-tv')).toMatchObject({ sendId: 'send-1', player: null });
  });

  it('ends two hours after the send, or after the last save under it', () => {
    const { clock, sent } = setup();
    sent.record(grant());
    clock.now = START + 2 * HOUR;
    const held = sent.find(asked(grant()));
    expect(held).not.toBeNull();
    sent.used(held);
    clock.now += 2 * HOUR;
    expect(sent.find(asked(grant()))).not.toBeNull();
    clock.now += 1;
    expect(sent.find(asked(grant()))).toBeNull();
    expect(sent.newest('office-tv')).toBeNull();
  });

  it('ends twelve hours after the send, however often the game saves', () => {
    const { clock, open, sent } = setup();
    sent.record(grant());
    while (clock.now < START + 12 * HOUR) { clock.now += HOUR; sent.used({ sendId: 'send-1' }); }
    expect(sent.find(asked(grant()))).not.toBeNull();
    clock.now += 1;
    sent.used({ sendId: 'send-1' });
    expect(sent.find(asked(grant()))).toBeNull();
    expect(sent.newest('office-tv')).toBeNull();
    expect(open().newest('office-tv')).toBeNull();
  });

  it('a clock set back by more than a minute ends the grant, also after a restart', () => {
    const { clock, open, sent } = setup();
    sent.record(grant());
    clock.now = START - 60_000;
    expect(sent.find(asked(grant()))).not.toBeNull();
    expect(open().newest('office-tv')).not.toBeNull();
    clock.now -= 1;
    expect(sent.find(asked(grant()))).toBeNull();
    expect(sent.newest('office-tv')).toBeNull();
    expect(open().newest('office-tv')).toBeNull();
  });

  it('keeps the grant of the game that is running when another is sent, for its last save', () => {
    const { clock, sent } = setup();
    sent.record(grant());
    sent.record(grant({ sendId: 'send-2', gameId: 'other-game' }));
    sent.record(grant({ sendId: 'send-3', player: 'child-b' }));
    const running = sent.find(asked(grant()));
    expect(running.sendId).toBe('send-1');
    clock.now += 1000;
    sent.used(running);
    // The save made the first grant the latest one used, not the latest one sent.
    expect(sent.newest('office-tv').sendId).toBe('send-3');
  });

  it('taking back a send leaves the earlier one for the same game and player', () => {
    const { sent } = setup();
    sent.record(grant());
    sent.record(grant({ sendId: 'send-2', start: 'new' }));
    expect(sent.find(asked(grant())).sendId).toBe('send-2');
    sent.revoke('send-2');
    expect(sent.find(asked(grant())).sendId).toBe('send-1');
    sent.revoke('never-sent');
    expect(sent.newest('office-tv').sendId).toBe('send-1');
  });

  it('a save that finishes after the send was taken back does not bring the grant back', () => {
    const { sent } = setup();
    sent.record(grant());
    const held = sent.find(asked(grant()));
    sent.revoke('send-1');
    sent.used(held);
    sent.started('send-1');
    expect(sent.newest('office-tv')).toBeNull();
  });

  it('a new game turns to resume once it has started, and the same send cannot turn it back', () => {
    const { sent, open } = setup();
    sent.record(grant({ start: 'new' }));
    sent.started('send-1');
    expect(sent.newest('office-tv').start).toBe('resume');
    expect(open().newest('office-tv').start).toBe('resume');
    sent.record(grant({ start: 'new' }));
    expect(sent.newest('office-tv').start).toBe('resume');
    sent.record(grant({ sendId: 'send-2', start: 'new' }));
    expect(sent.newest('office-tv').start).toBe('new');
  });

  it('survives a restart in the order of sending, and drops old grants from the store', () => {
    const { clock, file, open, sent } = setup();
    sent.record(grant());
    clock.now += HOUR;
    sent.record(grant({ sendId: 'send-2', gameId: 'other-game' }));
    const after = open();
    expect(after.newest('office-tv').sendId).toBe('send-2');
    expect(after.find(asked(grant()))).toMatchObject({ ...grant(), at: START });
    clock.now += HOUR + 1;
    after.record(grant({ sendId: 'send-3', screenId: 'den-tv' }));
    expect(file.grants.map(row => row.sendId)).toEqual(['send-2', 'send-3']);
  });

  it('saves every 15 seconds do not write the store every time', () => {
    const { clock, file, sent } = setup();
    sent.record(grant());
    const before = file.writes;
    for (let i = 0; i < 8; i += 1) { clock.now += 15_000; sent.used(sent.find(asked(grant()))); }
    expect(file.writes - before).toBe(2);
    expect(file.grants[0].at).toBe(START + 75_000);
  });

  it('a send taken back and recorded again writes its first save to the store at once', () => {
    const { clock, file, sent } = setup();
    sent.record(grant());
    sent.used({ sendId: 'send-1' });
    sent.revoke('send-1');
    sent.record(grant());
    clock.now += 15_000;
    sent.used({ sendId: 'send-1' });
    expect(file.grants[0].at).toBe(START + 15_000);
  });

  it('reading changes nothing in the store', () => {
    const { clock, file, sent } = setup();
    sent.record(grant());
    clock.now += 3 * HOUR;
    const before = file.writes;
    sent.find(asked(grant()));
    sent.newest('office-tv');
    expect(file.writes).toBe(before);
  });

  it.each([
    ['an unreadable store', () => { throw new Error('damaged'); }, 0],
    ['a list with damaged rows', () => [null, 7, { ...grant(), sentAt: START, at: 'x' }, { ...grant(), sentAt: START, player: 4, at: START }, { ...grant(), at: START }, { ...grant({ sendId: 'good' }), sentAt: START, at: START }], 1],
    ['something that is no list', () => ({ grants: [] }), 0],
  ])('%s gives one warning and no error', (_case, read, kept) => {
    const logger = { warn: vi.fn() };
    const sent = createSentGames({ now: () => START, store: { read, write() {} }, logger });
    expect(sent.newest('office-tv')?.sendId ?? null).toBe(kept ? 'good' : null);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('a store that cannot be written keeps the grant until a restart', () => {
    const logger = { warn: vi.fn() };
    const sent = createSentGames({ now: () => START, store: { read: () => [], write() { throw new Error('full'); } }, logger });
    sent.record(grant());
    expect(sent.find(asked(grant()))).not.toBeNull();
    expect(logger.warn).toHaveBeenCalledWith('emulator.sent_games.write_failed', { error: 'full' });
  });

  describe('a send that was closed', () => {
    const played = { deviceId: 'office-tv', contentId: 'arcade:gb/sample-game-usa' };

    it('opens nothing again, and still takes the last save that names it', () => {
      const { clock, sent } = setup();
      sent.record(grant());
      clock.now += HOUR;
      expect(sent.close({ sendId: 'send-1', deviceId: 'office-tv', why: 'player' })).toBe(true);
      expect(sent.newest('office-tv')).toBeNull();
      expect(sent.sendFor(played)).toBeNull();
      expect(sent.find(asked(grant()))).toBeNull();
      const last = sent.find({ ...asked(grant()), sendId: 'send-1' });
      expect(last).toMatchObject({ startedBy: 'adult-a' });
      sent.used(last);
      expect(sent.newest('office-tv')).toBeNull();
    });

    it('leaves the other sends to that screen alone', () => {
      const { sent } = setup();
      sent.record(grant());
      sent.record(grant({ sendId: 'send-2', startedBy: 'adult-b' }));
      sent.close({ sendId: 'send-1', deviceId: 'office-tv', why: 'screen' });
      expect(sent.newest('office-tv').sendId).toBe('send-2');
      expect(sent.sendFor(played)).toMatchObject({ startedBy: 'adult-b' });
    });

    it.each(['player', 'sender', 'time-up', 'screen'])('its record says when it was over and why: %s, also after a restart', (why) => {
      const { clock, open, sent } = setup();
      sent.record(grant());
      expect(sent.read('send-1').closed).toBeNull();
      clock.now += 1000;
      sent.close({ sendId: 'send-1', deviceId: 'office-tv', why: why });
      clock.now += 1000;
      sent.close({ sendId: 'send-1', deviceId: 'office-tv', why: why === 'player' ? 'sender' : 'player' });
      sent.record(grant());
      for (const record of [sent, open()]) {
        expect(record.read('send-1').closed).toEqual({ at: START + 1000, why });
        expect(record.newest('office-tv')).toBeNull();
      }
    });

    it('is closed when its screen shows another game after it, and only then', () => {
      const { open, sent } = setup();
      const seen = (contentId, at) => sent.seen({ deviceId: 'office-tv', contentId, at });
      sent.record(grant());
      // The game that was on the screen goes on until the page of the new one is up.
      seen('arcade:gb/other-game', START + 1);
      expect(sent.newest('office-tv')).toMatchObject({ sendId: 'send-1' });
      seen(played.contentId, START + 2000);
      seen(played.contentId, START + 9000);
      // A beat of the other game that was slow to arrive.
      seen('arcade:gb/other-game', START + 1500);
      sent.seen({ deviceId: 'den-tv', contentId: 'arcade:gb/other-game', at: START + 9500 });
      expect(sent.newest('office-tv')).toMatchObject({ sendId: 'send-1' });
      // It is remembered across a restart that the game was there.
      const later = open();
      later.seen({ deviceId: 'office-tv', contentId: 'arcade:gb/other-game', at: START + 10_000 });
      expect(later.read('send-1').closed).toMatchObject({ why: 'screen' });
      expect(later.newest('office-tv')).toBeNull();
    });

    it('says where a player has a game open now: only while its screen goes on saying so', () => {
      const { clock, sent } = setup();
      const asked = { system: 'gb', gameId: 'sample-game', player: 'Child-A' };
      sent.record(grant());
      expect(sent.openOn(asked)).toBeNull();
      sent.seen({ deviceId: 'office-tv', contentId: played.contentId, at: START });
      expect(sent.openOn(asked)).toBe('office-tv');
      for (const other of [{ player: 'child-b' }, { player: null }, { gameId: 'other-game' }, { system: 'gbc' }]) expect(sent.openOn({ ...asked, ...other })).toBeNull();
      clock.now = START + 60_001;
      expect(sent.openOn(asked)).toBeNull();
      sent.seen({ deviceId: 'office-tv', contentId: played.contentId, at: clock.now });
      expect(sent.openOn(asked)).toBe('office-tv');
      sent.close({ sendId: 'send-1', deviceId: 'office-tv', why: 'player' });
      expect(sent.openOn(asked)).toBeNull();
    });

    it('knows no other reason, and no send that is not on record', () => {
      const { sent } = setup();
      sent.record(grant());
      expect(() => sent.close({ sendId: 'send-1', deviceId: 'office-tv', why: 'bored' })).toThrow(expect.objectContaining({ code: 'ECLOSEREASON' }));
      expect(sent.newest('office-tv')).not.toBeNull();
      expect(sent.close({ sendId: 'send-9', deviceId: 'office-tv', why: 'player' })).toBe(false);
      expect(sent.close({ sendId: 'send-1', deviceId: 'den-tv', why: 'player' })).toBe(false);
      expect(sent.newest('office-tv')).not.toBeNull();
      expect(sent.read('send-9')).toBeNull();
    });

    it('a stored row from before sends could close is open; one with a damaged close is dropped', () => {
      const row = { ...grant(), sentAt: START, at: START };
      expect(setup([row]).sent.newest('office-tv')).toMatchObject({ sendId: 'send-1', closed: null });
      const { logger, sent } = setup([{ ...row, closed: { at: 'x', why: 'player' } }]);
      expect(sent.read('send-1')).toBeNull();
      expect(logger.warn).toHaveBeenCalledTimes(1);
    });
  });

  describe('sendFor, asked by the play meter', () => {
    const played = (rest = {}) => ({ deviceId: 'office-tv', contentId: 'arcade:gb/sample-game-usa', ...rest });

    it('names who sent the game this screen reports, and for whom', () => {
      const { sent, clock } = setup();
      sent.record(grant());
      sent.record(grant({ sendId: 'send-2', gameId: 'other-game', catalogId: 'gb/other-game', startedBy: 'child-b', player: null }));
      expect(sent.sendFor(played())).toEqual({ startedBy: 'adult-a', player: 'child-a' });
      expect(sent.sendFor(played({ contentId: 'arcade:gb/other-game' }))).toEqual({ startedBy: 'child-b', player: null });
      for (const other of [{ deviceId: 'den-tv' }, { contentId: 'arcade:gb/sample-game' }, { contentId: null }]) {
        expect(sent.sendFor(played(other)), JSON.stringify(other)).toBeNull();
      }
      clock.now += 2 * HOUR + 1;
      expect(sent.sendFor(played())).toBeNull();
    });

    it('answers for the latest send of a game', () => {
      const { sent } = setup();
      sent.record(grant());
      sent.record(grant({ sendId: 'send-2', startedBy: 'child-a' }));
      expect(sent.sendFor(played())).toEqual({ startedBy: 'child-a', player: 'child-a' });
    });

    it('knows a game without a catalog id, and a browser under the id its page meters with', () => {
      const { sent } = setup();
      sent.record(grant({ catalogId: null, screenId: 'browser:abc123' }));
      expect(sent.sendFor({ deviceId: 'browser-abc123', contentId: 'arcade:gb/sample-game' })).toMatchObject({ startedBy: 'adult-a' });
    });
  });
});
