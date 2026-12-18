/**
 * IPresenceReader: whether one person's presence source says they are home.
 * The tracker reference is opaque here; only the adapter interprets it.
 *
 * @module location/application/ports/IPresenceReader
 */
export class IPresenceReader {
  /**
   * @param {{tracker: string}} _query
   * @returns {Promise<{state: 'home'|'away'|'unknown', detail?: string|null}>}
   *   `unknown` when the source cannot be read, is missing, or reports no state.
   */
  async read(_query) { throw new Error('IPresenceReader.read must be implemented'); }
}
export default IPresenceReader;
