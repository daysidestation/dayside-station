/**
 * ISupervisorPresenceSink: where the household's "a supervisor is home" fact
 * goes (State Gates, for the shared entitlement decisions).
 *
 * @module location/application/ports/ISupervisorPresenceSink
 */
export class ISupervisorPresenceSink {
  /**
   * @param {{home: boolean, observedAt: number}} _fact
   * @returns {Promise<void>} rejects when the fact was not recorded
   */
  async publish(_fact) { throw new Error('ISupervisorPresenceSink.publish must be implemented'); }
}
export default ISupervisorPresenceSink;
