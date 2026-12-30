import { describe, expect, it } from 'vitest';
import { launchCardCopy, spokenTime } from './launchCardCopy.js';

// Thursday, 10 January 2030, 5 PM, wherever the test runs.
const now = new Date(2030, 0, 10, 17, 0);
const on = (month, day, hour = 16, minute = 40, year = 2030) => new Date(year, month - 1, day, hour, minute).toISOString();
const today = on(1, 10);
const save = { id: 'continue', at: on(1, 10, 15, 5), leavesPlay: true };
const moment = { id: 'where-stopped', at: today };
const mine = { title: 'Sample Game', playerName: 'Child A', isSamePerson: true, lastPlayedAt: today, lastDeviceName: 'Office TV', choices: [moment, save], now };
const sent = { ...mine, isSamePerson: false, startedByName: 'Adult A' };
const wayBack = { revision: 'r1', actorName: 'Adult A', at: on(1, 6) };

describe('a time as a person says it', () => {
  it.each([
    [today, 'today, 4:40 PM', 'today, 4:40 PM'],
    [on(1, 9), 'yesterday, 4:40 PM', 'yesterday, 4:40 PM'],
    [on(1, 6), 'Sunday, 4:40 PM', 'Sunday'],
    [on(1, 4), 'Friday, 4:40 PM', 'Friday'],
    [on(1, 3), 'January 3, 4:40 PM', 'January 3'],
    [on(12, 3, 9, 5, 2029), 'December 3, 2029, 9:05 AM', 'December 3, 2029'],
  ])('%s', (iso, withClock, day) => {
    expect(spokenTime(iso, { now })).toBe(withClock);
    expect(spokenTime(iso, { now, clock: 'recent' })).toBe(day);
  });
  it('is nothing for a time that is unknown', () => {
    for (const at of [null, undefined, '', 'yesterday']) expect(spokenTime(at, { now })).toBeNull();
  });
  it('goes by the calendar, not by 24 hours', () => {
    expect(spokenTime(on(1, 9, 23, 59), { now: new Date(2030, 0, 10, 0, 1) })).toBe('yesterday, 11:59 PM');
  });
});

describe('the start card of a person\'s own game', () => {
  it('says whose game it is, when and where it was played, and what each choice keeps', () => {
    expect(launchCardCopy(mine)).toEqual({
      heading: "Child A's game",
      lines: ['Last played today, 4:40 PM, on Office TV.'],
      choices: [
        { id: 'where-stopped', label: 'Back to the exact moment', detail: 'Today, 4:40 PM, just as it was left. Nothing is lost.' },
        { id: 'continue', label: 'Continue the saved game', detail: 'Saved in the game today, 3:05 PM. Anything after that save is left behind.' },
      ],
    });
  });
  it('says that play is left behind also when both have the same time: a slow clock gives them that', () => {
    expect(launchCardCopy({ ...mine, choices: [moment, { ...save, at: today }] }).choices[1].detail)
      .toBe('Saved in the game today, 4:40 PM. Anything after that save is left behind.');
  });
  it('does not say that anything is left behind when the save was made in that very moment', () => {
    const { choices } = launchCardCopy({ ...mine, choices: [moment, { ...save, at: today, leavesPlay: false }] });
    expect(choices.map(({ detail }) => detail)).toEqual(['Today, 4:40 PM, just as it was left. Nothing is lost.', 'Saved in the game today, 4:40 PM.']);
  });
  it('gives no time for a save dated after the moment that holds it: two clocks wrote them', () => {
    expect(launchCardCopy({ ...mine, choices: [moment, { ...save, at: on(1, 10, 16, 55) }] }).choices[1].detail)
      .toBe('From the last save made in the game. Anything after that save is left behind.');
  });
  it('leaves out what is not known', () => {
    expect(launchCardCopy({ ...mine, lastDeviceName: null }).lines).toEqual(['Last played today, 4:40 PM.']);
    expect(launchCardCopy({ ...mine, lastPlayedAt: on(1, 6) }).lines).toEqual(['Last played Sunday on Office TV.']);
    const bare = launchCardCopy({ ...mine, lastPlayedAt: null, choices: [{ id: 'where-stopped', at: null }, { ...save, at: null }] });
    expect(bare.lines).toEqual([]);
    expect(bare.choices.map(({ detail }) => detail)).toEqual([
      'Just as it was left. Nothing is lost.', 'From the last save made in the game. Anything after that save is left behind.']);
  });
  it('is not shown when there is one way on and nothing to say, or nothing to continue', () => {
    expect(launchCardCopy({ ...mine, choices: [moment] })).toBeNull();
    expect(launchCardCopy({ ...mine, choices: [save] })).toBeNull();
    expect(launchCardCopy({ ...sent, choices: [] })).toBeNull();
  });
});

describe('the start card of a game somebody else started', () => {
  it('says who started it and whose saves it writes', () => {
    expect(launchCardCopy(sent).lines).toEqual([
      "Started by Adult A. What you play is saved in Child A's game.", 'Last played today, 4:40 PM, on Office TV.']);
  });
  it('is shown with one way on: where they stopped', () => {
    expect(launchCardCopy({ ...sent, choices: [moment] }).choices).toEqual([
      { id: 'where-stopped', label: 'Continue where you stopped', detail: 'Today, 4:40 PM. Nothing is lost.' }]);
  });
  it('says nothing about a sender nobody can name', () => {
    expect(launchCardCopy({ ...sent, startedByName: null }).lines).toHaveLength(1);
  });
});

describe('the way back to before somebody else started the game', () => {
  it('names no time when nobody knows when that save was made', () => {
    expect(launchCardCopy({ ...mine, restorePoint: { ...wayBack, at: null } }).choices[2].label).toBe('Back to the save before Adult A started this game');
  });
  it('is the last choice, and names the time and the person', () => {
    const { choices } = launchCardCopy({ ...mine, restorePoint: wayBack });
    expect(choices.map(({ id }) => id)).toEqual(['where-stopped', 'continue', 'before']);
    expect(choices[2]).toEqual({ id: 'before', label: 'Back to the save from Sunday, 4:40 PM, before Adult A started this game',
      detail: 'What was played after that is left out.' });
  });
  it('is something to say, so one way on shows the card too', () => {
    expect(launchCardCopy({ ...mine, choices: [moment], restorePoint: wayBack }).choices.map(({ id }) => id)).toEqual(['where-stopped', 'before']);
  });
  it('does not guess who it was', () => {
    expect(launchCardCopy({ ...mine, restorePoint: { ...wayBack, actorName: null } }).choices[2].label)
      .toBe('Back to the save from Sunday, 4:40 PM, before someone else started this game');
  });
});

describe('a game that cannot save here', () => {
  it('says so under its own name, whoever it was sent for', () => {
    expect(launchCardCopy({ title: 'Sample Game', savesHere: false, startedByName: 'Adult A', now })).toEqual({
      heading: 'Sample Game',
      lines: ['This game cannot save here, so your progress ends when you close it.'],
      choices: [{ id: 'play', label: 'Play', detail: null }],
    });
  });
});
