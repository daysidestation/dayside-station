import { NotificationAttention } from '#domains/notification/value-objects/NotificationAttention.mjs';
import { NotificationView } from '#domains/notification/value-objects/NotificationView.mjs';
import { NotificationCar } from '#domains/notification/value-objects/NotificationCar.mjs';
import { formatClockTime } from '#domains/notification/push/pushText.mjs';

const DEFAULT_LEAD_MINUTES = 5;
const MAX_LEAD_MINUTES = 240;
const DEFAULT_ATTENTION = Object.freeze({ level: 'heads-up' });

/**
 * The household's `calendar_reminders:` block (notifications.yml), checked. A rule
 * that cannot be used is dropped with the reason; the others still run.
 *
 *   - user: <username>
 *     lead_minutes: 5                       # 1-240, default 5
 *     attention: { level: full-screen, vibration: double, timeoutSec: 300 }   # default heads-up
 *     calendars: [primary]                  # optional: calendar ids, or primary
 */
export function parseCalendarReminderRules(raw) {
  const rules = [];
  const errors = [];
  if (!Array.isArray(raw)) return { rules, errors };
  raw.forEach((entry, index) => {
    const where = `calendar_reminders[${index}]`;
    if (!entry || typeof entry.user !== 'string' || !entry.user.trim()) { errors.push(`${where}: user is required`); return; }
    const lead = entry.lead_minutes ?? DEFAULT_LEAD_MINUTES;
    if (!Number.isInteger(lead) || lead < 1 || lead > MAX_LEAD_MINUTES) { errors.push(`${where}: lead_minutes must be 1-${MAX_LEAD_MINUTES}`); return; }
    const attention = entry.attention && typeof entry.attention === 'object' ? { ...DEFAULT_ATTENTION, ...entry.attention } : { ...DEFAULT_ATTENTION };
    try {
      NotificationAttention.from(attention);
    } catch (error) {
      errors.push(`${where}: ${error.message}`);
      return;
    }
    if (entry.calendars != null && !(Array.isArray(entry.calendars) && entry.calendars.every(c => typeof c === 'string' && c))) {
      errors.push(`${where}: calendars must be a list of calendar ids`);
      return;
    }
    rules.push({ user: entry.user.trim(), leadMinutes: lead, attention, calendars: entry.calendars ?? null });
  });
  return { rules, errors };
}

const matchesCalendar = (event, calendars) => !calendars
  || calendars.some(c => (c === 'primary' ? event.calendarPrimary === true : event.calendarId === c));

const clip = (s, max) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/**
 * Calendar events as attention notifications: a minute job that sends one push per
 * event starting within a rule's lead time, at the rule's attention level, to the
 * rule's user. All-day events have no start to warn about and are skipped. Each
 * event is sent once per start time (`cal:<eventId>:<start>`): a moved event is
 * reminded again at its new time. The dedupe key also reaches the notification
 * ledger, so a restart inside the lead window does not send it twice either.
 */
export class CalendarAttentionReminders {
  #notificationService;
  #eventsReader;
  #loadRules;
  #clock;
  #timezone;
  #logger;
  /** `<user>|<dedupeKey>` -> the event's start in ms; forgotten once the event has started. */
  #done = new Map();

  constructor({ notificationService, eventsReader, loadRules, clock = { now: () => new Date() }, timezone = null, logger = null } = {}) {
    if (!notificationService?.send) throw new Error('CalendarAttentionReminders requires notificationService');
    if (!eventsReader?.upcoming) throw new Error('CalendarAttentionReminders requires eventsReader');
    this.#notificationService = notificationService;
    this.#eventsReader = eventsReader;
    this.#loadRules = typeof loadRules === 'function' ? loadRules : () => [];
    this.#clock = clock;
    this.#timezone = typeof timezone === 'function' ? timezone : () => timezone;
    this.#logger = logger;
  }

  async run() {
    const nowMs = this.#clock.now().getTime();
    for (const [key, startMs] of this.#done) if (startMs <= nowMs) this.#done.delete(key);

    const { rules, errors } = parseCalendarReminderRules(this.#loadRules());
    errors.forEach(error => this.#logger?.warn?.('notification.calendar.rule-invalid', { error }));
    let sent = 0;
    const failures = [];
    const eventsByUser = new Map();
    for (const rule of rules) {
      if (!eventsByUser.has(rule.user)) {
        try {
          eventsByUser.set(rule.user, (await this.#eventsReader.upcoming(rule.user)) || []);
        } catch (error) {
          this.#logger?.warn?.('notification.calendar.read-failed', { user: rule.user, error: error.message });
          failures.push(error);
          eventsByUser.set(rule.user, []);
        }
      }
      for (const event of eventsByUser.get(rule.user)) {
        if (event.allDay || !matchesCalendar(event, rule.calendars)) continue;
        const startMs = Date.parse(event.start);
        if (!Number.isFinite(startMs) || startMs <= nowMs || startMs - nowMs > rule.leadMinutes * 60_000) continue;
        const dedupeKey = `cal:${event.id}:${event.start}`;
        const doneKey = `${rule.user}|${dedupeKey}`;
        if (this.#done.has(doneKey)) continue;
        this.#done.set(doneKey, startMs);
        try {
          await this.#notificationService.send(this.#intent(rule, event, dedupeKey));
          sent += 1;
          this.#logger?.info?.('notification.calendar.reminded', { user: rule.user, eventId: event.id, level: rule.attention.level });
        } catch (error) {
          // Not tried again: a send that threw may still have reached the phone.
          failures.push(error);
          this.#logger?.warn?.('notification.calendar.send-failed', { user: rule.user, eventId: event.id, error: error.message });
        }
      }
    }
    if (failures.length && !sent) throw new AggregateError(failures, `Calendar reminders failed: ${failures[0].message}`);
    return { sent, rules: rules.length };
  }

  #intent(rule, event, dedupeKey) {
    const title = clip(String(event.summary || 'Calendar event').trim() || 'Calendar event', 120);
    const time = formatClockTime(event.start, this.#timezone());
    const location = typeof event.location === 'string' && event.location.trim() ? clip(event.location.trim().replace(/\s+/g, ' '), 200) : null;
    const body = [time ? `Starts at ${time}` : 'Starting soon', location].filter(Boolean).join(' · ');
    const view = this.#view(title, body, event.start);
    return {
      title,
      body,
      category: 'household_alert',
      urgency: rule.attention.critical ? 'critical' : 'high',
      recipient: { username: rule.user },
      dedupeKey,
      presentation: { tag: clip(`cal:${event.id}`, 120), importance: 'high', channel: 'Calendar' },
      attention: rule.attention,
      ...(view ? { view } : {}),
      car: this.#car(title, time, location),
      metadata: { username: rule.user, deliveryRequired: 'push', source: 'calendar' },
    };
  }

  /** Read aloud in the car: a reminder is about where to be. Held when its text cannot be spoken. */
  #car(title, time, location) {
    const spoken = `${title} ${time ? `starts at ${time}` : 'starts soon'}${location ? `, at ${location}` : ''}.`;
    try {
      return NotificationCar.from({ mode: 'speak', spoken }).toWire();
    } catch {
      return { mode: 'hold', spoken: null };
    }
  }

  /** The full-screen view: title, time and place, and a countdown to the start. Null when the text breaks a push rule. */
  #view(title, body, start) {
    const view = {
      blocks: [{ type: 'title', text: title.slice(0, 80) }, { type: 'body', text: body }, { type: 'countdown', until: start, label: 'Starts' }],
    };
    try {
      NotificationView.from(view);
      return view;
    } catch {
      return null;
    }
  }
}
