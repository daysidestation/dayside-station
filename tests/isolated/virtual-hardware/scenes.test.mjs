// @vitest-environment node
// Scenes: nothing moves until somebody gives a cue, and every one in the demo can be played through.
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { SCENE_MS } from '#apps/virtual-hardware/VirtualHardware.mjs';
import { parseNfcTags } from '../../../__capabilities/device-dispatch/server/adapters/parsers/nfcTagsParser.mjs';
import { readMoments } from '../../../tools/config/demo/moments.mjs';
import { playedScenes } from '#system/utils/demoStart.mjs';
import { demoFile, virtualHouse } from './virtualHouse.mjs';

const { scenes: WRITTEN } = demoFile('data/household/hardware/virtual-devices.example.yml');
// Read as the station reads them, which writes every card's number its own way.
const CARDS = parseNfcTags(demoFile('data/household/triggers/bindings/nfc/cards.example.yml'), new Set(['study']));
const SHEET = { id: 'science/kitchen-garden-botany/ws-1', title: 'Leaves, for Mickey' };
let house; let steered; let tvOpen; let sheets;
beforeEach(async () => {
  steered = []; tvOpen = true; sheets = [SHEET];
  house = await virtualHouse({
    cards: () => ({ readers: { 'study-omr': 'study' }, locations: { study: {} }, tags: CARDS }),
    school: () => ({ laser: { getStatus: () => ({}), listJobs: () => [] }, listCaptures: () => [], printedSheets: () => sheets, lookUpSheets: async () => {}, fillIn: () => [1, 2, 3] }),
    screens: () => ({
      stateOf: () => ({ online: tvOpen, snapshot: { state: 'playing', position: 10, currentItem: { title: 'Summer', duration: 40 } } }),
      steer: (_screen, action) => steered.push(action),
    }),
  });
});
afterEach(() => house.close());
const begin = (scene) => house.hardware.run({ scene, visitor: 'one' });
const running = () => house.hardware.state().running.find((each) => each.scene);
const next = (cue = running().cue) => house.hardware.next({ run: running()?.id, cue, visitor: 'one' });
const scene = (id) => house.hardware.state().scenes.find((each) => each.id === id);

it('has the scenes as they are written, each at a moment of the Director', () => {
  const { scenes } = house.hardware.state();
  expect(scenes.map(({ id }) => id)).toEqual(WRITTEN.map(({ id }) => id));
  expect(scenes.length).toBeGreaterThanOrEqual(5);
  const moments = readMoments().map(({ id }) => id);
  for (const { moment, pages, devices } of scenes) {
    expect(moments).toContain(moment);
    for (const { open } of pages) expect(open).toMatch(/^\/[a-z]/);
    expect(devices.every(({ connected }) => connected)).toBe(true);
  }
});

it.each(WRITTEN.map(({ id }) => id))('plays %s from the first cue to the last, and lets go of everything', (id) => {
  expect(begin(id).refused).toBeUndefined();
  house.clock.pass(5000);
  expect(house.heard).toEqual([]);
  expect(steered).toEqual([]);
  for (const [index] of scene(id).cues.entries()) {
    expect(running()).toMatchObject({ scene: id, cue: index, visitor: 'one' });
    expect(next().refused).toBeUndefined();
    house.clock.pass(90_000);
  }
  expect(running().cue).toBe(scene(id).cues.length);
  expect(next().refused).toBeUndefined(); // nothing is left to play
  house.hardware.stop({ run: running().id });
  expect(house.hardware.state().running).toEqual([]);
  house.clock.pass(60_000);
  const heard = house.heard.length;
  house.clock.pass(60_000);
  expect(house.heard).toHaveLength(heard);
});

it('waits an hour for an actor, while what is held goes on', () => {
  begin('family-race');
  next();
  house.clock.pass(SCENE_MS - 10_000);
  expect(house.device('strap-robin')).toMatchObject({ doing: 'wear', running: running().id });
  next();
  house.clock.pass(20_000);
  expect(running().cue).toBe(2);
  house.clock.pass(SCENE_MS);
  expect(house.hardware.state().running).toEqual([]);
});

it('gives a cue once when two people press it, and a new cue ends the timed steps of the last', () => {
  begin('family-race');
  next(0);
  next(0);
  expect(running().cue).toBe(1);
  next(1);
  house.clock.pass(20_000);
  next(2); // before the steps written for the 45th second
  house.clock.pass(60_000);
  expect(Number.parseInt(house.device('strap-robin').reading, 10)).toBeGreaterThan(165);
});

it('is ready only when every device is listened to, and says when a step has to come first', () => {
  tvOpen = false;
  expect(scene('bell-during-a-film').devices).toContainEqual({ id: 'living-room-tv', name: 'Living-room TV', connected: false });
  expect(begin('bell-during-a-film')).toEqual({ refused: 'nobody_listens' });
  house.hardware.setFault({ device: 'piano', fault: 'disconnected' });
  expect(begin('robin-piano-practice')).toEqual({ refused: 'nobody_listens' });
  sheets = [];
  begin('mickey-worksheet');
  next();
  expect(next()).toEqual({ refused: 'not_yet' });
  sheets = [SHEET];
  expect(next().refused).toBeUndefined();
});

it('goes on when somebody else takes one of its devices, starts again from the top, and is over when stopped', () => {
  expect(scene('family-race').played).toBe(false);
  begin('family-race');
  next();
  house.hardware.run({ device: 'strap-robin', action: 'wear', values: { bpm: 120 } });
  expect(running().devices).not.toContain('strap-robin');
  expect(running().devices).toContain('strap-popeye');
  const first = running().id;
  begin('family-race');
  expect(running()).toMatchObject({ cue: 0, devices: [] });
  expect(house.hardware.next({ run: first, cue: 1 })).toEqual({ refused: 'unknown_run' });
  house.hardware.stop();
  expect(running()).toBeUndefined();
  expect(scene('family-race').played).toBe(true);
});

it('remembers a scene that was begun after the server restarts, and not in a new household', () => {
  begin('family-race');
  expect(playedScenes(house.dataDir).has('family-race')).toBe(true);
  expect(playedScenes(house.dataDir).has('olives-kitchen')).toBe(false);
  expect(playedScenes(path.join(house.dataDir, 'another')).has('family-race')).toBe(false);
});

it('gives no cue once the household points at a real address', () => {
  begin('family-race');
  house.settings.services.mqtt = { default: 'mqtt://broker.example.test' };
  expect(next()).toMatchObject({ refused: 'not_available' });
  expect(house.heard).toEqual([]);
});
