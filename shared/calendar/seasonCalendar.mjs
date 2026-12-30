// seasonCalendar.mjs — pure season/date maths shared by art and menus.
// Anchors: `thanksgiving` (US, 4th Thu of Nov), `epiphany` (Jan 6), `christmas`
// (Dec 25), or a fixed `MM-DD`, each with an optional +N/-N day offset.

const DAY_MS = 86400000;
export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

// A calendar day as a UTC day number — timezone/DST free arithmetic.
const dayNum = (y, m, d) => Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);

function thanksgiving(year) {
  const dow = new Date(Date.UTC(year, 10, 1)).getUTCDay();      // Nov 1 weekday
  const firstThu = 1 + ((4 - dow + 7) % 7);
  return dayNum(year, 11, firstThu + 21);
}

// "thanksgiving+1" | "epiphany" | "12-25" → day number in `year`.
export function anchorDay(spec, year) {
  const m = String(spec).trim().match(/^([a-z]+|\d{2}-\d{2})\s*([+-]\s*\d+)?$/i);
  if (!m) throw new Error(`seasonal: bad anchor "${spec}"`);
  const [, name, off] = m;
  const offset = off ? Number(off.replace(/\s+/g, '')) : 0;
  let base;
  const key = name.toLowerCase();
  if (key === 'thanksgiving') base = thanksgiving(year);
  else if (key === 'epiphany') base = dayNum(year, 1, 6);
  else if (key === 'christmas') base = dayNum(year, 12, 25);
  else if (/^\d{2}-\d{2}$/.test(name)) base = dayNum(year, Number(name.slice(0, 2)), Number(name.slice(3)));
  else throw new Error(`seasonal: unknown anchor "${spec}"`);
  return base + offset;
}

// Local calendar date (and weekday) of `now` in `timeZone`.
export function localDay(now, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  const year = Number(get('year'));
  return {
    year, num: dayNum(year, Number(get('month')), Number(get('day'))),
    weekday: String(get('weekday')).toLowerCase().slice(0, 3),
  };
}

// The season containing `today`, as { season, start, end, startYear } — or null
// (start and end are day numbers, both days included). A season that
// begins in year Y may end in Y+1 (Thanksgiving → Epiphany), so check both.
export function activeSeason(seasons, today) {
  for (const season of seasons) {
    for (const startYear of [today.year, today.year - 1]) {
      const start = anchorDay(season.from, startYear);
      let end = anchorDay(season.to, startYear);
      if (end < start) end = anchorDay(season.to, startYear + 1);
      if (today.num >= start && today.num <= end) return { season, start, end, startYear };
    }
  }
  return null;
}

// Named seasons usable by rules that say `season: christmas`.
export const NAMED_SEASONS = {
  christmas: { from: 'thanksgiving+1', to: 'epiphany' },
};
