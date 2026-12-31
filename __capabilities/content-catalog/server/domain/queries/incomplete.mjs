/**
 * What an answer lacks because it could not be read: counts by kind, with no title and no source named.
 *
 *   { late?, failed? }   `late`: there was no time for it. `failed`: it could not be read
 *
 * Null when it lacks nothing. An answer without items that does lack something is not an empty one.
 *
 * @module content-catalog/domain/queries/incomplete
 */

/** Said by the source itself, or not for this station to read: nothing is lacking. */
const NOTHING_LACKS = new Set(['empty', 'unsupported']);

const counted = ({ late = 0, failed = 0 }) => (late || failed ? { ...(late && { late }), ...(failed && { failed }) } : null);

/** Of an answer of a query (see settle.mjs): `failed`, and `pending` for a fact nobody could read. */
export function incompleteOf({ failed = [], pending = false }) {
  const reasons = failed.map(({ reason }) => reason).filter((reason) => !NOTHING_LACKS.has(reason));
  const late = reasons.filter((reason) => reason === 'timeout').length;
  return counted({ late, failed: reasons.length - late }) ?? (pending ? { failed: 1 } : null);
}

/** The same with what was found lacking later. */
export const withMore = (incomplete, { late = 0, failed = 0 }) => counted({
  late: (incomplete?.late ?? 0) + late,
  failed: (incomplete?.failed ?? 0) + failed,
});
