/**
 * Eight days of saved readings for the Home dashboard, which shows them when no
 * Home Assistant is connected. The file is a rolling window that ends now;
 * entities the seeder did not name are kept.
 */
import path from 'node:path';
import { readContent } from '../content.mjs';
import { between, makeRandom, shiftDate } from '../random.mjs';
import { localStamp, localToIso } from '../localTime.mjs';
import { localNow } from './progress.mjs';
import { dayName, minutesOf, readYaml, round, writeYaml } from './files.mjs';

const DAYS = 8;
const HOME = readContent('household/home');

const spansOf = (times) => times.map(({ from, to }) => [minutesOf(from), minutesOf(to)]);
const LIT = new Map(HOME.lights.map(({ id, lit }) => [id, spansOf(lit)]));
const COOKING = spansOf(HOME.cooking);
const within = (minute, spans) => spans.some(([from, to]) => minute >= from && minute < to);

export function savedReadings({ today, now, seed, timeZone }) {
  const until = localNow({ today, now, timeZone });
  const series = new Map();
  const point = (id, day, minute, value) => {
    if (localStamp(day, minute) > until) return; // has not happened yet
    if (!series.has(id)) series.set(id, []);
    series.get(id).push([localToIso(localStamp(day, minute), timeZone), value]);
  };
  let batteryDrop = 0;
  for (let offset = 1 - DAYS; offset <= 0; offset += 1) {
    const day = shiftDate(until.slice(0, 10), offset);
    const random = makeRandom(`${seed}:home:${day}`);
    const jitter = () => Math.round(between(random, -12, 12));
    const lit = [];
    for (const [id, spans] of LIT) {
      if (spans[0][0] > 0) point(id, day, 0, 'off');
      for (const [from, to] of spans) {
        const on = from === 0 ? 0 : from + jitter();
        const off = to === 1440 ? 1440 : to + jitter();
        point(id, day, on, 'on');
        if (off < 1440) point(id, day, off, 'off');
        lit.push([on, off]);
      }
    }
    let kwh = 0;
    for (let minute = 0; minute < 1440; minute += 30) {
      const outside = -Math.cos(((minute - 180) / 1440) * 2 * Math.PI);
      const cooking = within(minute, COOKING);
      const watts = Math.round(between(random, 230, 330) + (cooking ? between(random, 1100, 1900) : 0)
        + 45 * lit.filter(([from, to]) => minute >= from && minute < to).length);
      kwh += watts / 2000;
      point('sensor.house_power', day, minute, watts);
      point('sensor.house_energy_today', day, minute, round(kwh, 2));
      if (minute % 120 === 0) {
        for (const { id, usual, swing } of HOME.temperatures) {
          point(id, day, minute, round(usual + outside * swing + between(random, -0.4, 0.4), 1));
        }
        point('sensor.kitchen_humidity', day, minute, Math.round(between(random, 38, 47) + (cooking ? 8 : 0)));
      }
    }
    const show = HOME.television[dayName(day)] ?? HOME.television.other_days;
    point('sensor.living_room_tv_power', day, 0, 1);
    point('sensor.living_room_tv_power', day, minutesOf(show.from), 118);
    point('sensor.living_room_tv_power', day, minutesOf(show.to), 1);
    point('binary_sensor.kitchen_occupancy', day, 0, 'off');
    for (const [from, to] of spansOf(HOME.someone_in_the_kitchen)) {
      point('binary_sensor.kitchen_occupancy', day, from + jitter(), 'on');
      point('binary_sensor.kitchen_occupancy', day, to + jitter(), 'off');
    }
    point('binary_sensor.front_door', day, 0, 'off');
    for (const at of HOME.front_door_opens) {
      const opened = minutesOf(at) + jitter();
      point('binary_sensor.front_door', day, opened, 'on');
      point('binary_sensor.front_door', day, opened + 1, 'off');
    }
    batteryDrop += random() < 0.3 ? 1 : 0;
    for (const { id, percent } of HOME.batteries) point(id, day, 0, percent - batteryDrop);
  }

  const entity = ({ id, name, room }, kind = {}) => ({ id, name, room, ...kind, history: series.get(id) });
  return {
    rooms: HOME.rooms,
    entities: [
      ...HOME.lights.map((light) => entity(light)),
      ...HOME.temperatures.map((sensor) => entity(sensor, { device_class: 'temperature', unit: '°F' })),
      ...HOME.sensors.map(({ id, name, room, ...kind }) => entity({ id, name, room }, kind)),
      ...HOME.batteries.map((sensor) => entity(sensor, { device_class: 'battery', unit: '%' })),
    ],
  };
}

export function seedHomeReadings({ dataDir, today, now, seed, timeZone, dryRun = false }) {
  const file = path.join(dataDir, 'household', 'home', 'saved-readings.yml');
  const next = savedReadings({ today, now, seed, timeZone });
  const before = readYaml(file, {});
  const added = (rows = [], ours) => rows.filter((row) => !ours.some((mine) => mine.id === row.id));
  const document = {
    rooms: [...next.rooms, ...added(before.rooms, next.rooms)],
    entities: [...next.entities, ...added(before.entities, next.entities)],
  };
  if (!dryRun) writeYaml(file, document);
  return { rooms: next.rooms.length, entities: next.entities.length };
}
