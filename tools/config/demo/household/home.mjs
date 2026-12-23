/**
 * Eight days of saved readings for the Home dashboard, which shows them when no
 * Home Assistant is connected. The file is a rolling window that ends now;
 * entities the seeder did not name are kept.
 */
import path from 'node:path';
import { between, makeRandom, shiftDate } from '../random.mjs';
import { localStamp, localToIso } from '../localTime.mjs';
import { localNow } from './progress.mjs';
import { readYaml, round, weekday, writeYaml } from './files.mjs';

const DAYS = 8;
const ROOMS = [
  { id: 'kitchen', name: 'Kitchen' },
  { id: 'living_room', name: 'Living room' },
  { id: 'music_room', name: 'Music room' },
  { id: 'bedrooms', name: 'Bedrooms' },
  { id: 'boat_shed', name: 'Boat shed' },
  { id: 'front_door', name: 'Front door' },
];

// id, name, room, [[on minute, off minute]…] on an ordinary day
const LIGHTS = [
  ['light.kitchen', 'Kitchen light', 'kitchen', [[395, 480], [1035, 1260]]],
  ['light.living_room_lamp', 'Reading lamp', 'living_room', [[1080, 1320]]],
  ['light.music_room', 'Piano light', 'music_room', [[985, 1050]]],
  ['light.littlest_nightlight', 'Night light', 'bedrooms', [[0, 390], [1170, 1440]]],
  ['light.boat_shed', 'Boat shed light', 'boat_shed', [[1190, 1290]]],
];
const TEMPERATURES = [
  ['sensor.kitchen_temperature', 'Kitchen temperature', 'kitchen', 69.5],
  ['sensor.living_room_temperature', 'Living room temperature', 'living_room', 70],
  ['sensor.bedroom_temperature', 'Bedroom temperature', 'bedrooms', 66.5],
  ['sensor.boat_shed_temperature', 'Boat shed temperature', 'boat_shed', 54],
];
const BATTERIES = [
  ['sensor.front_door_battery', 'Front door sensor battery', 'front_door', 83],
  ['sensor.boat_shed_battery', 'Boat shed sensor battery', 'boat_shed', 14],
];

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
    for (const [id, , , spans] of LIGHTS) {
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
      const cooking = (minute >= 420 && minute < 480) || (minute >= 1020 && minute < 1110);
      const watts = Math.round(between(random, 230, 330) + (cooking ? between(random, 1100, 1900) : 0)
        + 45 * lit.filter(([from, to]) => minute >= from && minute < to).length);
      kwh += watts / 2000;
      point('sensor.house_power', day, minute, watts);
      point('sensor.house_energy_today', day, minute, round(kwh, 2));
      if (minute % 120 === 0) {
        for (const [id, , room, base] of TEMPERATURES) {
          point(id, day, minute, round(base + outside * (room === 'boat_shed' ? 8 : 1.6) + between(random, -0.4, 0.4), 1));
        }
        point('sensor.kitchen_humidity', day, minute, Math.round(between(random, 38, 47) + (cooking ? 8 : 0)));
      }
    }
    // Movie night on Friday; a shorter show on other evenings.
    const show = weekday(day) === 5 ? [1130, 1265] : [1140, 1185];
    point('sensor.living_room_tv_power', day, 0, 1);
    point('sensor.living_room_tv_power', day, show[0], 118);
    point('sensor.living_room_tv_power', day, show[1], 1);
    point('binary_sensor.kitchen_occupancy', day, 0, 'off');
    for (const [from, to] of [[400, 475], [700, 745], [1010, 1150]]) {
      point('binary_sensor.kitchen_occupancy', day, from + jitter(), 'on');
      point('binary_sensor.kitchen_occupancy', day, to + jitter(), 'off');
    }
    point('binary_sensor.front_door', day, 0, 'off');
    for (const at of [452, 935, 1062]) {
      const opened = at + jitter();
      point('binary_sensor.front_door', day, opened, 'on');
      point('binary_sensor.front_door', day, opened + 1, 'off');
    }
    batteryDrop += random() < 0.3 ? 1 : 0;
    for (const [id, , , level] of BATTERIES) point(id, day, 0, level - batteryDrop);
  }

  const entity = (id, name, room, extra = {}) => ({ id, name, room, ...extra, history: series.get(id) });
  return {
    rooms: ROOMS,
    entities: [
      ...LIGHTS.map(([id, name, room]) => entity(id, name, room)),
      ...TEMPERATURES.map(([id, name, room]) => entity(id, name, room, { device_class: 'temperature', unit: '°F' })),
      entity('sensor.kitchen_humidity', 'Kitchen humidity', 'kitchen', { device_class: 'humidity', unit: '%' }),
      entity('sensor.house_power', 'Whole house power', null, { device_class: 'power', unit: 'W' }),
      entity('sensor.house_energy_today', 'Energy today', null, { device_class: 'energy', unit: 'kWh' }),
      entity('sensor.living_room_tv_power', 'Television power', 'living_room', { device_class: 'power', unit: 'W' }),
      entity('binary_sensor.kitchen_occupancy', 'Someone in the kitchen', 'kitchen', { device_class: 'occupancy' }),
      entity('binary_sensor.front_door', 'Front door', 'front_door', { device_class: 'door' }),
      ...BATTERIES.map(([id, name, room]) => entity(id, name, room, { device_class: 'battery', unit: '%' })),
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
