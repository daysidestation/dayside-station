/**
 * The made-up vehicles in content/household/vehicles.yml, with four weeks of
 * trips, two months of fill-ups and their maintenance history.
 *
 * Every day's driving depends only on the seed and the date, and the odometer
 * and tank are counted up from a fixed first day. A later run therefore agrees
 * with the past and adds only the drives finished since.
 */
import path from 'node:path';
import { Document } from '../../../../__app_modules/household/auto/server/domain/entities/Document.mjs';
import { FuelLog } from '../../../../__app_modules/household/auto/server/domain/entities/FuelLog.mjs';
import { ServiceRecord } from '../../../../__app_modules/household/auto/server/domain/entities/ServiceRecord.mjs';
import { GeoFix } from '../../../../__app_modules/household/auto/server/domain/value-objects/GeoFix.mjs';
import { Place } from '../../../../__app_modules/household/auto/server/domain/value-objects/Place.mjs';
import { YamlAutomotiveTripStore } from '../../../../__app_modules/household/auto/server/adapters/ingress/YamlAutomotiveTripStore.mjs';
import { YamlPlaceDatastore } from '../../../../__app_modules/household/auto/server/adapters/persistence/YamlPlaceDatastore.mjs';
import { YamlVehicleRecordDatastore } from '../../../../__app_modules/household/auto/server/adapters/persistence/YamlVehicleRecordDatastore.mjs';
import { readContent } from '../content.mjs';
import { between, makeRandom, shiftDate } from '../random.mjs';
import { localStamp, localToIso } from '../localTime.mjs';
import { openWindow } from './progress.mjs';
import { SEEDED, dayName, fillIn, isSeeded, minutesOf, noLogger, readYaml, round, writeFile, writeYaml } from './files.mjs';

const FUEL_DAYS = 60; // a tank lasts weeks; fewer days leave no fuel economy to show
const SERVICE_AT = 660; // work on a vehicle is finished by eleven in the morning

const { first_day: FIRST_DAY, places, vehicles: VEHICLES, papers: PAPERS } = readContent('household/vehicles');
const PLACES = new Map(places.map((place) => [place.id, place]));
const fixOf = (place) => new GeoFix({ lat: PLACES.get(place).lat, lon: PLACES.get(place).lon });
// Roads are longer than a straight line.
const roadKm = (from, to) => fixOf(from).distanceKmTo(fixOf(to)) * 1.28;

/** The outings that happen on a day. */
const outingsOn = (vehicle, day, random) => vehicle.outings
  .filter(({ days }) => days.includes(dayName(day)))
  .map((outing) => (outing.chance === undefined || random() < outing.chance ? outing : outing.otherwise))
  .filter(Boolean);

/** Every leg driven from the first day through `through`, with odometer and tank levels. */
function driveLog(vehicle, { through, seed }) {
  const legs = [];
  const fills = [];
  let km = vehicle.odometer;
  let tankPct = 82;
  for (let day = FIRST_DAY; day <= through; day = shiftDate(day, 1)) {
    const random = makeRandom(`${seed}:drive:${vehicle.id}:${day}`);
    let index = 0;
    for (const { leaves, stops } of outingsOn(vehicle, day, random)) {
      const departs = minutesOf(leaves);
      const route = ['home', ...(tankPct < 30 ? ['fuel'] : []), ...stops, 'home'];
      let minute = departs + Math.round(between(random, -4, 6));
      for (let leg = 1; leg < route.length; leg += 1) {
        const distance = roadKm(route[leg - 1], route[leg]) * between(random, 0.97, 1.06);
        const minutes = Math.max(4, Math.round((distance / between(random, 36, 47)) * 60));
        const used = ((distance * vehicle.litres_per_100_km) / 100 / vehicle.tank) * 100;
        legs.push({
          id: `${SEEDED}${vehicle.trip_code}${day.replaceAll('-', '')}${index}`, day, minute, minutes, distance,
          from: route[leg - 1], to: route[leg], startKm: km, endKm: km + distance, startPct: tankPct, endPct: tankPct - used,
          topKph: Math.round(between(random, 58, 84)),
        });
        index += 1;
        km += distance;
        tankPct -= used;
        minute += minutes;
        if (route[leg] === 'fuel') {
          const litres = ((96 - tankPct) / 100) * vehicle.tank;
          fills.push({ day, minute, km, litres, price: litres * between(random, 0.86, 1.02) });
          tankPct = 96;
          minute += 7;
        } else if (route[leg] === 'dock') minute += departs < 480 ? 490 : 80; // a working day, or an errand
        else if (route[leg] === 'school') minute += 6;
        else minute += Math.round(between(random, 24, 55));
      }
    }
  }
  return { legs, fills, km };
}

function tripOf(leg, timeZone) {
  const started = localToIso(localStamp(leg.day, leg.minute), timeZone);
  const seconds = leg.minutes * 60;
  const ended = new Date(Date.parse(started) + seconds * 1000).toISOString();
  const [from, to] = [PLACES.get(leg.from), PLACES.get(leg.to)];
  const steps = Math.max(6, leg.minutes);
  const samples = Array.from({ length: steps + 1 }, (_, step) => {
    const part = step / steps;
    // A gentle bend, so the route is not a ruled line.
    const bend = Math.sin(part * Math.PI) * 0.004;
    return {
      t: Math.round(part * seconds),
      lat: round(from.lat + (to.lat - from.lat) * part + bend, 5),
      lon: round(from.lon + (to.lon - from.lon) * part + bend, 5),
      speed_kph: step === 0 || step === steps ? 0 : Math.round(leg.topKph * (0.55 + 0.45 * Math.sin(part * Math.PI))),
      fuel_pct: round(leg.startPct + (leg.endPct - leg.startPct) * part, 1),
    };
  });
  const summary = {
    started, ended, time_source: 'device', duration_s: seconds, distance_km: round(leg.distance, 2),
    max_speed_kph: Math.max(...samples.map((sample) => sample.speed_kph)), ecu: true,
    odometer_start_km: round(leg.startKm, 1), odometer_end_km: round(leg.endKm, 1),
  };
  return {
    meta: { trip_id: leg.id, received: ended, ...summary, samples: samples.length, gps_fix_pct: 100, dtc_read: true, dtc: [] },
    units: { t: 's', speed_kph: 'km/h', fuel_pct: '%' },
    samples,
  };
}

/** A one-page PDF with a few lines of text: the smallest thing the glove box can open. */
function pagePdf(lines) {
  const text = lines.map((line, index) => `${index ? '0 -26 Td ' : ''}(${line.replace(/[()\\]/g, '\\$&')}) Tj`).join('\n');
  const stream = `BT /F1 16 Tf 60 700 Td\n${text}\nET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const at = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const table = offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('');
  return `${body}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`;
}

/** The yearly paper with this month and day that covers `today`. */
function yearlyTerm(today, monthDay) {
  const year = Number(today.slice(0, 4));
  const start = `${year}-${monthDay}` <= today ? year : year - 1;
  return { issued: `${start}-${monthDay}`, expires: `${start + 1}-${monthDay}` };
}

export async function seedVehicles({ dataDir, today, now, seed, timeZone, dryRun = false }) {
  const root = path.join(dataDir, 'household', 'automotive');
  const logRoot = path.join(root, 'log');
  const records = new YamlVehicleRecordDatastore({ recordsRoot: root, logger: noLogger });
  const trips = new YamlAutomotiveTripStore({ root: logRoot });
  const placeStore = new YamlPlaceDatastore({ recordsRoot: root, logger: noLogger });
  const window = openWindow('auto', { dataDir, today, now, timeZone });
  const through = window.today;
  const counts = { vehicles: VEHICLES.length, trips: 0, fillUps: 0, services: 0 };

  if (!dryRun && window.first) {
    for (const { id, name, kind } of places) {
      await placeStore.savePlace(new Place({ id, label: name, fix: fixOf(id), radiusM: 180, kind }));
    }
  }

  for (const vehicle of VEHICLES) {
    const { legs, fills } = driveLog(vehicle, { through, seed });
    const recent = legs.filter((leg) => window.includes(leg.day, leg.minute + leg.minutes));
    counts.trips += recent.length;

    const byDay = new Map();
    for (const leg of recent) {
      const trip = tripOf(leg, timeZone);
      const file = dryRun ? null : await trips.save(vehicle.id, trip, timeZone);
      const { received, gps_fix_pct: _fix, dtc_read: _read, dtc: _dtc, ...summary } = trip.meta;
      if (!byDay.has(leg.day)) byDay.set(leg.day, []);
      byDay.get(leg.day).push({ kind: 'trip', trip_id: leg.id, ts: received, file, ...summary }, {
        kind: 'snapshot', source: 'demo', ts: received, battery_v: 12.6, fuel_pct: Math.round(leg.endPct), coolant_c: 88,
        dtc: [], gps: { lat: PLACES.get(leg.to).lat, lon: PLACES.get(leg.to).lon }, odometer_km: round(leg.endKm, 1),
      });
    }

    // Where the newest fill-up is left for a person to log, each is logged at the next one.
    const loggedAt = (fill, index) => (vehicle.newest_fill_up_not_logged ? fills[index + 1] : fill);
    const fuelRows = fills.filter((fill, index) => {
      const at = loggedAt(fill, index);
      if (!at) return false;
      if (window.first) return at.day >= shiftDate(window.today, -FUEL_DAYS) && localStamp(at.day, at.minute) <= window.until;
      return window.includes(at.day, at.minute);
    });
    counts.fillUps += fuelRows.length;

    const services = vehicle.service.flatMap(({ type, first_after_days: firstAfter, every_days: everyDays, due_every_months: months = null, vendor, cost, notes = '' }) => {
      const rows = [];
      for (let day = shiftDate(FIRST_DAY, firstAfter); day <= through; day = shiftDate(day, everyDays)) {
        // The first run writes the whole service history, older than the drives.
        if (window.first ? localStamp(day, SERVICE_AT) > window.until : !window.includes(day, SERVICE_AT)) continue;
        const at = legs.findLast((leg) => localStamp(leg.day, leg.minute) <= localStamp(day, SERVICE_AT));
        rows.push(new ServiceRecord({
          id: `${SEEDED}${type}-${day}`, date: new Date(`${day}T00:00:00Z`), type, vendor, cost,
          odometerKm: at ? Math.round(at.endKm) : vehicle.odometer, intervalMonths: months, notes,
        }));
      }
      return rows;
    });
    counts.services += services.length;
    if (dryRun) continue;

    for (const [day, rows] of byDay) {
      const file = path.join(logRoot, vehicle.id, `${day}.yml`);
      const kept = readYaml(file, []);
      const known = new Set(kept.map((row) => row.trip_id));
      const added = rows.filter((row, index) => !known.has(rows[index - (index % 2)].trip_id)); // a trip and its snapshot
      writeYaml(file, [...kept, ...added].sort((a, b) => String(a.ts).localeCompare(String(b.ts))));
    }
    if (window.first && !await records.readVehicle(vehicle.id)) {
      await records.saveVehicle(vehicle.id, { ...vehicle.record, odometer: { pid_a6_verified: true } });
    }
    const byHand = new Set((await records.listFuelLogs(vehicle.id)).filter((log) => !isSeeded(log.id)).map((log) => log.date.toISOString().slice(0, 10)));
    for (const fill of fuelRows) {
      if (byHand.has(fill.day)) continue; // a visitor logged this one
      await records.saveFuelLog(vehicle.id, new FuelLog({
        id: `${SEEDED}fuel-${fill.day}`, date: new Date(`${fill.day}T00:00:00Z`), odometerKm: Math.round(fill.km),
        volumeL: round(fill.litres, 2), priceTotal: round(fill.price, 2), placeId: 'fuel',
      }));
    }
    for (const service of services) await records.saveServiceRecord(vehicle.id, service);

    const card = `registration-${vehicle.id}.pdf`;
    const registration = yearlyTerm(window.today, vehicle.registration_renews);
    // Papers are written once, then again only when a yearly one is renewed.
    const renewed = (term) => window.first || window.includes(term.issued, 1);
    const insurance = yearlyTerm(window.today, PAPERS.insurance.renews);
    if (renewed(registration)) writeFile(path.join(root, vehicle.id, 'files', card), pagePdf(
      PAPERS.registration.page.map((line) => fillIn(line, { vehicle: vehicle.record.label, ...registration })),
    ));
    for (const document of [
      { id: `${SEEDED}registration`, kind: 'registration', label: PAPERS.registration.label, file: card, ...registration },
      { id: `${SEEDED}insurance`, kind: 'insurance', label: PAPERS.insurance.label, ...insurance },
      { id: `${SEEDED}manual`, kind: 'manual', ...PAPERS.manual },
    ]) if (window.first || (document.issued && renewed(document))) await records.saveDocument(vehicle.id, new Document(document));
  }
  if (!dryRun) window.close();
  return counts;
}
