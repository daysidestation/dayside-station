import { describe, it, expect, vi } from 'vitest';
import { CalendarAttentionReminders, parseCalendarReminderRules } from './CalendarAttentionReminders.mjs';

const T0 = Date.parse('2026-12-07T18:00:00-08:00');

function setup({ events = [], rules = [{ user: 'kim', lead_minutes: 5, attention: { level: 'full-screen', vibration: 'double', timeoutSec: 300 } }], now = T0 } = {}) {
  const clock = { at: now, now() { return new Date(this.at); } };
  const sent = [];
  const notificationService = { send: vi.fn(async (intent) => { sent.push(intent); return [{ delivered: true, channel: 'push' }]; }) };
  const eventsReader = { upcoming: vi.fn(async () => events) };
  const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn() };
  const reminders = new CalendarAttentionReminders({
    notificationService, eventsReader, loadRules: () => rules, clock, timezone: 'America/Los_Angeles', logger,
  });
  return { reminders, sent, clock, eventsReader, logger, notificationService };
}

const dentist = {
  id: 'evt1', summary: 'Dentist', start: '2026-12-07T18:04:00-08:00', allDay: false,
  calendarId: 'kim@example.com', calendarPrimary: true, location: 'Main Street office',
};

describe('CalendarAttentionReminders', () => {
  it('sends one reminder for an event that starts inside the lead window', async () => {
    const { reminders, sent } = setup({ events: [dentist] });
    expect(await reminders.run()).toMatchObject({ sent: 1 });
    expect(sent).toHaveLength(1);
    const i = sent[0];
    expect(i).toMatchObject({
      title: 'Dentist', body: 'Starts at 6:04 PM · Main Street office',
      category: 'household_alert', urgency: 'high',
      recipient: { username: 'kim' },
      dedupeKey: 'cal:evt1:2026-12-07T18:04:00-08:00',
      attention: { level: 'full-screen', vibration: 'double', timeoutSec: 300 },
      metadata: { username: 'kim', deliveryRequired: 'push', source: 'calendar' },
    });
    expect(i.presentation).toMatchObject({ tag: 'cal:evt1', importance: 'high', channel: 'Calendar' });
    expect(i.view.blocks).toEqual([
      { type: 'title', text: 'Dentist' },
      { type: 'body', text: 'Starts at 6:04 PM · Main Street office' },
      { type: 'countdown', until: '2026-12-07T18:04:00-08:00', label: 'Starts' },
    ]);
  });

  it('never sends the same event twice', async () => {
    const { reminders, sent, clock } = setup({ events: [dentist] });
    await reminders.run();
    clock.at += 60_000;
    await reminders.run();
    clock.at += 60_000;
    expect(await reminders.run()).toMatchObject({ sent: 0 });
    expect(sent).toHaveLength(1);
  });

  it('reports a calendar that cannot be read as a failed run', async () => {
    const { reminders, eventsReader } = setup({ events: [dentist] });
    eventsReader.upcoming.mockRejectedValue(new Error('calendar is down'));
    await expect(reminders.run()).rejects.toThrow('calendar is down');
  });

  it('sends a moved event again: the start is part of the key', async () => {
    const { reminders, sent, eventsReader, clock } = setup({ events: [dentist] });
    await reminders.run();
    eventsReader.upcoming.mockResolvedValue([{ ...dentist, start: '2026-12-07T18:30:00-08:00' }]);
    clock.at = Date.parse('2026-12-07T18:26:00-08:00');
    await reminders.run();
    expect(sent.map(s => s.dedupeKey)).toEqual(['cal:evt1:2026-12-07T18:04:00-08:00', 'cal:evt1:2026-12-07T18:30:00-08:00']);
  });

  it('waits until the event is inside the lead window, and skips one that started', async () => {
    const later = { ...dentist, id: 'later', start: '2026-12-07T18:06:00-08:00' };
    const started = { ...dentist, id: 'started', start: '2026-12-07T17:59:00-08:00' };
    const { reminders, sent, clock } = setup({ events: [later, started] });
    await reminders.run();
    expect(sent).toHaveLength(0);
    clock.at += 60_000;
    await reminders.run();
    expect(sent.map(s => s.dedupeKey)).toEqual(['cal:later:2026-12-07T18:06:00-08:00']);
  });

  it('skips all-day events', async () => {
    const { reminders, sent } = setup({ events: [{ ...dentist, allDay: true, start: '2026-12-07' }] });
    await reminders.run();
    expect(sent).toHaveLength(0);
  });

  it('honours the calendar filter by id, and "primary" by the primary flag', async () => {
    const other = { ...dentist, id: 'school', calendarId: 'school@group.example', calendarPrimary: false };
    const one = setup({ events: [dentist, other], rules: [{ user: 'kim', calendars: ['primary'] }] });
    await one.reminders.run();
    expect(one.sent.map(s => s.dedupeKey)).toEqual(['cal:evt1:2026-12-07T18:04:00-08:00']);
    const two = setup({ events: [dentist, other], rules: [{ user: 'kim', calendars: ['school@group.example'] }] });
    await two.reminders.run();
    expect(two.sent.map(s => s.dedupeKey)).toEqual(['cal:school:2026-12-07T18:04:00-08:00']);
  });

  it('with no calendar filter every calendar counts', async () => {
    const other = { ...dentist, id: 'school', calendarId: 'school@group.example', calendarPrimary: false };
    const { reminders, sent } = setup({ events: [dentist, other], rules: [{ user: 'kim' }] });
    await reminders.run();
    expect(sent).toHaveLength(2);
  });

  it('defaults: five minutes ahead, heads-up', async () => {
    const { reminders, sent } = setup({ events: [dentist], rules: [{ user: 'kim' }] });
    await reminders.run();
    expect(sent[0].attention).toEqual({ level: 'heads-up' });
  });

  it('a critical attention is a critical push, so push-free hours (quiet_hours) do not hold it', async () => {
    const { reminders, sent } = setup({ events: [dentist], rules: [{ user: 'kim', attention: { level: 'full-screen', critical: true } }] });
    await reminders.run();
    expect(sent[0].urgency).toBe('critical');
  });

  it('is read aloud in the car: what, when and where', async () => {
    const { reminders, sent } = setup({ events: [dentist] });
    await reminders.run();
    expect(sent[0].car).toEqual({ mode: 'speak', spoken: 'Dentist starts at 6:04 PM, at Main Street office.' });
  });

  it('is held for after the drive when its text cannot be spoken', async () => {
    const { reminders, sent } = setup({ events: [{ ...dentist, summary: 'Zoom #standup', location: 'https://zoom.example/j/1' }] });
    await reminders.run();
    expect(sent[0].car).toEqual({ mode: 'hold', spoken: null });
  });

  it('a title the view cannot hold still sends, without the view', async () => {
    const { reminders, sent } = setup({ events: [{ ...dentist, summary: 'pick-up-kids-school' }] });
    await reminders.run();
    expect(sent).toHaveLength(1);
    expect(sent[0].view).toBeUndefined();
    expect(sent[0].title).toBe('pick-up-kids-school');
  });

  it('no rules: reads nothing', async () => {
    const { reminders, eventsReader } = setup({ events: [dentist], rules: [] });
    expect(await reminders.run()).toMatchObject({ sent: 0 });
    expect(eventsReader.upcoming).not.toHaveBeenCalled();
  });

  it('a reader failure for one user is logged and the others still run', async () => {
    const { reminders, eventsReader, sent, logger } = setup({ events: [dentist], rules: [{ user: 'ann' }, { user: 'kim' }] });
    eventsReader.upcoming.mockImplementation(async (u) => { if (u === 'ann') throw new Error('unreadable'); return [dentist]; });
    await reminders.run();
    expect(sent.map(s => s.recipient.username)).toEqual(['kim']);
    expect(logger.warn).toHaveBeenCalledWith('notification.calendar.read-failed', { user: 'ann', error: 'unreadable' });
  });

  it('a send that throws is logged, fails the run and is not retried', async () => {
    const { reminders, notificationService, logger, clock } = setup({ events: [dentist] });
    notificationService.send.mockRejectedValueOnce(new Error('down'));
    await expect(reminders.run()).rejects.toThrow('down');
    clock.at += 60_000;
    await reminders.run();
    expect(notificationService.send).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith('notification.calendar.send-failed', { user: 'kim', eventId: 'evt1', error: 'down' });
  });
});

describe('parseCalendarReminderRules', () => {
  it('reads the household block', () => {
    const { rules, errors } = parseCalendarReminderRules([
      { user: 'kim', lead_minutes: 10, attention: { level: 'wake', vibration: 'tick' }, calendars: ['primary'] },
    ]);
    expect(errors).toEqual([]);
    expect(rules).toEqual([{ user: 'kim', leadMinutes: 10, attention: { level: 'wake', vibration: 'tick' }, calendars: ['primary'] }]);
  });
  it('drops a rule with no user, a bad lead or a bad attention, and says why', () => {
    const { rules, errors } = parseCalendarReminderRules([
      { lead_minutes: 5 },
      { user: 'kim', lead_minutes: 0 },
      { user: 'kim', lead_minutes: 500 },
      { user: 'kim', attention: { level: 'loud' } },
      { user: 'kim', calendars: 'primary' },
      { user: 'ann' },
    ]);
    expect(rules.map(r => r.user)).toEqual(['ann']);
    expect(errors).toHaveLength(5);
  });
  it('anything but a list is no rules', () => {
    expect(parseCalendarReminderRules(undefined)).toEqual({ rules: [], errors: [] });
    expect(parseCalendarReminderRules({ user: 'kim' }).rules).toEqual([]);
  });
});
