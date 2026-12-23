/**
 * The family's weekly agendas (content/household/agendas.yml), each with four
 * past meetings and the coming one. A meeting's turn-takers follow from
 * how many weeks the series has run, so a later run agrees with an earlier one.
 */
import path from 'node:path';
import { YamlOccurrenceRepository } from '../../../../__app_modules/household/agenda/server/adapters/yaml/YamlOccurrenceRepository.mjs';
import { YamlSeriesRepository } from '../../../../__app_modules/household/agenda/server/adapters/yaml/YamlSeriesRepository.mjs';
import { Occurrence } from '../../../../__app_modules/household/agenda/server/domain/entities/Occurrence.mjs';
import { Series } from '../../../../__app_modules/household/agenda/server/domain/entities/Series.mjs';
import { OccurrenceId } from '../../../../__app_modules/household/agenda/server/domain/ids.mjs';
import { readContent } from '../content.mjs';
import { shiftDate } from '../random.mjs';
import { localStamp, localToIso } from '../localTime.mjs';
import { dayName, fillIn } from './files.mjs';
import { openWindow } from './progress.mjs';
import { inGroup } from './people.mjs';

const CLOSES_AT = 180; // a meeting is settled at three the next morning
const TURN = { kind: 'rotate', over: 'people', value: 'app:family-selector/{person.id}' };

/** The written agendas, with today's household in them. */
const plansFor = (users) => readContent('household/agendas').map((plan) => ({
  ...plan,
  items: plan.sections.flatMap((section) => section.items),
  standing: plan.members.flatMap((group) => inGroup(group, users)),
  guest: plan.guests ? inGroup(plan.guests, users)[0] : undefined,
}));

const refOf = (id) => `user:${id}`;

function seriesOf(plan, timeZone) {
  return Series.fromPlain({
    id: plan.id, title: plan.title, status: 'active', displayStart: plan.time,
    recurrence: { timezone: timeZone, rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: dayName(plan.start) }] },
    sections: plan.sections.map((section) => ({ id: section.id, title: section.title, items: section.items.map((item) => item.id) })),
    items: plan.items.map(({ id, title, label, target, first_turn: firstTurn }) => ({
      id, title, action: 'Open', ...(label ? { label } : {}), ...(target ? { target } : {}),
      rule: firstTurn ? { ...TURN } : { kind: 'repeat' },
      availability: { span: { from: plan.start } },
    })),
    standing: plan.standing.map(refOf),
  });
}

function heldMeeting(plan, date, version, { timeZone, nameOf }) {
  const week = Math.round((Date.parse(date) - Date.parse(plan.start)) / (7 * 86_400_000));
  const items = plan.items.map(({ id, title, label, target, first_turn: firstTurn }) => ({
    itemId: id, title, ...(label ? { label } : {}),
    value: firstTurn ? TURN.value.replace('{person.id}', plan.standing[(week + firstTurn - 1) % plan.standing.length]) : target,
  }));
  const next = shiftDate(date, 1);
  const closedAt = localToIso(`${next} 03:00:00`, timeZone);
  return Occurrence.fromPlain({
    id: OccurrenceId.of(plan.id, date, 0).toString(), origin: 'recurring', status: 'held',
    launchedAt: localToIso(`${date} ${plan.time}:00`, timeZone),
    closed: { at: closedAt, on: next },
    held: {
      heldAt: closedAt, heldOn: next, heldLate: false, items,
      participants: plan.standing.map((id) => ({ ref: refOf(id), display: { name: nameOf(id), avatar: null } })),
      played: Object.fromEntries(items.map((item) => [item.itemId, { value: item.value, cursor: item.value }])),
    },
  }, { version });
}

export async function seedAgendas({ dataDir, today, now, timeZone, users, householdId = 'default', dryRun = false }) {
  const agendasDir = () => path.join(dataDir, 'household', 'agendas');
  const seriesStore = new YamlSeriesRepository({ agendasDir });
  const meetings = new YamlOccurrenceRepository({ agendasDir });
  const nameOf = (id) => users.find((user) => user.id === id)?.name ?? id;
  const all = plansFor(users).filter((plan) => plan.standing.length);
  const counts = { agendas: all.length, meetings: 0 };

  const window = openWindow('agendas', { dataDir, today, now, timeZone });

  for (const plan of all) {
    if (!dryRun) {
      if (window.first && !await seriesStore.exists({ householdId, seriesId: plan.id })) {
        await seriesStore.save({ householdId, series: seriesOf(plan, timeZone), expectedVersion: 0 });
      }
      if (!await seriesStore.exists({ householdId, seriesId: plan.id })) continue; // a visitor removed it
    }
    const guestNote = plan.guest ? fillIn(plan.guest_note, { guest: nameOf(plan.guest) }) : null;
    const read = (date) => meetings.get({ householdId, occurrenceId: OccurrenceId.of(plan.id, date, 0) });
    let settled = window.first;
    let date = plan.start;
    while (shiftDate(date, 1) < window.startDay) date = shiftDate(date, 7);
    for (; localStamp(shiftDate(date, 1), CLOSES_AT) <= window.until; date = shiftDate(date, 7)) {
      if (!window.includes(shiftDate(date, 1), CLOSES_AT)) continue;
      settled = true;
      counts.meetings += 1;
      if (dryRun) continue;
      const stored = await read(date);
      // Only a meeting nobody touched is filled in; one a visitor planned, ran or skipped is theirs.
      const ours = stored.version === 1 && stored.status === 'planned' && guestNote && stored.note === guestNote;
      if (!stored.isDefault() && stored.status !== 'lapsed' && !ours) continue;
      await meetings.save({ householdId, occurrence: heldMeeting(plan, date, stored.version, { timeZone, nameOf }), expectedVersion: stored.version });
    }
    // Once each week a guest is invited to the coming meeting.
    if (dryRun || !settled || !guestNote) continue;
    if (date < window.today) date = shiftDate(date, 7); // last night's is over, though not yet settled
    const next = await read(date);
    if (!next.isDefault()) continue;
    await meetings.save({ householdId, expectedVersion: next.version, occurrence: Occurrence.fromPlain({
      id: OccurrenceId.of(plan.id, date, 0).toString(), note: guestNote, presence: { away: [], added: [refOf(plan.guest)] },
    }, { version: next.version }) });
  }
  if (!dryRun) window.close();
  return counts;
}
