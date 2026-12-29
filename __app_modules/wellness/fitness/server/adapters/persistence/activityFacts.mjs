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
