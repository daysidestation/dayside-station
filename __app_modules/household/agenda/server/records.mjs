import { YamlOccurrenceRepository } from './adapters/yaml/YamlOccurrenceRepository.mjs';
import { YamlSeriesRepository } from './adapters/yaml/YamlSeriesRepository.mjs';
import { Occurrence } from './domain/entities/Occurrence.mjs';
import { Series } from './domain/entities/Series.mjs';
import { OccurrenceId } from './domain/ids.mjs';

/**
 * The household's agenda records, for a tool that writes them without a
 * running server. Records are passed as plain data and checked by the agenda's
 * own entities, so a tool can't write what the app would refuse.
 */
export function openAgendaRecords({ agendasDir, householdId = 'default' }) {
  const series = new YamlSeriesRepository({ agendasDir });
  const meetings = new YamlOccurrenceRepository({ agendasDir });
  const meetingId = (seriesId, date) => OccurrenceId.of(seriesId, date, 0);
  return {
    hasSeries: (seriesId) => series.exists({ householdId, seriesId }),
    addSeries: (plain) => series.save({ householdId, series: Series.fromPlain(plain), expectedVersion: 0 }),
    meeting: (seriesId, date) => meetings.get({ householdId, occurrenceId: meetingId(seriesId, date) }),
    /** `version` is the one that was read; a meeting changed since is refused. */
    saveMeeting: (seriesId, date, plain, version) => meetings.save({
      householdId, expectedVersion: version,
      occurrence: Occurrence.fromPlain({ id: meetingId(seriesId, date).toString(), ...plain }, { version }),
    }),
  };
}
