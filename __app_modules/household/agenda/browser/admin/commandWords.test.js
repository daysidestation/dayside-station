import { describe, it, expect } from 'vitest';
import { describeChange, describeRefusal } from './commandWords.js';

describe('describeRefusal', () => {
  it('names a guest the people directory does not allow', () => {
    expect(describeRefusal('person_archived')).toMatch(/archived/);
    expect(describeRefusal('person_unknown')).toMatch(/no longer in the people list/);
    expect(describeRefusal('something_else')).toBe("That change couldn't be saved.");
  });
});

describe('describeChange', () => {
  const words = { rowTitle: () => 'Row', dateLabel: () => 'Tonight', seriesTitle: 'Night' };
  it('names who is here without naming a command', () => {
    expect(describeChange({ type: 'remove-person', date: 'd' }, words)).toBe('Took a guest off tonight');
    expect(describeChange({ type: 'set-away', date: 'd', away: true }, words)).toBe('Someone away tonight');
    expect(describeChange({ type: 'set-away', date: 'd', away: false }, words)).toBe('Someone back tonight');
  });
  it('names the person when the directory knows them', () => {
    const named = { ...words, personName: (person) => (person.id === 'x' ? 'Visitor' : null) };
    const person = { kind: 'guest', id: 'x' };
    expect(describeChange({ type: 'set-away', date: 'd', away: true, person }, named)).toBe('Visitor away tonight');
    expect(describeChange({ type: 'remove-person', date: 'd', person }, named)).toBe('Took Visitor off tonight');
    expect(describeChange({ type: 'add-person', date: 'd', person }, named)).toBe('Added Visitor tonight');
  });
});

describe('a date\'s own changes', () => {
  const on = (label) => ({ rowTitle: (row) => (row === 'story' ? 'Story' : 'An item'), dateLabel: () => label, seriesTitle: 'Night' });
  const tonight = on('Tonight');
  const sunday = on('Sun, Jan 11');
  it('names what changed on that date, never a command', () => {
    expect(describeChange({ type: 'addItem', date: 'd', title: 'Visitor talk' }, sunday)).toBe('Added Visitor talk to Sun, Jan 11 only');
    expect(describeChange({ type: 'addItem', date: 'd', title: 'Visitor talk' }, tonight)).toBe('Added Visitor talk to tonight only');
    expect(describeChange({ type: 'removeItem', date: 'd', title: 'Visitor talk' }, sunday)).toBe('Took Visitor talk off Sun, Jan 11');
    expect(describeChange({ type: 'hide', date: 'd', row: 'story', hidden: true }, sunday)).toBe('Story hidden on Sun, Jan 11');
    expect(describeChange({ type: 'hide', date: 'd', row: 'story', hidden: false }, tonight)).toBe('Story shown again tonight');
    expect(describeChange({ type: 'setDisplayStart', date: 'd', value: '18:30' }, sunday)).toBe('Sun, Jan 11 starts at 6:30 PM');
    expect(describeChange({ type: 'setDisplayStart', date: 'd', value: null }, tonight)).toBe('Tonight starts at the usual time');
    expect(describeChange({ type: 'setTitle', date: 'd', value: 'Party' }, sunday)).toBe('Sun, Jan 11 is called Party');
    expect(describeChange({ type: 'setTitle', date: 'd', value: null }, sunday)).toBe('Sun, Jan 11 has no title of its own');
  });

  it('names a bonus meeting added, cancelled and brought back (Phase 9)', () => {
    expect(describeChange({ type: 'addBonus', date: 'd' }, sunday)).toBe('Added a meeting on Sun, Jan 11');
    expect(describeChange({ type: 'skip', date: 'd' }, sunday)).toBe('Cancelled the meeting on Sun, Jan 11');
    expect(describeChange({ type: 'unskip', date: 'd' }, tonight)).toBe('Brought back the meeting tonight');
  });
  it('a change the program still plans reads as such', () => {
    expect(describeRefusal('planned_in_program')).toBe('That can only be changed for every week.');
  });
});
