import moment from 'moment-timezone';
import { ILifelogExtractor, ExtractorCategory } from '../../application/ports/ILifelogExtractor.mjs';

const minutes = seconds => Math.max(1, Math.round(seconds / 60));

/** Sittings at the piano that a person said were theirs, on the day they began. */
export class PianoExtractor extends ILifelogExtractor {
  #timezone;
  constructor({ timezone = 'UTC' } = {}) {
    super();
    if (!moment.tz.zone(timezone)) throw new TypeError('Piano extractor timezone required');
    this.#timezone = timezone;
  }

  get source() { return 'piano'; }
  get category() { return ExtractorCategory.MUSIC; }
  get filename() { return 'piano'; }

  extractForDate(sessions, date) {
    const played = (Array.isArray(sessions) ? sessions : [])
      .map(session => ({ ...session, at: moment.tz(session.started, this.#timezone) }))
      .filter(({ at }) => at.isValid() && at.format('YYYY-MM-DD') === date)
      .map(({ id, at, started, lastPlayed, notes, instrument }) => ({
        id, time: at.format('h:mm A'), started, lastPlayed,
        seconds: Math.round((Date.parse(lastPlayed) - Date.parse(started)) / 1000), notes, instrument,
      }));
    return played.length ? played : null;
  }

  summarize(sessions) {
    if (!sessions?.length) return null;
    const total = minutes(sessions.reduce((sum, { seconds }) => sum + seconds, 0));
    return [`PIANO PLAYING (${total} min):`,
      ...sessions.map(({ time, seconds, notes }) => `  - ${time}: ${minutes(seconds)} min, ${notes} notes`)].join('\n');
  }
}
