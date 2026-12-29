/**
 * IMixStateRepository — where Device Mix records and the household's content
 * trims are kept. Durable across restarts and redeploys.
 *
 * Records are keyed by device id; an id that is not a safe file name throws
 * and writes nothing. `mergeContentTrims` adds selectors that are not yet
 * present and never overwrites one (an imported trim never replaces an
 * edited one) — except, with `replaces`, one that still holds a value an
 * older import wrote (unchanged since), which it overwrites or removes.
 *
 * @interface
 */
export class IMixStateRepository {
  /**
   * @returns {Promise<object|{unreadable: true}|null>} the stored record; null
   *   when there is none; `{ unreadable: true }` when one is there and cannot be used
   */
  async load(_deviceId) { throw new Error('IMixStateRepository.load must be implemented'); }

  /**
   * Store a record. An unreadable record it replaces is kept aside first.
   * @returns {Promise<void>}
   */
  async save(_record) { throw new Error('IMixStateRepository.save must be implemented'); }

  /** @returns {Promise<Record<string, number>>} content trims (dB) by selector */
  async loadContentTrims() { throw new Error('IMixStateRepository.loadContentTrims must be implemented'); }

  /**
   * @param {Record<string, number>} _entries
   * @param {{replaces?: Record<string, number[]>|null}} [_opts]
   * @returns {Promise<{added: number, replaced?: number, removed?: number}>}
   */
  async mergeContentTrims(_entries, _opts) { throw new Error('IMixStateRepository.mergeContentTrims must be implemented'); }

  /**
   * Set one content trim (clamped), overwriting it.
   * @returns {Promise<{ok: true, previous: number|null, db: number} | {ok: false, code: string}>}
   */
  async setContentTrim(_selector, _db) { throw new Error('IMixStateRepository.setContentTrim must be implemented'); }
}

export default IMixStateRepository;
