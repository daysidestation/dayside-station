/** Somebody films a ride. It counts for the rider, in Fitness and everywhere Fitness is shown. */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isDemoHousehold } from '../../../../__backend/src/0_system/config/demoHousehold.mjs';
import { TODAY, at, copyOf, openHousehold, runGenerator } from '../../../_lib/demoStories.mjs';
import { snapshotTree } from '../../../_lib/demoHousehold.mjs';
import { filmingStation, forward, startTake } from '../../../_lib/recording/filmTake.mjs';
import { BIKE, STRAP, simulatedStudio } from '../../../_lib/recording/simulatedStudio.mjs';
import { readContent } from '../../../../tools/config/demo/content.mjs';
import { resolveSessionTitle } from '../../../../__app_modules/wellness/fitness/browser/widgets/FitnessSessionsWidget/sessionDisplay.js';
import { headerFromDetail } from '../../../../__app_modules/wellness/fitness/browser/widgets/FitnessSessionDetailWidget/sessionHeader.js';
import { openFitness } from './workout.mjs';

const { mainRider, secondRider } = readContent('fitness/people');
const MINUTES = 10;
/** Warms up to 150 and stays near it. */
const ride = { heartRate: second => Math.min(150, 90 + Math.floor(second / 3)) + (second % 2) };

export function filmedWorkoutStory(story) {
  const cleanups = [];
  beforeEach(() => { vi.useFakeTimers({ now: at('17:00'), toFake: ['Date'] }); });
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function open(participantId, { demo = true, prepare = async house => house } = {}) {
    const house = await prepare(await copyOf(story.home));
    if (!demo) fs.renameSync(path.join(house.dataDir, 'demo-seed.marker'), path.join(house.dataDir, 'not-a-marker'));
    const outside = vi.fn();
    const everyCall = name => new Proxy({}, { get: (_target, method) => (method === 'then' ? undefined : (...args) => outside(name, method, ...args)) });
    const fitness = await openFitness(house, {
      haGateway: everyCall('home assistant'), garageHumanActivityGateway: everyCall('home assistant'), enrichmentService: everyCall('strava'),
      makePushSender: () => (...args) => outside('push', ...args),
    });
    const lines = [];
    const log = (event, data) => lines.push([event, data]);
    const studio = await simulatedStudio(cleanups, { participantId });
    const filming = await filmingStation({
      studio, cleanups, logger: { info: log, error: log },
      isDemoHousehold: () => isDemoHousehold(house.dataDir), saveWorkout: fitness.saveRecordedWorkout,
    });
    const connect = vi.spyOn(net.Socket.prototype, 'connect');
    const hosts = () => connect.mock.calls.map(([target]) => (Array.isArray(target) ? target[0] : target))
      .map(target => target.path ?? target.host ?? 'localhost')
      .filter(host => !path.isAbsolute(host) && !['localhost', '127.0.0.1', '::1'].includes(host));
    return { house, fitness, studio, lines, outside, hosts, take: () => startTake({ studio, ...filming }) };
  }

  /** Files that differ from `before`, by path. */
  function changed(house, before) {
    const after = snapshotTree(house.dataDir);
    return Object.keys(after).filter(file => after[file] !== before[file]).sort();
  }

  it('finishes the rider’s week, once, in every place that shows it', async () => {
    const rider = mainRider.user, other = secondRider.user;
    const { house, fitness, studio, lines, outside, hosts, take: begin } = await open(rider);
    const before = { rides: await fitness.rides(rider), others: await fitness.rides(other), recap: await fitness.recap(), coins: fitness.ledger.transactions().length };
    expect(before.rides).toHaveLength(2);
    const files = snapshotTree(house.dataDir);

    const take = await begin();
    await take.ride(MINUTES * 60, ride);
    expect(await fitness.rides(rider)).toHaveLength(2);
    await take.end();

    const rides = await fitness.rides(rider);
    expect(rides).toHaveLength(3);
    const saved = rides.find(({ sessionId }) => !before.rides.some(each => each.sessionId === sessionId));
    expect(saved).toMatchObject({ sessionId: TODAY.replaceAll('-', '') + '170000', durationMs: MINUTES * 60_000 });
    // The list and the page of the ride call it by its program's title.
    expect(resolveSessionTitle(saved)).toBe('Synthetic ride');
    expect(Object.keys(saved.participants)).toEqual([rider]);
    expect(saved.participants[rider].rings).toBe(saved.totalRings);
    expect(saved.totalRings).toBeGreaterThan(200);
    const { session } = await fitness.get(`/api/v1/fitness/sessions/${saved.sessionId}`);
    expect(headerFromDetail(session)).toMatchObject({ title: 'Synthetic ride', thumbUrl: null, posterUrl: null });
    const series = session.timeline.series;
    expect(series[`${rider}:hr`]).toHaveLength(MINUTES * 12);
    expect(series[`${rider}:rpm`].filter(rpm => rpm >= 80)).toHaveLength(MINUTES * 12);
    expect(new Set(series[`${rider}:zone`])).toEqual(new Set(['c', 'a', 'w', 'h']));

    forward(5_000);
    await take.end();
    await take.handback();
    await take.handback();
    expect(await fitness.rides(rider)).toHaveLength(3);
    const recap = await fitness.recap();
    expect(recap).toHaveLength(before.recap.length + 1);
    expect(recap.find(({ sessionId }) => sessionId === saved.sessionId)).toMatchObject({ totalRings: saved.totalRings, durationMs: MINUTES * 60_000 });

    // Nobody else rode, and this rider is a grown-up, who earns no coins.
    expect(await fitness.rides(other)).toEqual(before.others);
    expect(await fitness.get(`/api/v1/earnings/workout/${saved.sessionId}`)).toMatchObject({ learners: [] });
    await new Promise(resolve => setTimeout(resolve, 3_000));
    expect(fitness.ledger.transactions()).toHaveLength(before.coins);

    // What was written, and what it says.
    const written = changed(house, files);
    const sessionFile = written.find(file => file.endsWith(`${saved.sessionId}.yml`));
    const text = fs.readFileSync(path.join(house.dataDir, sessionFile), 'utf8');
    expect(text).not.toContain('integrity');
    for (const id of [STRAP, BIKE, take.ref.takeId, take.grantId, 'sensor-', 'receiver-1', 'controller-1', 'studio', 'generation-1', 'strap']) {
      expect(text, String(id)).not.toContain(String(id));
    }
    // Besides the session, only the lists Fitness derives from its own files.
    expect(written.filter(file => file !== sessionFile && !file.includes('/_index/'))).toEqual([]);
    expect(lines.filter(([event]) => event.startsWith('recording.workout'))).toEqual([['recording.workout.saved', { instanceId: 'studio' }]]);
    expect(studio.homeFrames).toEqual([]);

    // Nothing left the house.
    expect(outside).not.toHaveBeenCalled();
    expect(hosts()).toEqual([]);

    // The demo refreshes itself every quarter of an hour. The ride stays.
    runGenerator(house, at('17:25'), ['--areas', 'fitness']);
    expect(await fitness.rides(rider)).toHaveLength(3);
  }, 90_000);

  it('pays a child once, and only that child', async () => {
    const rider = secondRider.user;
    // The demo shows what is earned and pays nothing itself. Here it pays.
    const { fitness, outside, hosts, take: begin } = await open(rider, { prepare(house) {
      const file = house.configService.getHouseholdAppConfigPath(house.householdId, 'economy');
      const settings = fs.readFileSync(file, 'utf8');
      expect(settings).toMatch(/^mode: dry-run/m);
      fs.writeFileSync(file, settings.replace(/^mode: dry-run/m, 'mode: live'));
      return openHousehold(house);
    } });
    const rings = async person => (await fitness.get(`/api/v1/earnings/preview/${person}`)).lines.find(line => line.kind === 'ring-threshold')?.count ?? 0;
    const before = { rings: await rings(rider), rides: await fitness.rides(rider) };
    const ended = [];
    fitness.eventBus.subscribe('fitness.session.ended', payload => ended.push(payload));
    const take = await begin();
    await take.ride(MINUTES * 60, ride);
    await take.end();
    const saved = (await fitness.rides(rider)).find(({ sessionId }) => !before.rides.some(each => each.sessionId === sessionId));
    expect(await rings(rider)).toBe(before.rings + saved.totalRings);
    expect((await fitness.get(`/api/v1/earnings/workout/${saved.sessionId}`)).learners).toMatchObject([{ learnerId: rider, rings: saved.totalRings }]);

    await take.end();
    await take.handback();
    expect(await fitness.rides(rider)).toHaveLength(before.rides.length + 1);

    // The hourly settle pays a ride once nobody can still resume it.
    forward(31 * 60_000);
    const coins = async person => (await fitness.coins(person)).filter(entry => JSON.stringify(entry).includes(saved.sessionId));
    for (const _ of ['this hour', 'the next']) {
      await fitness.settle(rider);
      expect(await coins(rider)).toMatchObject([{ kind: 'earn', currency: 'silver', delta: 3 }]);
    }
    expect(await coins(mainRider.user)).toEqual([]);
    expect(ended).toMatchObject([{ sessionId: saved.sessionId, learnerIds: [rider], finalized: true }]);
    expect(outside).not.toHaveBeenCalled();
    expect(hosts()).toEqual([]);
  }, 90_000);

  it('leaves no trace of the same take in a household without the demo marker', async () => {
    const { house, fitness, lines, take: begin } = await open(mainRider.user, { demo: false });
    await fitness.rides(mainRider.user);
    const files = snapshotTree(house.dataDir);
    const take = await begin();
    await take.ride(90, ride);
    await take.end();
    await take.handback();
    expect(await fitness.rides(mainRider.user)).toHaveLength(2);
    expect(changed(house, files)).toEqual([]);
    expect(lines.map(([event]) => event)).toEqual(['recording.started']);
  }, 60_000);
}
