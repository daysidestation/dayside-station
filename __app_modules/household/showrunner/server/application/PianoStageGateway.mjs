import { sameContent } from '../domain/itemEnd.mjs';
import { cancelled, commandFailure, failed, on, sent } from './outcomes.mjs';
import { BLACK } from '../domain/parseShow.mjs';
import { mayDispatch, waitFor } from './waits.mjs';

const HOLD_MINUTES = 180;
const HOLD_LIMIT_MS = 5000;
const RECEIVER_MS = 10_000;
const SONG_MS = 20_000;

/** The resting card: the show's background picture, or the tablet's own card with the title. */
const restParams = ({ title, image }) => ({ action: 'rest', ...(title ? { title } : {}), ...(image ? { image } : {}) });
const withMusic = (params, music, silent) => (music && !silent ? { ...params, music } : params);

/** The piano tablet as a show uses it: cards, scores and songs through its `stage` command. */
export class PianoStageGateway {
  #sessions; #sendStage; #screen; #receivers; #clock; #scheduler; #newId; #logger;

  constructor({ sessions, sendStage, screen, receivers, clock, scheduler, newId, logger }) {
    this.#sessions = sessions; this.#sendStage = sendStage; this.#screen = screen; this.#receivers = receivers;
    this.#clock = clock; this.#scheduler = scheduler; this.#newId = newId; this.#logger = logger;
  }

  /**
   * The resting card, or the scene's own look when it has one. The background's music is for `ambient` only:
   * between performers and songs the piano itself is heard.
   */
  rest(room, { signal, picture, ambient = false, silent, music, ...show } = {}) {
    if (picture) return this.#look(room, picture, silent, signal);
    return this.#stage(room, withMusic(restParams(show), ambient ? music : null, silent), signal);
  }

  #look(room, { ref, image, music }, silent, signal) {
    if (ref === BLACK) return this.#stage(room, { action: 'black' }, signal);
    return image ? this.#stage(room, withMusic({ action: 'picture', image }, music, silent), signal)
      : failed('NO_PICTURE', 'That picture is not loaded yet. Tap to try again.');
  }

  /** One of the show's own cards: its title card, its background, or a black screen. */
  card(room, { kind, ref, image, music, show = {} }, { signal, silent } = {}) {
    if (kind === 'background') return this.#stage(room, withMusic(restParams(show), music, silent), signal);
    return this.#look(room, { ref, image, music }, silent, signal);
  }

  /** Leaving the room: the resting card, then the tablet's screen is its own again. */
  async settle(room, show = {}) {
    if (!await mayDispatch(show.signal) || show.signal?.cancelled) return cancelled();
    try {
      return this.#answer(room, await this.#sendStage(room.device, restParams(show), this.#newId()));
    } finally {
      if (await mayDispatch(show.signal) && !show.signal?.cancelled) this.release(room);
    }
  }

  /** The show is over: the tablet goes back to its own menu. */
  async leave(room, { signal } = {}) {
    if (!await mayDispatch(signal) || signal?.cancelled) return cancelled();
    try {
      return this.#answer(room, await this.#sendStage(room.device, { action: 'end' }, this.#newId()));
    } finally {
      if (await mayDispatch(signal) && !signal?.cancelled) this.release(room);
    }
  }

  /** The tablet's screen is its own again. */
  release(room) {
    try { this.#screen.clearOverride(room.device); } catch (error) {
      this.#logger.warn?.('showrunner.piano.screen-release-failed', { deviceId: room.device, error: error.message });
    }
  }

  async run(room, trigger, { operatorId, signal, show = {}, picture, silent } = {}) {
    if (trigger.kind === 'look') return this.#look(room, picture, silent, signal);
    const userId = trigger.person?.id;
    if (trigger.kind === 'announce') return this.#stage(room, { action: 'up-next', userId, ...(trigger.piece ? { piece: trigger.piece } : {}) }, signal);
    if (trigger.kind === 'background') return this.#stage(room, restParams(show), signal);
    if (trigger.kind === 'applause') return this.#stage(room, { action: 'applause', userId }, signal);
    if (trigger.kind === 'open') return this.#stage(room, { action: 'score', userId, contentId: trigger.content, play: 'perform' }, signal);
    if (trigger.kind !== 'play') return failed('UNSUPPORTED', 'The piano cannot show that.');

    const askedAt = this.#clock.now();
    const answer = await this.#stage(room, {
      action: 'karaoke', userId: operatorId, contentId: trigger.content, title: trigger.title, askParent: true,
    }, signal);
    if (!answer.ok) return answer;
    const playing = await waitFor(this.#clock, () => {
      const screen = this.observe(room);
      return screen.online && screen.seenAt >= askedAt && screen.state === 'playing' && sameContent(screen.content, trigger.content);
    }, SONG_MS, signal);
    if (playing) return on();
    return signal?.cancelled ? cancelled() : sent();
  }

  async control(room, action, _value, signal) {
    if (!await mayDispatch(signal) || signal?.cancelled) return cancelled();
    if (action !== 'pause' && action !== 'play') return failed('UNSUPPORTED', 'The piano does not have that control.');
    return this.#answer(room, await this.#sessions.transport(room.device, { action, commandId: this.#newId() }));
  }

  /** What the tablet last said about itself. */
  observe(room) {
    const record = this.#sessions.getSnapshot(room.device);
    const snapshot = record?.snapshot;
    return {
      online: record?.online === true, state: snapshot?.state ?? null, content: snapshot?.currentItem?.contentId ?? null,
      position: snapshot?.position ?? null, duration: snapshot?.currentItem?.duration ?? null, seenAt: Date.parse(record?.lastSeenAt) || 0,
    };
  }

  status(room) {
    const screen = this.observe(room);
    const online = this.#receivers.isFresh(room.device) || screen.online;
    return {
      online, volume: null,
      message: !online && this.#receivers.isWarm() ? commandFailure(room, { code: 'DEVICE_OFFLINE' }).reason : null,
      media: screen.online && screen.content ? { state: screen.state, position: screen.position, duration: screen.duration } : null,
    };
  }

  async #stage(room, params, signal) {
    if (!await mayDispatch(signal) || signal?.cancelled) return cancelled();
    await this.#holdScreen(room);
    // A tablet that was dark needs a moment. If it is still not heard from, the command goes anyway and its answer decides.
    await waitFor(this.#clock, () => this.#receivers.isFresh(room.device), RECEIVER_MS, signal);
    if (!await mayDispatch(signal) || signal?.cancelled) return cancelled();
    return this.#answer(room, await this.#sendStage(room.device, params, this.#newId()));
  }

  #answer(room, result) { return result?.ok ? on() : commandFailure(room, result); }

  /** Without this the server darkens the tablet again while the piano is switched off. */
  async #holdScreen(room) {
    try {
      await this.#scheduler.withDeadline(this.#screen.setOverride(room.device, 'on', HOLD_MINUTES), { milliseconds: HOLD_LIMIT_MS });
    } catch (error) {
      this.#logger.warn?.('showrunner.piano.screen-hold-failed', { deviceId: room.device, error: error.message });
    }
  }
}
