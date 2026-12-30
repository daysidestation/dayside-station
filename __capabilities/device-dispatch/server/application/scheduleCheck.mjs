const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function minute(value) {
  if (typeof value !== 'string' || !/^\d{1,2}:\d{2}$/.test(value)) return null;
  const [hour, min] = value.split(':').map(Number);
  // 24:00 is a window's end at midnight.
  return (hour < 24 && min < 60) || (hour === 24 && min === 0) ? hour * 60 + min : null;
}

/** The weekday (0 is Sunday) and minute it is in a timezone, or on this server's own clock without one. Null when unknown. */
function clockIn(timezone, now) {
  if (!timezone) return { dayIndex: now.getDay(), minutes: now.getHours() * 60 + now.getMinutes() };
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
    const value = type => parts.find(part => part.type === type)?.value;
    const dayIndex = DAYS.indexOf(value('weekday')?.toLowerCase());
    const minutes = Number(value('hour')) * 60 + Number(value('minute'));
    return dayIndex >= 0 && Number.isFinite(minutes) ? { dayIndex, minutes } : null;
  } catch { return null; }
}

/** When the next window starts, as people say it: "today at 3:00 PM", "on Friday at 9:30 AM". Null when nobody can say. */
export function opensAgain(nextWindow, { timezone, now = new Date() } = {}) {
  const start = minute(nextWindow?.start), day = DAYS.indexOf(nextWindow?.day);
  const clock = clockIn(timezone, now);
  if (start == null || day < 0 || !clock) return null;
  const ahead = (day - clock.dayIndex + 7) % 7;
  // This very day, at a time that is past, is next week.
  const when = ahead === 0 && start > clock.minutes ? 'today' : ahead === 1 ? 'tomorrow' : `on ${DAYS[day][0].toUpperCase()}${DAYS[day].slice(1)}`;
  const hour = Math.floor(start / 60) % 24;
  return `${when} at ${hour % 12 || 12}:${String(start % 60).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** A malformed schedule fails closed. A missing schedule leaves access unrestricted. */
export function checkSchedule(schedule, { timezone, now = new Date() } = {}) {
  if (schedule == null) return { available: true, nextWindow: null };
  if (typeof schedule !== 'object' || Array.isArray(schedule)) return { available: false, nextWindow: null };
  const parsed = {};
  for (const day of DAYS) {
    const windows = schedule[day] ?? [];
    if (!Array.isArray(windows)) return { available: false, nextWindow: null };
    parsed[day] = [];
    for (const window of windows) {
      const start = minute(window?.start), end = minute(window?.end);
      if (start == null || end == null || end <= start) return { available: false, nextWindow: null };
      parsed[day].push({ start, end, label: window.start });
    }
    parsed[day].sort((a, b) => a.start - b.start);
  }
  const clock = clockIn(timezone, now);
  if (!clock) return { available: false, nextWindow: null };
  const { dayIndex, minutes: currentMinutes } = clock;
  if (parsed[DAYS[dayIndex]].some(window => currentMinutes >= window.start && currentMinutes < window.end)) return { available: true, nextWindow: null };
  for (let offset = 0; offset <= 7; offset++) {
    const day = DAYS[(dayIndex + offset) % 7];
    const next = parsed[day].find(window => offset > 0 || window.start > currentMinutes);
    if (next) return { available: false, nextWindow: { day, start: next.label } };
  }
  return { available: false, nextWindow: null };
}
