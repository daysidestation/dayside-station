import { describe, expect, it } from 'vitest';
import { SeriesProgramView } from './SeriesProgramView.mjs';
import { programToSeries } from '../domain/services/programToSeries.mjs';
import { Series } from '../domain/entities/Series.mjs';
import { goldenProgram, goldenSeries } from '../testing/__fixtures__/goldenProgram.mjs';

const ids = { householdId: 'home', seriesId: 'series-a' };
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

/** A program whose rows start nowhere (each `on: []`), its series, and a view over them with no history and no date files. */
function setup() {
  const base = goldenProgram();
  for (const row of Object.values(base.rows)) {
    delete row.span;
    delete row.off;
    delete row.off_from;
    row.on = [];
  }
  const plain = programToSeries({ series: goldenSeries(), program: base, from: null }).series;
  const view = new SeriesProgramView({
    store: {
      readSeries: async () => ({ document: goldenSeries() }),
      readProgram: async () => ({ document: base }),
      readHistory: async () => null,
    },
    series: { exists: async () => true, get: async () => Series.fromPlain(plain) },
    occurrences: { listOpen: async () => [], listClosed: async () => [] },
    planner: () => 'series',
    logger: quiet,
  });
  return { view, plain };
}

describe('SeriesProgramView.checkPending: an item on every date with nowhere to start', () => {
  it('is refused (projection_invalid, answered 409) before it is written', async () => {
    const { view, plain } = setup();
    // As it stands the series projects with nothing unshown.
    await expect(view.checkPending({ ...ids, series: Series.fromPlain(plain), occurrences: [] })).resolves.toBeUndefined();
    const next = structuredClone(plain);
    next.items.push({ id: 'always', title: 'Always', target: 'video:9', action: 'Play', rule: { kind: 'repeat' }, availability: {} });
    next.sections[0].items.push('always');
    await expect(view.checkPending({ ...ids, series: Series.fromPlain(next), occurrences: [] }))
      .rejects.toMatchObject({ code: 'projection_invalid', problems: ['availability_not_projected:always'] });
  });
});
