/**
 * IAudioIntakeGateway - Port interface for audio intake.
 *
 * The satellite that receives a phone's audio and media session: a phone
 * streams to a playback hub as if the hub were a speaker, and the hub reports
 * what the phone says is playing. Implementations are the production hub
 * adapter and the in-memory FakeAudioIntakeGateway used by use-case tests.
 *
 * Contract:
 *
 * listSources(): Promise<Array<{ id, name, connected:boolean, observation:Observation|null }>>
 *   Every phone the satellite knows. May throw InfrastructureError on network
 *   failure / 5xx; the observer catches and backs off.
 *
 * readSource(id): Promise<{ id, name, connected, observation } | null>
 *   One source; null when the id is unknown.
 *
 * send(id, command:string): Promise<void>
 *   One transport command (IntakeCommand.VALUES). Rejects with an
 *   infrastructure error when the phone refuses.
 *
 * openStream(id, { signal }): Promise<{ stream, contentType:string }>
 *   The phone's audio. `stream` is a Node Readable; aborting `signal` ends it.
 *
 * supportsWatch: boolean  (getter; false on the base class)
 *   True when the implementation offers watch(). The observer reads it before
 *   calling watch(); isAudioIntakeGateway() does not require it.
 *
 * watch(onSource, { onStatus }): () => void   OPTIONAL (see supportsWatch)
 *   Push channel. Calls onSource(source) whenever the satellite reports a
 *   change, with the source in the same shape as a listSources() element
 *   ({ id, name, connected, observation }, sampledAt stamped by the adapter), and onStatus('connected'|'disconnected') as the
 *   push channel comes and goes (once per transition). The implementation
 *   reconnects on its own. Returns a function that stops watching; after it
 *   is called no callback fires again. Never throws out of a callback path.
 *
 * Observation: { status, positionMs, track:{title,artist,album,durationMs}, sampledAt }
 *   sampledAt is epoch ms in the BACKEND's clock; the adapter stamps it.
 */

/**
 * Abstract base class. Throws on direct method use to surface missing
 * implementations early in tests and adapters.
 */
export class IAudioIntakeGateway {
  /** @returns {boolean} true when watch() is implemented */
  get supportsWatch() {
    return false;
  }

  /**
   * Optional push capability; check supportsWatch first.
   * @param {(source: { id: string, name: string, connected: boolean, observation: object|null }) => void} onSource
   * @param {{ onStatus?: (status: 'connected'|'disconnected') => void }} [options]
   * @returns {() => void} stop watching
   */
  watch(onSource, options) {
    throw new Error('IAudioIntakeGateway.watch must be implemented');
  }

  /** @returns {Promise<Array<{ id: string, name: string, connected: boolean, observation: object|null }>>} */
  async listSources() {
    throw new Error('IAudioIntakeGateway.listSources must be implemented');
  }

  /**
   * @param {string} id
   * @returns {Promise<{ id: string, name: string, connected: boolean, observation: object|null }|null>}
   */
  async readSource(id) {
    throw new Error('IAudioIntakeGateway.readSource must be implemented');
  }

  /**
   * @param {string} id
   * @param {string} command
   * @returns {Promise<void>}
   */
  async send(id, command) {
    throw new Error('IAudioIntakeGateway.send must be implemented');
  }

  /**
   * @param {string} id
   * @param {{ signal?: AbortSignal }} [options]
   * @returns {Promise<{ stream: import('node:stream').Readable, contentType: string }>}
   */
  async openStream(id, options) {
    throw new Error('IAudioIntakeGateway.openStream must be implemented');
  }
}

/**
 * Structural type-check for IAudioIntakeGateway implementers.
 * @param {object} obj
 * @returns {boolean}
 */
export function isAudioIntakeGateway(obj) {
  return Boolean(obj)
    && typeof obj.listSources === 'function'
    && typeof obj.readSource === 'function'
    && typeof obj.send === 'function'
    && typeof obj.openStream === 'function';
}

export default IAudioIntakeGateway;
