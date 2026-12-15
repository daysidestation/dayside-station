/**
 * Test fixtures' spellings of a written list, from the id module: its plan id
 * (`occ-<date>`) and its file name in `plans/`. A written list's plan id does
 * not depend on its series, so the series defaults to the fixture series.
 */
import { OccurrenceId } from '../domain/ids.mjs';

const FIXTURE_SERIES = 'series-a';

/** `occ-2030-01-06` for 2030-01-06. */
export function writtenPlanId(date, seriesId = FIXTURE_SERIES) {
  return OccurrenceId.of(seriesId, date).legacyPlanId();
}

/** `occ-2030-01-06.yml`, the written list's file in `plans/`. */
export function writtenListFile(date, seriesId = FIXTURE_SERIES) {
  return `${writtenPlanId(date, seriesId)}.yml`;
}
