/**
 * What the demo's screens remember. The screens themselves are templates
 * (household/screens/*.example.yml); this adds which menu tiles were opened
 * lately, so each menu starts with what the family uses most, a made-up forecast
 * for the weather panels, saved where a weather service would save one, and the
 * pictures the menus and the art screen ask for.
 */
import path from 'node:path';
import { DataService } from '../../../__backend/src/1_adapters/persistence/files/DataService.mjs';
import { YamlWeatherDatastore } from '../../../__backend/src/1_adapters/persistence/yaml/YamlWeatherDatastore.mjs';
import { loadYamlSafe, saveYaml } from '../../../__backend/src/0_system/utils/FileIO.mjs';
import { between, makeRandom, pick, shiftDate } from './random.mjs';
import { makePictures } from './pictures.mjs';
import { demoNow, localHour, localStamp, localToIso } from './localTime.mjs';

// Menu entries by how recently somebody opened them: the first was last night.
const OPENED = [
  'program:evening-wind-down', 'watchlist:film-night', 'menu:sing-together', 'program:music-box',
  'watchlist:poems-to-hear', 'singalong:nursery/1', 'singalong:carols/2', 'singalong:hymn/2',
];

const FORECAST_DAYS = 10;
const SOURCE = 'demo-seed';
// Weather code, cloud percent and rain (mm an hour) for a dry or a wet day.
const SKIES = [[0, 5, 0], [1, 25, 0], [2, 50, 0], [2, 60, 0], [3, 95, 0], [51, 90, 0.2], [61, 100, 0.8]];

/** Ten days of hourly weather in Celsius, warmest mid-afternoon, colder in winter. */
function makeForecast({ today, now, seed, timeZone }) {
  const hourly = [];
  for (let offset = 0; offset < FORECAST_DAYS; offset += 1) {
    const day = shiftDate(today, offset);
    const random = makeRandom(`${seed}:weather:${day}`);
    const yearDay = (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${day.slice(0, 4)}-01-01T00:00:00Z`)) / 86_400_000;
    const middle = 12 - 11 * Math.cos((2 * Math.PI * (yearDay - 20)) / 365) + between(random, -3, 3);
    const [code, cloud, precip] = pick(random, SKIES);
    for (let hour = 0; hour < 24; hour += 1) {
      const temp = Math.round((middle + 4.5 * Math.cos((2 * Math.PI * (hour - 15)) / 24)) * 10) / 10;
      hourly.push({
        time: `${day} ${String(hour).padStart(2, '0')}:00:00`,
        unix: Math.floor(Date.parse(localToIso(localStamp(day, hour * 60), timeZone)) / 1000),
        temp, feel: Math.round((temp - 1.5) * 10) / 10, precip, code, cloud,
      });
    }
  }
  // The reading "now" is the one for the hour the clock shows; the air is worst at teatime.
  const hour = localHour(demoNow({ now, today, timeZone }), timeZone);
  const current = hourly[hour];
  const aqi = Math.round(between(makeRandom(`${seed}:air:${today}`), 22, 40) + 9 * Math.cos((2 * Math.PI * (hour - 17)) / 24));
  return {
    source: SOURCE, now: new Date(current.unix * 1000).toISOString(), unix: current.unix,
    current: { ...current, aqi, pm10: Math.round(aqi * 0.45), pm2_5: Math.round(aqi * 0.24) }, hourly,
  };
}

async function writeWeather(options) {
  const configService = {
    getDataDir: () => options.dataDir, getDefaultHouseholdId: () => 'default',
    getHouseholdPath: (relative) => path.join(options.dataDir, 'household', relative || ''),
  };
  const store = new YamlWeatherDatastore({ dataService: new DataService({ configService }), configService, logger: { debug() {}, error() {} } });
  const saved = await store.load();
  // A real weather service has been set up since: its readings stand.
  if (saved && saved.source !== SOURCE) return;
  const forecast = makeForecast(options);
  if (JSON.stringify(saved) !== JSON.stringify(forecast)) await store.save(forecast);
}

export async function seedScreens({ dataDir, mediaDir, today, now, seed, timeZone, dryRun = false }) {
  const counts = { menuEntries: OPENED.length, forecastDays: FORECAST_DAYS, pictures: await makePictures({ mediaDir, dryRun }) };
  if (dryRun) return counts;
  const file = path.join(dataDir, 'household/history/menu_memory');
  const memory = loadYamlSafe(file) ?? {};
  const before = JSON.stringify(memory);
  const random = makeRandom(`${seed}:menus:${today}`);
  OPENED.forEach((id, index) => {
    const opened = localToIso(localStamp(shiftDate(today, -1 - index), 1080 + random() * 90), timeZone);
    // A tile somebody opened since keeps its own, later time.
    memory[id] = Math.max(Number(memory[id]) || 0, Math.floor(Date.parse(opened) / 1000));
  });
  if (JSON.stringify(memory) !== before) saveYaml(file, memory);
  await writeWeather({ dataDir, today, now, seed, timeZone });
  return counts;
}
