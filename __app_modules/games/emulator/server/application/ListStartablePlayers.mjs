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
  #loadConfig; #checkpoints; #startableBy; #personName; #deviceName; #logger;
  /**
   * @param {object} deps
   * @param {() => object} deps.loadConfig
   * @param {{ savedGame: Function }} deps.checkpoints              EmulatorCheckpointService
   * @param {(senderId: string) => string[]|null} deps.startableBy  member ids, the sender's included; empty for
   *   someone who is no member, null when the members cannot be read
   * @param {(memberId: string) => string} deps.personName
   * @param {(deviceId: string) => Promise<string|null>} deps.deviceName  the name somebody gave it, or null
   * @param {object} [deps.logger]
   */
  constructor({ loadConfig, checkpoints, startableBy, personName, deviceName, logger = null }) {
    this.#loadConfig = loadConfig;
    this.#checkpoints = checkpoints;
    this.#startableBy = startableBy;
    this.#personName = personName;
    this.#deviceName = deviceName;
    this.#logger = logger;
  }

  /** @param {{ senderId: string, system: string, gameId: string }} input */
  async execute({ senderId, system, gameId }) {
    const config = this.#loadConfig();
    const game = config.games.find((item) => item.id === gameId && item.system === system);
    if (!game) throw Object.assign(new Error('Unknown emulator game'), { code: 'ENOENT' });
    const owner = game.saveOwner ? lower(game.saveOwner) : null;
    const answer = { saveMode: game.saveMode, savesHere: savesHere(game, config.systems[system]),
      ownedBy: owner && this.#person(owner), players: [], mayStartNewFor: [], mayJustPlay: true };
    if (!answer.savesHere) return answer;
    answer.mayJustPlay = !owner;

    const startable = this.#startableBy(senderId);
    if (!startable) {
      this.#logger?.error?.('emulator.players.members_unavailable', { system, gameId });
      throw Object.assign(new Error('The household members cannot be read'), { code: 'EMEMBERSUNAVAILABLE' });
    }
    // Every member may start their own game.
    if (!startable.includes(senderId)) throw Object.assign(new Error('Not a member of this household'), { code: 'ENOTAMEMBER' });
    const ids = startable.filter((id) => !owner || lower(id) === owner)
      .sort((a, b) => (b === senderId) - (a === senderId));
    const rows = (await Promise.all(ids.map((id) => this.#row({ senderId, id, game })))).filter(Boolean);
    const playedAt = ({ lastPlayedAt }) => Date.parse(lastPlayedAt) || 0;
    return { ...answer, players: rows.sort((a, b) => b.mine - a.mine || playedAt(b) - playedAt(a)),
      mayStartNewFor: ids.map((id) => this.#person(id)) };
  }

  #person(id) { return { id, name: this.#personName(id), avatar: userAvatarRef(id) }; }

  /** One person's saved game, or null without one. A save that cannot be read keeps its row, with `has: null`. */
  async #row({ senderId, id, game: { system, id: gameId, saveMode } }) {
    const row = { ...this.#person(id), mine: id === senderId, lastPlayedAt: null, lastDevice: null, has: null };
    let saved;
    try { saved = await this.#checkpoints.savedGame({ system, gameId, user: id }, saveMode); } catch (error) {
      this.#logger?.warn?.('emulator.players.save_unreadable', { system, gameId, code: error.code ?? error.name });
      return row;
    }
    return saved && { ...row, lastPlayedAt: saved.at, lastDevice: await this.#device(saved.deviceId), has: saved.has };
  }

  async #device(id) {
    if (!id) return null;
    let name = null;
    try { name = await this.#deviceName(id); } catch (error) {
      this.#logger?.warn?.('emulator.players.device_name_unavailable', { error: error.message });
    }
    if (!name && id.startsWith('browser:')) name = 'A browser';
    return name ? { id, name } : null;
  }
}
