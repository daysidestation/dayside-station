import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createAutomotiveApi } from './server/composition/automotiveApi.mjs';

const base = '/api/v1/automotive', van = base + '/vehicles/van', one = base + '/vehicles/{id}';
const logger = { debug() {}, info() {}, warn() {}, error() {} };
let directory;
beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'automotive-contract-')); });
afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

const write = (file, content) => { fs.mkdirSync(path.dirname(path.join(directory, file)), { recursive: true }); fs.writeFileSync(path.join(directory, file), content); };
/** Every stored file and its content, to show that a refusal changed nothing. */
const stored = () => Object.fromEntries(fs.readdirSync(directory, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
  .map(entry => { const file = path.join(entry.parentPath, entry.name); return [path.relative(directory, file), fs.readFileSync(file, 'utf8')]; }));

/** The real records and use cases, over made-up files in a temporary folder. */
async function automotive() {
  const now = Date.now(), at = minutes => new Date(now - 86400000 + minutes * 60000).toISOString(), day = at(0).slice(0, 10);
  const trip = { trip_id: 'trip-1', started: at(0), ended: at(10), time_source: 'gps', distance_km: 4, duration_s: 600, max_speed_kph: 50, ecu: true, samples: 3, file: 'trips/2030-01/trip-1.yml' };
  write('automotive/van/vehicle.yml', 'label: Van\nyear: 2030\n');
  write('automotive/van/fuel.yml', JSON.stringify([{ id: 'fuel-1', date: '2030-01-01', odometer_km: 1000, volume_l: 40, price_total: 60 }, { id: 'fuel-2', date: '2030-01-10', odometer_km: 1500, volume_l: 40, price_total: 60 }]));
  write('automotive/van/service.yml', JSON.stringify([{ id: 'service-1', date: '2030-01-01', type: 'oil-change', interval_months: 6 }]));
  write('automotive/van/documents.yml', JSON.stringify([{ id: 'manual', kind: 'manual', label: 'Manual', file: 'manual.pdf' }, { id: 'title', kind: 'title', label: 'Title' }]));
  write('automotive/van/files/manual.pdf', '%PDF example');
  write('automotive/places.yml', JSON.stringify({ places: { station: { label: 'Example station', lat: 1.5, lon: 2.5, kind: 'fuel' } } }));
  write('automotive/log/van/' + day + '.yml', JSON.stringify([{ kind: 'trip', ts: at(10), ...trip }, { kind: 'event', event: 'harsh-motion', ts: at(5), g: 0.6, acc: [0, 0.6, 0], speed_kph: 40 }, { kind: 'snapshot', ts: at(10), battery_v: 12.6, fuel_pct: 90 }]));
  write('automotive/log/van/trips/2030-01/trip-1.yml', JSON.stringify({ meta: trip, units: { speed_kph: 'km/h' }, samples: [{ t: 0, lat: 1.5, lon: 2.5, speed_kph: 0, fuel_pct: 20 }, { t: 300, lat: 1.6, lon: 2.6, speed_kph: 50, fuel_pct: 90 }, { t: 600, lat: 1.7, lon: 2.7, speed_kph: 0 }] }));
  return routerFixture({ owner: '__app_modules/household/auto', count: 28, owned: row => row.operation.split(' ')[1].startsWith(base), 
    mount: app => app.use(base, createAutomotiveApi({ logger, configService: { getDataDir: () => directory, getHouseholdPath: relative => path.join(directory, relative) } }).router) });
}

const reads = [[base + '/vehicles', base + '/vehicles'], [van, one], [van + '/journeys', one + '/journeys'], [van + '/trip?file=trips/2030-01/trip-1.yml', one + '/trip'], [van + '/events', one + '/events'], [van + '/fuel', one + '/fuel'],
  [van + '/service', one + '/service'], [van + '/documents', one + '/documents'], [base + '/service-types', base + '/service-types'], [base + '/places', base + '/places']];
const manual = van + '/documents/manual/file';
const writes = [['post', van + '/fuel', one + '/fuel', { id: 'fuel-3', date: '2030-01-20', volumeL: 30, odometerKm: 1900, priceTotal: 45 }], ['post', van + '/service', one + '/service', { id: 'service-2', date: '2030-01-20', type: 'tires', cost: 300 }],
  ['post', base + '/places', base + '/places', { label: 'Example shop', lat: 3, lon: 4, kind: 'store' }], ['delete', van + '/fuel/fuel-1', one + '/fuel/{logId}'], ['delete', van + '/service/service-1', one + '/service/{recordId}'], ['delete', base + '/places/station', base + '/places/{placeId}']];

it('shows where vehicles have been only to a member holding the read grant', async () => {
  const { as, grant, valid, state } = await automotive();
  const member = as('member'), before = stored();
  for (const url of [...reads.map(([path]) => path), manual]) {
    await as(null).get(url).expect(401);
    const refused = await member.get(url).expect(403);
    expect(refused.text).not.toMatch(/Van|Example station|trip-1/);
    await member.head(url).expect(403);
  }
  grant('automotive.read');
  const bodies = {};
  for (const [url, route] of reads) {
    bodies[route] = valid('get', route, await member.get(url).expect(200));
    await member.head(url).expect(200);
  }
  // The records above reach every part of the declared answers.
  expect(bodies[one + '/journeys'].journeys[0]).toMatchObject({ leg_count: 1, origin: { place_id: 'station' }, harsh_events: [{ g: 0.6 }] });
  expect(bodies[one + '/trip'].track).toHaveLength(3);
  expect(bodies[one + '/fuel']).toMatchObject({ summary: { needsMoreData: false }, detected: [{ to_pct: 90 }] });
  expect(bodies[one]).toMatchObject({ label: 'Van', trip_count: 1, last_snapshot: { battery_v: 12.6 }, reminders: [{ id: 'service:oil-change' }] });
  const file = await member.get(manual).expect(200).expect('Content-Type', /^application\/pdf/).expect('Cache-Control', 'private, no-store');
  expect(file.body.toString()).toBe('%PDF example');
  await member.head(manual).expect(200);
  valid('get', one + '/documents/{documentId}/file', await member.get(van + '/documents/title/file').expect(404));
  valid('get', one + '/trip', await member.get(van + '/trip?file=../../van/vehicle').expect(404));
  valid('get', one, await member.get(base + '/vehicles/unknown').expect(200));
  // Reading never adds or removes a record.
  for (const [method, url, , input] of writes) await member[method](url).send(input).expect(403);
  expect(stored()).toEqual(before);
  await member.get(base + '/places?household=away').expect(403);
  state.current = false;
  for (const url of [...reads.map(([path]) => path), manual]) await member.get(url).expect(403);
});

it('changes vehicle records only for a member holding the write grant', async () => {
  const { as, grant, valid, state } = await automotive();
  const member = as('member'), before = stored();
  for (const [method, url, , input] of writes) {
    await as(null)[method](url).send(input).expect(401);
    await member[method](url).send(input).expect(403);
  }
  expect(stored()).toEqual(before);
  grant('automotive.write');
  await member.get(van).expect(403);
  const bodies = [];
  for (const [method, url, route, input] of writes) bodies.push(valid(method, route, await member[method](url).send(input).expect(200)));
  expect(bodies).toMatchObject([{ id: 'fuel-3', price_per_litre: 1.5 }, { id: 'service-2' }, { id: 'example-shop' }, { deleted: true }, { deleted: true }, { deleted: true }]);
  const after = stored();
  expect(after['automotive/van/fuel.yml']).toContain('fuel-3');
  expect(after['automotive/van/fuel.yml']).not.toContain('fuel-1');
  // Recorded drives are untouched by every write.
  expect(Object.entries(after).filter(([file]) => file.includes('/log/'))).toEqual(Object.entries(before).filter(([file]) => file.includes('/log/')));
  valid('post', one + '/fuel', await member.post(van + '/fuel').send({ date: '2030-01-20', volumeL: 0 }).expect(400));
  valid('post', one + '/service', await member.post(van + '/service').send({ date: '2030-01-20' }).expect(400));
  valid('post', base + '/places', await member.post(base + '/places').send({ label: 'Nowhere' }).expect(400));
  state.current = false;
  for (const [method, url, , input] of writes) await member[method](url).send(input).expect(403);
  expect(stored()).toEqual(after);
});
