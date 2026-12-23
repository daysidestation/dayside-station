/**
 * The family's weekly agendas (content/household/agendas.yml), each with four
 * past meetings and the coming one. A meeting's turn-takers follow from
 * how many weeks the series has run, so a later run agrees with an earlier one.
 */
import path from 'node:path';
import { openAgendaRecords } from '../../../../__app_modules/household/agenda/server/public.mjs';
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

/** An app opens, a picture is shown, and anything else plays. */
const actionFor = (target) => (!target || target.startsWith('app:') ? 'Open' : target.startsWith('art:') ? 'Display' : 'Play');

const refOf = (id) => `user:${id}`;

function seriesOf(plan, timeZone) {
  return {
    id: plan.id, title: plan.title, status: 'active', displayStart: plan.time,
    recurrence: { timezone: timeZone, rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: dayName(plan.start) }] },
    sections: plan.sections.map((section) => ({ id: section.id, title: section.title, items: section.items.map((item) => item.id) })),
    items: plan.items.map(({ id, title, label, target, first_turn: firstTurn }) => ({
      id, title, action: actionFor(target), ...(label ? { label } : {}), ...(target ? { target } : {}),
      rule: firstTurn ? { ...TURN } : { kind: 'repeat' },
      availability: { span: { from: plan.start } },
    })),
    standing: plan.standing.map(refOf),
  };
}

function heldMeeting(plan, date, { timeZone, nameOf }) {
  const week = Math.round((Date.parse(date) - Date.parse(plan.start)) / (7 * 86_400_000));
  const items = plan.items.map(({ id, title, label, target, first_turn: firstTurn }) => ({
    itemId: id, title, ...(label ? { label } : {}),
    value: firstTurn ? TURN.value.replace('{person.id}', plan.standing[(week + firstTurn - 1) % plan.standing.length]) : target,
  }));
  const next = shiftDate(date, 1);
  const closedAt = localToIso(`${next} 03:00:00`, timeZone);
  return {
    origin: 'recurring', status: 'held',
    launchedAt: localToIso(`${date} ${plan.time}:00`, timeZone),
    closed: { at: closedAt, on: next },
    held: {
      heldAt: closedAt, heldOn: next, heldLate: false, items,
      participants: plan.standing.map((id) => ({ ref: refOf(id), display: { name: nameOf(id), avatar: null } })),
      played: Object.fromEntries(items.map((item) => [item.itemId, { value: item.value, cursor: item.value }])),
    },
  };
}

export async function seedAgendas({ dataDir, today, now, timeZone, users, householdId = 'default', dryRun = false }) {
  const agendasDir = () => path.join(dataDir, 'household', 'agendas');
  const agendas = openAgendaRecords({ agendasDir, householdId });
  const nameOf = (id) => users.find((user) => user.id === id)?.name ?? id;
  const all = plansFor(users).filter((plan) => plan.standing.length);
  const counts = { agendas: all.length, meetings: 0 };

  const window = openWindow('agendas', { dataDir, today, now, timeZone });

  for (const plan of all) {
    if (!dryRun) {
      if (window.first && !await agendas.hasSeries(plan.id)) {
        await agendas.addSeries(seriesOf(plan, timeZone));
      }
      if (!await agendas.hasSeries(plan.id)) continue; // a visitor removed it
    }
    const guestNote = plan.guest ? fillIn(plan.guest_note, { guest: nameOf(plan.guest) }) : null;
    const read = (date) => agendas.meeting(plan.id, date);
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
      await agendas.saveMeeting(plan.id, date, heldMeeting(plan, date, { timeZone, nameOf }), stored.version);
    }
    // Once each week a guest is invited to the coming meeting.
    if (dryRun || !settled || !guestNote) continue;
    if (date < window.today) date = shiftDate(date, 7); // last night's is over, though not yet settled
    const next = await read(date);
    if (!next.isDefault()) continue;
    await agendas.saveMeeting(plan.id, date, {
      note: guestNote, presence: { away: [], added: [refOf(plan.guest)] },
    }, next.version);
  }
  if (!dryRun) window.close();
  return counts;
}
