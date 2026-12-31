/**
 * A reader of one kind of fact a query's conditions, filters and orders ask for
 * (`played`, later `shown` or `birthday`).
 *
 *   Ask  { fact, subject, by: person | household }
 *   Fact { known, at?, count?, done?, failed? }
 *
 * `known: false` is "nobody can say", not "never". With `failed: true` it could not be read
 * now: the answer that rests on it is then pending.
 */
export class IFactReader {
  /**
   * All of an answer's asks of this kind, in one read.
   * @param {Object[]} _asks
   * @param {{now: Date, timeZone: string}} _moment
   * @param {{id?: string}} [_person]
   * @returns {Promise<Array<[Object, Object]>>} pairs of ask and fact; one left out is not known
   */
  async read(_asks, _moment, _person) { throw new Error('read must be implemented'); }
}

export default IFactReader;
