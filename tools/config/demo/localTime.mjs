/** The instant a wall clock reads `YYYY-MM-DD HH:mm:ss` in a time zone, as an ISO string. */
export function localToIso(localTime, timeZone) {
  const wanted = Date.parse(localTime.replace(' ', 'T') + 'Z');
  const reading = new Intl.DateTimeFormat('sv-SE', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  let instant = wanted;
  // Twice: the second pass settles a time next to a daylight-saving change.
  for (let pass = 0; pass < 2; pass += 1) {
    instant += wanted - Date.parse(reading.format(new Date(instant)).replace(' ', 'T') + 'Z');
  }
  return new Date(instant).toISOString();
}

const two = (value) => String(value).padStart(2, '0');

/** `YYYY-MM-DD HH:mm:ss` for a day and minutes after midnight. */
export const localStamp = (day, minutes) => `${day} ${two(Math.floor(minutes / 60))}:${two(Math.floor(minutes) % 60)}:00`;
