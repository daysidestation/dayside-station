/**
 * Shared by the data steps that change a program person's entry id: every place
 * a program or an open written list names a person by entry id, rewritten
 * through one key map (old id -> new id). Pure apart from the item-type port,
 * which re-keys the settings an item type owns.
 *
 * Places: `people[].id` (the caller replaces entries), each row's
 * `setup.participants.ids` and `setup.settings` keys; in a written list,
 * `participants[].id`, each `activity_settings[*].participants.ids` and its
 * `settings` keys.
 */

const has = (keyMap) => Object.keys(keyMap).length > 0;

function requirePort(ctx, method) {
  if (typeof ctx.itemTypes?.[method] !== 'function') {
    throw Object.assign(new Error('Item-type port unavailable'), { code: 'port_unavailable', field: method });
  }
  return ctx.itemTypes;
}

/** A setup (`{participants, consumer, settings}`) with its people ids re-keyed. */
export function rekeySetup(ctx, setup, keyMap) {
  if (!setup || !has(keyMap)) return setup;
  const next = structuredClone(setup);
  if (Array.isArray(next.participants?.ids)) {
    next.participants.ids = next.participants.ids.map((id) => keyMap[id] ?? id);
  }
  if (next.settings && typeof next.settings === 'object') {
    const itemTypes = requirePort(ctx, 'rekeyLegacyParameters');
    next.settings = itemTypes.rekeyLegacyParameters({ itemType: next.consumer, parameters: next.settings, keyMap });
  }
  return next;
}

/** `program` with every row setup re-keyed; the caller has already renamed `people`. */
export function rekeyProgramRows(ctx, program, keyMap) {
  if (!has(keyMap)) return program;
  const rows = {};
  for (const [rowId, row] of Object.entries(program.rows || {})) {
    rows[rowId] = row.setup ? { ...row, setup: rekeySetup(ctx, row.setup, keyMap) } : row;
  }
  return { ...program, rows };
}

/**
 * An open written list with its participants renamed. `replace(participant)`
 * returns the participant's new record (or the same one); the key map is what
 * the participant ids became.
 */
export function rekeyList(ctx, list, keyMap, replace = (participant) => ({ ...participant, id: keyMap[participant.id] ?? participant.id })) {
  if (!has(keyMap)) return list;
  const activity = {};
  for (const [uid, setup] of Object.entries(list.activity_settings || {})) {
    activity[uid] = rekeySetup(ctx, setup, keyMap);
  }
  return {
    ...list,
    participants: list.participants.map((participant) => (Object.hasOwn(keyMap, participant.id) ? replace(participant) : participant)),
    activity_settings: activity,
  };
}

/** Whether two documents differ (written YAML has no undefined values). */
export const changed = (before, after) => JSON.stringify(before) !== JSON.stringify(after);
