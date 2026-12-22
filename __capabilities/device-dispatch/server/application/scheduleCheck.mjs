const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function minute(value) {
  if (typeof value !== 'string' || !/^\d{1,2}:\d{2}$/.test(value)) return null;
  const [hour, min] = value.split(':').map(Number);
  // 24:00 is a window's end at midnight.
  return (hour < 24 && min < 60) || (hour === 24 && min === 0) ? hour * 60 + min : null;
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
  let dayIndex, currentMinutes;
  if (timezone) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
      const value = type => parts.find(part => part.type === type)?.value;
      dayIndex = DAYS.indexOf(value('weekday')?.toLowerCase());
      currentMinutes = Number(value('hour')) * 60 + Number(value('minute'));
    } catch { return { available: false, nextWindow: null }; }
  } else {
    dayIndex = now.getDay(); currentMinutes = now.getHours() * 60 + now.getMinutes();
  }
  if (dayIndex < 0 || !Number.isFinite(currentMinutes)) return { available: false, nextWindow: null };
  if (parsed[DAYS[dayIndex]].some(window => currentMinutes >= window.start && currentMinutes < window.end)) return { available: true, nextWindow: null };
  for (let offset = 0; offset <= 7; offset++) {
    const day = DAYS[(dayIndex + offset) % 7];
    const next = parsed[day].find(window => offset > 0 || window.start > currentMinutes);
    if (next) return { available: false, nextWindow: { day, start: next.label } };
  }
  return { available: false, nextWindow: null };
}
