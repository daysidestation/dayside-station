import { userAvatarRef } from '#apps/common/resources/publicResourceRefs.mjs';
import { savesHere } from './EmulatorCheckpointService.mjs';

const lower = (id) => String(id).toLowerCase();

/**
 * Whose saved game of one title a person may start, for the question "whose game?" before it is sent. It only
 * reads: nothing is protected, migrated or repaired by asking.
 *
 * @typedef {{ id: string, name: string, avatar: object }} Person  `avatar` is a resource reference
 */
export class ListStartablePlayers {
  #loadConfig; #checkpoints; #startableBy; #openOn; #names; #logger;
  /**
   * @param {object} deps
   * @param {() => object} deps.loadConfig
   * @param {{ savedGame: Function }} deps.checkpoints              EmulatorCheckpointService
   * @param {(senderId: string|null, from: { atHome: boolean }) => string[]|null} deps.startableBy  member ids, the
   *   sender's included; empty for someone who may start nobody's, null when the members cannot be read
   * @param {(asked: { system: string, gameId: string, player: string }) => string|null} [deps.openOn]  the screen that has
   *   this person's game open now, as far as is known
   * @param {ReturnType<typeof import('./displayNames.mjs').createDisplayNames>} deps.names
   * @param {object} [deps.logger]
   */
  constructor({ loadConfig, checkpoints, startableBy, openOn = () => null, names, logger = null }) {
    this.#loadConfig = loadConfig;
    this.#checkpoints = checkpoints;
    this.#startableBy = startableBy;
    this.#openOn = openOn;
    this.#names = names;
    this.#logger = logger;
  }

  /** @param {{ senderId: string|null, atHome?: boolean, system: string, gameId: string }} input  senderId is null when nobody is known */
  async execute({ senderId, atHome = false, system, gameId }) {
    const config = this.#loadConfig();
    const game = config.games.find((item) => item.id === gameId && item.system === system);
    if (!game) throw Object.assign(new Error('Unknown emulator game'), { code: 'ENOENT' });
    const owner = game.saveOwner ? lower(game.saveOwner) : null;
    const answer = { saveMode: game.saveMode, savesHere: savesHere(game, config.systems[system]),
      ownedBy: owner && this.#person(owner), players: [], mayStartNewFor: [], mayJustPlay: true };
    if (!answer.savesHere) return answer;
    answer.mayJustPlay = !owner;

    const startable = this.#startableBy(senderId, { atHome });
    if (!startable) {
      this.#logger?.error?.('emulator.players.members_unavailable', { system, gameId });
      throw Object.assign(new Error('The household members cannot be read'), { code: 'EMEMBERSUNAVAILABLE' });
    }
    const ids = startable.filter((id) => !owner || lower(id) === owner)
      .sort((a, b) => (b === senderId) - (a === senderId));
    const rows = (await Promise.all(ids.map((id) => this.#row({ senderId, id, game })))).filter(Boolean);
    const playedAt = ({ lastPlayedAt }) => Date.parse(lastPlayedAt) || 0;
    return { ...answer, players: rows.sort((a, b) => b.mine - a.mine || playedAt(b) - playedAt(a)),
      mayStartNewFor: ids.map((id) => this.#person(id)) };
  }

  #person(id) { return { id, name: this.#names.person(id), avatar: userAvatarRef(id) }; }

  /** One person's saved game, or null without one. A save that cannot be read keeps its row, with `has: null`. */
  async #row({ senderId, id, game: { system, id: gameId, saveMode } }) {
    const row = { ...this.#person(id), mine: id === senderId, lastPlayedAt: null, lastDevice: null,
      openOn: await this.#names.device(this.#openOn({ system, gameId, player: id })), has: null };
    let saved;
    try { saved = await this.#checkpoints.savedGame({ system, gameId, user: id }, saveMode); } catch (error) {
      this.#logger?.warn?.('emulator.players.save_unreadable', { system, gameId, code: error.code ?? error.name });
      return row;
    }
    return saved && { ...row, lastPlayedAt: saved.at, lastDevice: await this.#names.device(saved.deviceId), has: saved.has };
  }
}
