/**
 * IMixEventPublisher — tells the screen and the phone that a mix changed
 * (`MixChanged`), and records a refusal (`MixRefused`).
 *
 * @interface
 */
export class IMixEventPublisher {
  /** @param {{deviceId: string, view: object, change: object}} _event */
  changed(_event) { throw new Error('IMixEventPublisher.changed must be implemented'); }

  /** @param {{deviceId: string, channel: string|null, code: string, origin: string|null}} _event */
  refused(_event) { throw new Error('IMixEventPublisher.refused must be implemented'); }
}

export default IMixEventPublisher;
