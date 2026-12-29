/**
 * FakeAudioIntakeGateway - In-memory IAudioIntakeGateway double for
 * use-case and runtime tests.
 *
 * NOT a production adapter. Lives under `test/` to make that obvious.
 *
 * Features:
 *   - setSources(list)       — seed listSources() / readSource()
 *   - setError(err)          — make listSources() reject (null clears)
 *   - setSendError(err)      — make send() reject (null clears)
 *   - setStream(result)      — seed openStream() return value
 *   - listCalls              — number of listSources() calls
 *   - sends                  — [{ id, command }] recorded on send
 *   - streamCalls            — [{ id, signal }] recorded on openStream
 *   - listHook               — optional async hook run inside listSources()
 */

import { IAudioIntakeGateway } from '../ports/IAudioIntakeGateway.mjs';

export class FakeAudioIntakeGateway extends IAudioIntakeGateway {
  #sources = [];
  #error = null;
  #sendError = null;
  #stream = { stream: null, contentType: 'audio/mpeg' };
  #watchable;
  /** @type {Array<{ onSource: Function, onStatus?: Function, stopped: boolean }>} */
  #watchers = [];

  watchCalls = 0;
  watchStops = 0;

  listCalls = 0;
  /** @type {Array<{ id: string, command: string }>} */
  sends = [];
  /** @type {Array<{ id: string, signal: AbortSignal|undefined }>} */
  streamCalls = [];
  /** @type {(() => Promise<void>)|null} */
  listHook = null;

  /** @param {{ watchable?: boolean }} [options] */
  constructor({ watchable = false } = {}) {
    super();
    this.#watchable = watchable;
  }

  get supportsWatch() {
    return this.#watchable;
  }

  watch(onSource, { onStatus } = {}) {
    if (!this.#watchable) return super.watch(onSource, { onStatus });
    this.watchCalls += 1;
    const watcher = { onSource, onStatus, stopped: false };
    this.#watchers.push(watcher);
    return () => {
      if (watcher.stopped) return;
      watcher.stopped = true;
      this.watchStops += 1;
    };
  }

  /** Push one source ({ id, name, connected, observation }) to every live watcher. */
  emitSource(source) {
    for (const w of this.#watchers) if (!w.stopped) w.onSource(source);
  }

  /** Push a channel status to every live watcher. */
  emitStatus(status) {
    for (const w of this.#watchers) if (!w.stopped) w.onStatus?.(status);
  }

  /** Every watcher ever registered, stopped or not (for generation tests). */
  get watchers() {
    return this.#watchers;
  }

  /** @param {Array<{ id: string, name: string, connected: boolean, observation: object|null }>} list */
  setSources(list) {
    if (!Array.isArray(list)) throw new Error('FakeAudioIntakeGateway.setSources requires an array');
    this.#sources = list;
  }

  /** @param {Error|null} err */
  setError(err) { this.#error = err; }

  /** @param {Error|null} err */
  setSendError(err) { this.#sendError = err; }

  /** @param {{ stream: object, contentType: string }} result */
  setStream(result) { this.#stream = result; }

  async listSources() {
    this.listCalls += 1;
    if (this.listHook) await this.listHook();
    if (this.#error) throw this.#error;
    return this.#sources.map((s) => ({ ...s }));
  }

  async readSource(id) {
    const found = this.#sources.find((s) => s.id === id);
    return found ? { ...found } : null;
  }

  async send(id, command) {
    if (this.#sendError) throw this.#sendError;
    this.sends.push({ id, command });
  }

  async openStream(id, { signal } = {}) {
    this.streamCalls.push({ id, signal });
    return this.#stream;
  }
}

export default FakeAudioIntakeGateway;
