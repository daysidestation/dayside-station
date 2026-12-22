/** The household apps' demo data: Home, Auto, coins, agendas, do-now and art. */
import { seedAgendas } from './household/agendas.mjs';
import { seedArt } from './household/art.mjs';
import { seedCoins } from './household/coins.mjs';
import { seedDispatches } from './household/dispatches.mjs';
import { seedHomeReadings } from './household/home.mjs';
import { seedVehicles } from './household/vehicles.mjs';

/** Writes four weeks of household activity up to `now`, or adds what has happened since the last run; with `dryRun`, only counts it. */
export async function seedHousehold(options) {
  return {
    home: seedHomeReadings(options),
    auto: await seedVehicles(options),
    coins: await seedCoins(options),
    agendas: await seedAgendas(options),
    donow: await seedDispatches(options),
    art: await seedArt(options),
  };
}
