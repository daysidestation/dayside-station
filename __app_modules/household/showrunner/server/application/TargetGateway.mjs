import { failed } from './outcomes.mjs';

/** Use the same live screen and stage instances, including their pending
 * loads, status and refusal of an incompatible command during a call. */
export class TargetGateway {
  #gateways;
  #logger;
  constructor(gateways, logger) { this.#gateways = gateways; this.#logger = logger; }

  present({ target, actor }, cue, signal) {
    const gateway = this.#gateways[target.kind];
    if (cue.kind === 'control') {
      const { action, value } = cue;
      if (action === 'volume' && !(Number.isFinite(value) && value >= 0 && value <= 100)) {
        return failed('INVALID_VOLUME', 'Choose a volume from 0 to 100.');
      }
      if (!['up', 'down', 'left', 'right', 'select', 'back', 'play', 'pause', 'volume'].includes(action)) {
        return failed('UNSUPPORTED', 'This screen does not have that control.');
      }
      return gateway.control(target, action, value, signal);
    }
    if (cue.kind === 'stop') return gateway.rest(target, { signal });
    if ((target.kind === 'piano' && cue.kind !== 'play') || !['play', 'look', 'start'].includes(cue.kind) || typeof cue.content !== 'string' || !cue.content) {
      return failed('UNSUPPORTED', 'This screen cannot show that.');
    }
    return gateway.run(target, cue, { operatorId: actor, signal });
  }

  observe({ target }) {
    const gateway = this.#gateways[target.kind];
    return { ...gateway.observe(target), ...gateway.status(target) };
  }

  async release({ target }, signal) {
    const outcome = await this.#gateways[target.kind].leave(target, { signal });
    if (!outcome.ok && !signal.cancelled) this.#logger.warn?.('presentation.target.not-left', { code: outcome.code });
  }
}
