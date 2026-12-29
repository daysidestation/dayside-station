/**
 * What a child already held when their medallion log was started, read from the
 * saved practice records: units with a certificate, and whole-piece levels.
 * None of it has a date, so it can never win a week. It is written down so
 * that cutting a piece again cannot earn the same music a second time.
 *
 * Passages come from the coach summary saved with each state. The summary only
 * counts joins, so they are rebuilt from its passages and matched by bars: a
 * join holds Silver when its own check was achieved (or the summary's freshness
 * list, which names only certified units, has it) and Gold when its bars were
 * achieved at score tempo.
 */
import { buildJoinTree, coachTaskKey } from '#shared/music/learnCoach.mjs';

const parse = (key) => { try { return JSON.parse(key); } catch { return null; } };
const partsKey = (parts) => JSON.stringify([...(parts ?? [])].map(String).sort());

/** Bars and hands the child has played at score tempo for the grade, whatever criteria were in force. */
function scoreTempoRanges(state) {
  return new Set(Object.keys(state.achievements ?? {}).map(parse)
    // Eight parts: a longer key is a practice take (rhythm, memory, a drill), which proves no Gold.
    .filter((key) => Array.isArray(key) && key.length === 8 && key[0] === state.scoreId && key[1] === state.fingerprint && key[5] === 'cued' && key[6] === 100)
    .map(([, , start, end, parts]) => JSON.stringify([start, end, partsKey(parts)])));
}

/**
 * The piece's joins. A passage with a ladder of its own is in none of them, and the plan lists those after all the
 * others, so the joins are built over the first passages: always one more than there are joins.
 */
const joinsOf = (summary, passages) => buildJoinTree(passages.slice(0, summary.joins.total + 1)
  .map((passage) => ({ id: passage.id, inMeasure: passage.start, outMeasure: passage.end, playableParts: passage.parts ?? ['rh', 'lh'] })));

function joinsHeld(state, passages) {
  const { summary } = state;
  if (!(summary.joins?.total > 0)) return [];
  const certified = new Set((summary.fresh?.units ?? []).map((unit) => unit.id));
  const atTempo = scoreTempoRanges(state);
  return joinsOf(summary, passages)
    .map((join) => {
      const range = { start: join.inMeasure, end: join.outMeasure };
      const check = coachTaskKey({ assist: 'none', scoreId: state.scoreId, fingerprint: state.fingerprint, range, parts: join.playableParts });
      const gold = !join.final && atTempo.has(JSON.stringify([range.start, range.end, partsKey(join.playableParts)]));
      return { id: join.id, ...range, silver: gold || certified.has(join.id) || Boolean(state.achievements?.[check]), gold };
    });
}

/** Levels the summary proves. Gold is every passage and every join below the top one. */
function levelsHeld({ total, silver, gold, pieceSilver, joins }) {
  if (!(total > 0)) return [];
  const goldJoins = Math.max(0, (joins?.total ?? 0) - 1);
  return [
    ...(silver === total ? ['bronze'] : []),
    ...(pieceSilver === true ? ['silver'] : []),
    ...(gold === total && joins && joins.gold >= goldJoins ? ['gold'] : []),
  ];
}

/**
 * What the practice record from before the coach (`record.learn`) says was finished: Bronze and Gold for the bars its
 * passage ids name (`m0-3`), as the coach itself reads it when a passage still has that id.
 */
export function medallionsInOlderRecord(record) {
  return Object.entries(record?.learn?.passages ?? {}).flatMap(([id, passage]) => {
    const bars = /^m(\d+)-(\d+)$/.exec(id);
    if (!bars || !(passage?.complete === true || passage?.testedOut === true)) return [];
    return ['bronze', 'gold'].map((metal) => ({ unitId: id, metal, start: Number(bars[1]), end: Number(bars[2]) }));
  });
}

/**
 * @param {Array<{record: object}>} records  every practice record of one child
 * @returns {{medallions: Array<{scoreId, unitId, metal, start, end, fingerprint}>, levels: Array<{scoreId, level, passages, fingerprint}>}}
 */
export function medallionsBeforeLog(records) {
  const medallions = [];
  const levels = [];
  const states = records.flatMap(({ record }) => [record?.learnCoach, ...Object.values(record?.learnCoachArchive ?? {})]);
  for (const state of states) {
    if (!state?.scoreId || !Array.isArray(state.summary?.passages)) continue;
    const { scoreId, fingerprint = null, summary } = state;
    const passages = summary.passages.filter((passage) => passage?.id && Number.isInteger(passage.start) && Number.isInteger(passage.end));
    const add = (unit, metal) => medallions.push({ scoreId, unitId: unit.id, metal, start: unit.start, end: unit.end, fingerprint });
    for (const passage of passages) {
      if (passage.silver) add(passage, 'bronze');
      if (passage.gold) add(passage, 'gold');
    }
    for (const join of joinsHeld(state, passages)) {
      if (join.silver) add(join, 'silver');
      if (join.gold) add(join, 'gold');
    }
    for (const level of levelsHeld(summary)) levels.push({ scoreId, level, passages: summary.total, fingerprint });
  }
  return { medallions, levels };
}
