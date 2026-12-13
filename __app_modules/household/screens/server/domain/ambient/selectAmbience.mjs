import { activeSeason, localDay, NAMED_SEASONS } from '#shared/calendar/seasonCalendar.mjs';

const TIERS = ['art', 'active', 'showtime'];
const CHRISTMAS = { ...NAMED_SEASONS.christmas };
const JULY = { from: '06-28', to: '07-04' };

/** Resolve a date to one occasion and references from that row only. */
export function selectAmbience(selector, at, tier = 'art') {
  if (!TIERS.includes(tier)) throw new TypeError(`Unknown ambience tier: ${tier}`);
  const today = localDay(at, selector.timeZone);
  let occasion = 'general';

  // Priority: July 4, sacred Sunday, Christmas category, general.
  if (activeSeason([JULY], today)) occasion = 'july-4th';
  else {
    const christmas = activeSeason([CHRISTMAS], today);
    if (christmas) {
      occasion = today.weekday === 'sun' ? 'christmas-sacred'
        : ['wed', 'sat'].includes(today.weekday) ? 'christmas-secular'
          : 'christmas-mixed';
    } else if (today.weekday === 'sun') occasion = 'sunday';
  }

  const row = selector.programs?.[occasion] ?? {};
  const requested = tier;
  const order = tier === 'showtime' ? ['showtime', 'active', 'art']
    : tier === 'active' ? ['active', 'art'] : ['art'];
  const choices = order.flatMap((candidate) => {
    const ref = row[candidate];
    return typeof ref === 'string' && ref.length ? [{ tier: candidate, ref }] : [];
  });
  return { occasion, requested, choices };
}
