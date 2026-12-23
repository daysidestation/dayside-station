/**
 * SendHubCommand use case.
 *
 * Translates a user-level command intent into one or more gateway calls.
 *
 * Pipeline:
 *   1. Load HubConfig from the repository.
 *   2. Expand `target` (color | comma-list | group keyword) into HubDevice[].
 *      - 'all' / 'all-private' / 'all-public' resolve from device classes.
 *      - 'red,blue' → both devices.
 *      - 'red' → single device.
 *      - Unknown color anywhere → EntityNotFoundError.
 *   3. Construct a PlayCommand VO (validates action/queue/volume invariants).
 *   4. For each target device:
 *      a. Build a per-device PlayCommand with `volume` clamped to that device's
 *         explicit-play ceiling (VolumeBounds `explicit_max`, else `max`), so a
 *         hub-wide volume request never exceeds an individual headset's
 *         safety ceiling.
 *      b. Call `gateway.sendCommand(clamped, [device])`.
 *      c. On a transport `InfrastructureError` (HUB_TIMEOUT / HUB_NETWORK_ERROR)
 *         record `skipped[{reason:'unreachable', cause:'timeout'|'network'}]`;
 *         on any other InfrastructureError (the hub answered, but with an
 *         error) record `skipped[{reason:'failed', message}]`. Do NOT abort
 *         the loop: other targets still get a chance to respond.
 *      d. Merge applied + skipped across all per-device results. A hub skip
 *         keeps its `reason` and `message` (playback hub README, "Play answers").
 *
 * Returns one merged CommandResult ({applied, skipped}); the API layer renders
 * 200/502 from it. `supports` says which per-cast fields (`shuffle`, `start`)
 * and which queue sources the hub has said it understands. `prewarm` (warm a
 * picked speaker's link and first track, no sound) goes to `gateway.prewarm`
 * and only to a hub that lists it. The hub deploys
 * separately, so a feature is unavailable until its advertisement arrives.
 */

import { isRepeatMode } from '../../../../../../../shared/contracts/media/commands.mjs';
import { PlayCommand } from "../../../domain/playback-hub/value-objects/PlayCommand.mjs";
import { QueueRef } from "../../../domain/playback-hub/value-objects/QueueRef.mjs";
import { ValidationError } from '#domains/core/errors/index.mjs';
import { CommandResult } from "../../../domain/playback-hub/value-objects/CommandResult.mjs";

const GROUP_TARGETS = new Set(['all', 'all-private', 'all-public']);
/** The name a person knows a speaker by: its configured label or name, else its color. */
function speakerLabel(device) {
  const extras = device?.extras && typeof device.extras === 'object' ? device.extras : {};
  for (const key of ['label', 'name']) {
    if (typeof extras[key] === 'string' && extras[key].trim()) return extras[key].trim();
  }
  return device?.color?.value ?? 'The speaker';
}

const TRANSPORT_CAUSE = Object.freeze({ HUB_TIMEOUT: 'timeout', HUB_NETWORK_ERROR: 'network' });

export class SendHubCommand {
  /** @type {import('../ports/IPlaybackHubGateway.mjs').IPlaybackHubGateway} */ #gateway;
  /** @type {import('../ports/IHubConfigRepository.mjs').IHubConfigRepository} */ #repo;
  /** @type {object} */ #logger;

  /**
   * @param {{
   *   headsetHubGateway: import('../ports/IPlaybackHubGateway.mjs').IPlaybackHubGateway,
   *   hubConfigRepository: import('../ports/IHubConfigRepository.mjs').IHubConfigRepository,
   *   logger?: object
   * }} deps
   */
  constructor({ headsetHubGateway, hubConfigRepository, logger } = {}) {
    if (!headsetHubGateway) throw new Error('SendHubCommand: headsetHubGateway required');
    if (!hubConfigRepository) throw new Error('SendHubCommand: hubConfigRepository required');
    this.#gateway = headsetHubGateway;
    this.#repo = hubConfigRepository;
    this.#logger = logger || console;
  }

  /**
   * Which cast options the hub understands, from the features the gateway
   * last saw.
   * @returns {{shuffle: boolean, start: boolean, repeat: boolean, prewarm: boolean, watchlist: boolean}}
   */
  get supports() {
    let features = [];
    try {
      features = Array.isArray(this.#gateway.features) ? this.#gateway.features : [];
    } catch {
      features = [];
    }
    return { shuffle: features.includes('shuffle'), start: features.includes('start'), repeat: features.includes('repeat'), prewarm: features.includes('prewarm'), watchlist: features.includes('watchlist') };
  }

  /**
   * @param {{
   *   action: string,
   *   target: string,
   *   contentId?: string,
   *   volume?: number|null,
   *   durationMin?: number|null,
   *   resumePrevious?: boolean,
   *   shuffle?: boolean|null,
   *   start?: string|null,
   *   repeat?: string|null,
   *   startSeconds?: number|null,
   *   mode?: string,
   *   dispatchId?: string|null
   * }} input
   * @returns {Promise<CommandResult>}
   */
  async execute({
    action, target, contentId = null, volume = null, durationMin = null, resumePrevious = false,
    shuffle = null, start = null, repeat = null, startSeconds = null, mode = null, dispatchId = null,
    link = true
  } = {}) {
    const config = await this.#repo.getConfig();
    const targets = this.#expandTargets(target, config);

    // Build the canonical PlayCommand once — domain invariants enforced here
    // (action/queue/volume/shuffle/start validation).
    if (action === 'repeat') return this.#executeRepeat(targets, mode);
    if (action === 'prewarm') return this.#executePrewarm(targets, contentId, link !== false);

    // Per-cast options that are not valid are left out, not sent.
    const castRepeat = isRepeatMode(repeat) ? repeat : null;
    const castStartSeconds = typeof startSeconds === 'number' && Number.isFinite(startSeconds) && startSeconds >= 0 ? startSeconds : null;
    const queue = contentId != null && contentId !== '' ? QueueRef.parse(contentId) : null;
    const baseCommand = new PlayCommand({ action, queue, volume, durationMin, shuffle, start, repeat: castRepeat, startSeconds: castStartSeconds, dispatchId });

    const applied = [];
    const skipped = [];
    const t0 = Date.now();

    for (const device of targets) {
      const perDeviceCommand = this.#clampForDevice(baseCommand, device);
      const color = device.color.value;
      try {
        const result = await this.#gateway.sendCommand(perDeviceCommand, [device]);
        for (const c of result.applied) applied.push(c);
        for (const entry of result.skipped) {
          const out = { color: entry.color, reason: entry.reason };
          if (entry.message) out.message = entry.message;
          if (entry.cause) out.cause = entry.cause;
          skipped.push(out);
        }
      } catch (err) {
        if (err?.name !== 'InfrastructureError') throw err;
        const cause = TRANSPORT_CAUSE[err.code];
        if (cause) {
          this.#logger.warn?.('playback-hub.command.gateway_unreachable', {
            color, action, cause, code: err.code, error: err.message
          });
          skipped.push({ color, reason: 'unreachable', cause });
        } else {
          // The hub answered, with an error (an older hub answers 500 on a
          // skip). The person reads a sentence; the detail stays in the log.
          this.#logger.warn?.('playback-hub.command.hub_error', {
            color, action, code: err.code, status: err.context?.status ?? err.status, error: err.message
          });
          skipped.push({
            color,
            reason: 'failed',
            message: `${speakerLabel(device)}: the hub couldn't run that command (it may need an update).`
          });
        }
      }
    }

    this.#logger.info?.('playback-hub.command.result', {
      action,
      target,
      targets: targets.map(d => d.color.value),
      applied,
      skipped: skipped.map(s => (s.cause ? `${s.color}:${s.reason}:${s.cause}` : `${s.color}:${s.reason}`)),
      shuffle: baseCommand.shuffle,
      start: baseCommand.start,
      repeat: baseCommand.repeat,
      startSeconds: baseCommand.startSeconds,
      ms: Date.now() - t0
    });

    return new CommandResult({ applied, skipped });
  }

  /** Set each target's repeat mode; refusals and transport failures merge like any command. */
  async #executeRepeat(targets, mode) {
    if (!isRepeatMode(mode)) {
      throw new ValidationError('repeat mode must be off, one or all', {
        code: 'INVALID_REPEAT_MODE', field: 'mode', value: mode
      });
    }
    const applied = [];
    const skipped = [];
    for (const device of targets) {
      const color = device.color.value;
      try {
        const result = await this.#gateway.setRepeat(color, mode, device.position.value);
        for (const c of result.applied) applied.push(c);
        for (const entry of result.skipped) {
          const out = { color: entry.color, reason: entry.reason };
          if (entry.message) out.message = entry.message;
          skipped.push(out);
        }
      } catch (err) {
        if (err?.name !== 'InfrastructureError') throw err;
        const cause = TRANSPORT_CAUSE[err.code];
        this.#logger.warn?.('playback-hub.command.repeat_failed', { color, mode, code: err.code, error: err.message });
        skipped.push(cause
          ? { color, reason: 'unreachable', cause }
          : { color, reason: 'failed', message: `${speakerLabel(device)}: the hub couldn't set repeat (it may need an update).` });
      }
    }
    this.#logger.info?.('playback-hub.command.result', {
      action: 'repeat', targets: targets.map(d => d.color.value), mode, applied,
      skipped: skipped.map(s => (s.cause ? `${s.color}:${s.reason}:${s.cause}` : `${s.color}:${s.reason}`))
    });
    return new CommandResult({ applied, skipped });
  }

  /**
   * Warm each target (someone picked it): the hub pages a speaker whose link
   * is down and caches the start track of `contentId`. A hub that does not
   * list `prewarm` is not asked (`not_allowed`, as a refusal reads). A content
   * id that is not a queue ref is left out; the link is still warmed.
   * `link: false` (only `false`) is cache only: the hub never pages.
   * Refusals and transport failures merge like any command.
   */
  async #executePrewarm(targets, contentId, link) {
    let hubContentId = null;
    if (contentId != null && contentId !== '') {
      try {
        const ref = QueueRef.parse(contentId);
        hubContentId = ref.source === 'plex' ? ref.id : `${ref.source}:${ref.id}`;
      } catch {
        hubContentId = null;
      }
    }
    const supported = this.supports.prewarm;
    const applied = [];
    const skipped = [];
    for (const device of targets) {
      const color = device.color.value;
      if (!supported) {
        skipped.push({ color, reason: 'not_allowed' });
        continue;
      }
      try {
        const result = await this.#gateway.prewarm(color, device.position.value, hubContentId, { link });
        for (const c of result.applied) applied.push(c);
        for (const entry of result.skipped) {
          const out = { color: entry.color, reason: entry.reason };
          if (entry.message) out.message = entry.message;
          skipped.push(out);
        }
      } catch (err) {
        if (err?.name !== 'InfrastructureError') throw err;
        const cause = TRANSPORT_CAUSE[err.code];
        this.#logger.warn?.('playback-hub.command.prewarm_failed', { color, code: err.code, error: err.message });
        skipped.push(cause
          ? { color, reason: 'unreachable', cause }
          : { color, reason: 'failed', message: `${speakerLabel(device)}: the hub couldn't warm the speaker (it may need an update).` });
      }
    }
    this.#logger.info?.('playback-hub.command.result', {
      action: 'prewarm', targets: targets.map(d => d.color.value), contentId: hubContentId, link, supported, applied,
      skipped: skipped.map(s => (s.cause ? `${s.color}:${s.reason}:${s.cause}` : `${s.color}:${s.reason}`))
    });
    return new CommandResult({ applied, skipped });
  }

  /**
   * Resolve the `target` string into a HubDevice[].
   * Unknown colors anywhere in a single/list target → EntityNotFoundError (via
   * HubConfig.findDevice).
   */
  #expandTargets(target, config) {
    if (typeof target !== 'string' || target.length === 0) {
      // Reuse the PlayCommand validation path indirectly — but we want a clean
      // EntityNotFoundError-ish message. Throw a generic Error which will surface
      // as a 400/500 via the API layer's mapping; SendHubCommand's contract is
      // to validate non-empty target.
      const err = new Error('SendHubCommand.target must be a non-empty string');
      err.code = 'INVALID_TARGET';
      throw err;
    }
    if (GROUP_TARGETS.has(target)) {
      const all = config.devices;
      if (target === 'all') return [...all];
      if (target === 'all-private') return all.filter(d => d.class.isPrivate);
      if (target === 'all-public') return all.filter(d => d.class.isPublic);
    }
    const colors = target.split(',').map(s => s.trim()).filter(Boolean);
    if (colors.length === 0) {
      const err = new Error('SendHubCommand.target resolved to an empty color list');
      err.code = 'INVALID_TARGET';
      throw err;
    }
    return colors.map(color => config.findDevice(color));
  }

  /**
   * Return a PlayCommand with `volume` clamped to the device's explicit-play ceiling (VolumeBounds.ceiling({ explicit: true })).
   * For commands with no volume set, returns the original instance.
   */
  #clampForDevice(baseCommand, device) {
    if (baseCommand.volume === null) return baseCommand;
    // A command that names a volume is explicit intent (a phone dial, a level
    // set in the Media app), so it may reach the device's explicit_max. The
    // hub applies the same ceiling to the session it starts.
    const clamped = device.volumeBounds.clamp(baseCommand.volume, { explicit: true });
    if (clamped === baseCommand.volume) return baseCommand;
    return new PlayCommand({
      action: baseCommand.action,
      queue: baseCommand.queue,
      volume: clamped,
      durationMin: baseCommand.durationMin,
      shuffle: baseCommand.shuffle,
      start: baseCommand.start,
      repeat: baseCommand.repeat,
      startSeconds: baseCommand.startSeconds,
      dispatchId: baseCommand.dispatchId
    });
  }
}

export default SendHubCommand;
