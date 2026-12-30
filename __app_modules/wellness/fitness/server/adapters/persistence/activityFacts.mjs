/**
 * What a stored session, or one participant of it, says about an outside
 * activity. Providers wrote these under their own names; the domain is told the
 * sport and the link and never sees which field carried them.
 */
const PROVIDER_FIELDS = ['strava', 'activity'];
const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** The provider's blocks on a stored record, the older provider-named one first. */
const blocksOf = (record) => PROVIDER_FIELDS.map((field) => record?.[field])
  .filter((block) => block && typeof block === 'object' && !Array.isArray(block));

/** The sport of the whole session as the provider named it ("Run"), or null. */
export function sportOf(record) {
  for (const block of blocksOf(record)) {
    const sport = text(block.sportType) ?? text(block.sport_type) ?? text(block.type);
    if (sport) return sport;
  }
  return null;
}

/**
 * The linked activity's ID, `true` when the block names no ID but is there, or
 * null when nothing is linked.
 */
export function activityLinkOf(record) {
  const blocks = blocksOf(record);
  if (!blocks.length) return null;
  for (const block of blocks) {
    const id = block.activityId ?? block.activity_id ?? block.id;
    if (id != null && id !== '') return id;
  }
  return true;
}

/** Reconciliation sees one link even in older provider-specific records. */
export const reconciliationFacts = {
  id(record) {
    for (const candidate of [record, ...Object.values(record.participants ?? {})]) {
      const id = activityLinkOf(candidate);
      if (id !== true && id != null) return String(id);
    }
    return null;
  },
  imported: record => ['strava', 'activity'].includes(record.session?.source),
  metadata: record => blocksOf(record)[0],
  update(record, fields) {
    const key = record.strava || !record.activity ? 'strava' : 'activity';
    record[key] = { ...record[key], ...fields };
  },
  checkedAt: record => blocksOf(record)[0]?.last_reconciled_at,
  checked(record, at) { this.update(record, { last_reconciled_at: at }); },
  notes: record => record.strava_notes ?? record.activity_notes,
  setNotes(record, text, at) {
    const key = record.strava_notes || (!record.activity_notes && !record.activity) ? 'strava_notes' : 'activity_notes';
    if (text === null) delete record[key];
    else record[key] = { text, pulled_at: at, source: key === 'strava_notes' ? 'strava_description' : 'activity_description' };
  },
};
