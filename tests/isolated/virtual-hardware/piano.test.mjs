// @vitest-environment node
// The virtual piano, heard where the piano apps hear the real one: on the server's `midi` topic.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { notesOf } from '#apps/virtual-hardware/kinds/piano.mjs';
import { demoFile, virtualHouse } from './virtualHouse.mjs';

let house;
beforeEach(async () => { house = await virtualHouse(); });
afterEach(() => house.close());
const run = (action, values) => { const answer = house.hardware.run({ device: 'piano', action, values }); expect(answer.refused).toBeUndefined(); };
const events = () => house.of('midi').map(({ data }) => (data.note === undefined ? data.event : `${data.event} ${data.note}`));

it('plays one key as a sitting with a note that goes down and comes up', () => {
  run('key', { note: 61 });
  expect(events()).toEqual(['session_start', 'note_on 61']);
  expect(house.of('midi')[1]).toMatchObject({ source: 'piano', type: 'note', sessionId: expect.any(String), timestamp: expect.any(String), data: { velocity: 84 } });
  house.clock.pass(1000);
  run('key', { note: 64 });
  house.clock.pass(30_000);
  expect(events()).toEqual(['session_start', 'note_on 61', 'note_off 61', 'note_on 64', 'note_off 64', 'session_end']);
  expect(house.of('midi').at(-1).data).toMatchObject({ noteCount: 2 });
  expect(house.hardware.state().recent).toHaveLength(1);
});

it('refuses a key that is not on the keyboard', () => {
  for (const note of [20, 60.5, 'C4']) expect(house.hardware.run({ device: 'piano', action: 'key', values: { note } }).refused).toBe('bad_value');
});

it('plays every written tune to its end, in time, with no key left down', () => {
  const { phrases } = demoFile('data/household/hardware/virtual-devices.example.yml');
  expect(house.device('piano').actions[1].values[0].options).toHaveLength(phrases.length);
  for (const phrase of phrases) {
    const [right, left] = phrase.hands.map((hand) => Math.max(...notesOf({ bpm: phrase.bpm, hands: [hand] }).map(({ toMs }) => toMs)));
    expect(right, phrase.name).toBeCloseTo(left, 3);
    house.heard.length = 0;
    run('phrase', { phrase: phrase.id });
    expect(house.device('piano').reading).toBe(`Plays ${phrase.name}`);
    house.clock.pass(60_000);
    const down = new Set();
    for (const { data } of house.of('midi')) {
      if (data.event === 'note_on') { expect(down.has(data.note)).toBe(false); down.add(data.note); }
      if (data.event === 'note_off') down.delete(data.note);
    }
    expect([...down], phrase.name).toEqual([]);
    expect(events().at(-1)).toBe('session_end');
    expect(house.hardware.state().running).toEqual([]);
  }
});

it('plays the same notes as the scores on the Sheet Music shelves begin with', () => {
  run('phrase', { phrase: 'ode-to-joy' });
  house.clock.pass(2400);
  expect(events().filter((event) => event.startsWith('note_on')).slice(0, 6)).toEqual(['note_on 64', 'note_on 48', 'note_on 55', 'note_on 64', 'note_on 65', 'note_on 67']);
});

it('lifts every key at once when it is stopped, and plays nothing while disconnected', () => {
  run('phrase', { phrase: 'ode-to-joy' });
  house.clock.pass(100);
  house.hardware.stop();
  expect(events().filter((event) => event.startsWith('note_off'))).toHaveLength(3);
  house.clock.pass(60_000);
  expect(events().filter((event) => event.startsWith('note_on'))).toHaveLength(3);
  house.heard.length = 0;
  house.hardware.setFault({ device: 'piano', fault: 'disconnected' });
  run('key', { note: 60 });
  house.clock.pass(60_000);
  expect(events()).toEqual([]);
});
