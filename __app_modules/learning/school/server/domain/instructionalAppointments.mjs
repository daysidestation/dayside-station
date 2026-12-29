const stableId = value => typeof value === 'string' && value.length > 0 && value === value.trim();

function uniqueById(rows) {
  const entries = new Map();
  for (const row of rows) {
    if (stableId(row?.id)) entries.set(row.id, entries.has(row.id) ? null : row);
  }
  return entries;
}

/** Only explicitly assigned School appointments, in household-local study dates and times. */
export function instructionalAppointments({ householdId, rows, learners, teachers, learnerId, days }) {
  if (!Array.isArray(rows)) return null;
  const participants = uniqueById(learners);
  const instructors = uniqueById(teachers);
  const result = [];
  for (const row of uniqueById(rows).values()) {
    if (!row || !stableId(row.participantId) || !stableId(row.instructorId)) continue;
    if (Object.hasOwn(row, 'householdId') && row.householdId !== householdId) continue;
    if (['learnerId', 'learnerIds', 'participantIds', 'teacherId', 'teacherIds', 'instructorIds']
      .some(key => Object.hasOwn(row, key))) continue;
    if (learnerId != null && row.participantId !== learnerId) continue;
    const participant = participants.get(row.participantId);
    const instructor = instructors.get(row.instructorId);
    if (!participant || !instructor || participant.id === instructor.id) continue;
    if ([participant, instructor].some(person => (
      (Object.hasOwn(person, 'householdId') && person.householdId !== householdId)
      || typeof person.name !== 'string' || !person.name.trim()
    ))) continue;
    const { day, time, title } = row;
    if (typeof day !== 'string' || !days.includes(day) || !/^\d{4}-\d{2}-\d{2}$/.test(day)
      || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) continue;
    if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) continue;
    if (typeof title !== 'string' || !title.trim()) continue;
    result.push({ day, time, title: title.trim(), participantName: participant.name, instructorName: instructor.name });
  }
  return result.sort((a, b) => a.day.localeCompare(b.day) || a.time.localeCompare(b.time));
}
