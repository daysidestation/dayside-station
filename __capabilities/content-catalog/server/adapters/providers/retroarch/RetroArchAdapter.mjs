import { LaunchableItem } from "../../../domain/entities/LaunchableItem.mjs";
import { Item } from "../../../domain/entities/Item.mjs";

/**
 * Content adapter for RetroArch games.
 * Reads from in-memory config + catalog (loaded at startup from YAML).
 * Never talks to X-plore or ADB directly.
 *
 * @implements {IContentSource}
 */
export class RetroArchAdapter {
  #config;
  #catalogReader;
  #libraryLink;
  #logger;

  /**
   * @param {object} deps
   * @param {(id: string) => null | {system: string, gameId: string, savesHere: boolean}} [deps.libraryLink] the web library's
   *   copy of a catalog game (`<console>/<game>`), or null. Without it no game has one.
   */
  constructor({ config, catalog, catalogReader, libraryLink = () => null, logger }) {
    this.#config = config || {};
    this.#catalogReader = catalogReader || (() => catalog || { games: {}, overrides: {}, sync: {} });
    this.#libraryLink = libraryLink;
    this.#logger = logger || console;
  }

  get #catalog() {
    return this.#catalogReader() || { games: {}, overrides: {}, sync: {} };
  }

  #stripPrefix(id) {
    return id?.replace(/^retroarch:/, '') || '';
  }

  get source() { return 'retroarch'; }
  get contentFormat() { return 'game'; }
  get progressIdentity() { return 'retroarch'; }
  get prefixes() { return [{ prefix: 'retroarch' }]; }

  async getList(id) {
    const localId = this.#stripPrefix(id);
    if (!localId) return this.#listConsoles();
    return this.#listGames(localId);
  }

  async getItem(id) {
    const localId = this.#stripPrefix(id);
    if (this.#config.consoles?.[localId]) return this.#listConsoles().find(item => item.localId === localId);
    const parsed = this.#parseLocalId(localId);
    const { consoleId } = parsed;
    if (!consoleId || !parsed.gameId) return null;

    const consoleConfig = this.#config.consoles?.[consoleId];
    const games = this.#catalog.games?.[consoleId] || [];
    // A link may carry the name the web library gives the game (`goof-troop`, not the catalog's `goof-troop-usa`).
    const game = games.find(g => g.id === parsed.gameId)
      ?? games.find(g => this.#libraryLink(`${consoleId}/${g.id}`)?.gameId === parsed.gameId);
    if (!game || !consoleConfig) return null;
    const gameId = game.id;

    const overrides = this.#catalog.overrides?.[`${consoleId}/${gameId}`] || {};
    if (overrides.hidden) return null;
    const missing = ['launch.package', 'launch.activity'].find(field => !this.#config.launch?.[field.slice(7)])
      ?? (consoleConfig.core ? null : `consoles.${consoleId}.core`);
    if (missing) {
      this.#logger.warn?.('retroarch.config.invalid', { field: missing, reason: 'required to start a game' });
      return null;
    }

    const launchTarget = `${this.#config.launch.package}/${this.#config.launch.activity}`;
    const coresPath = this.#config.launch.cores_path || '/data/data/com.retroarch.aarch64/cores';
    const corePath = String(consoleConfig.core).startsWith('/')
      ? consoleConfig.core
      : `${coresPath}/${consoleConfig.core}`;
    const params = { ROM: game.rom, LIBRETRO: corePath };
    if (this.#config.launch.configfile) {
      params.CONFIGFILE = this.#config.launch.configfile;
    }

    const fields = this.#gameFields(consoleId, game);
    return new LaunchableItem({
      ...fields,
      metadata: { ...fields.metadata, menuStyle: consoleConfig.menuStyle },
      launchIntent: {
        target: launchTarget,
        params,
      },
      deviceConstraint: this.#config.launch.device_constraint || null,
      console: consoleId
    });
  }

  plays() { return false; }
  async resolvePlayables() { return []; }

  async resolveLaunchables() {
    const allGames = [];
    for (const consoleId of Object.keys(this.#config.consoles || {})) {
      allGames.push(...this.#listGames(consoleId));
    }
    return allGames;
  }

  async resolveSiblings(compoundId) {
    const localId = this.#stripPrefix(compoundId);
    const { consoleId } = this.#parseLocalId(localId);
    if (!consoleId) return null;

    const consoleConfig = this.#config.consoles?.[consoleId];
    if (!consoleConfig) return null;

    const games = await this.#listGames(consoleId);
    return {
      parent: {
        id: `retroarch:${consoleId}`,
        title: consoleConfig.label,
        source: 'retroarch',
        thumbnail: null
      },
      items: games
    };
  }

  getSearchCapabilities() {
    return { canonical: ['text'], specific: ['console'] };
  }

  async search(query) {
    const { text = '', console: consoleFilter, take = 50 } = query;
    const searchText = text.toLowerCase();
    const items = [];

    const consolesToSearch = consoleFilter
      ? [consoleFilter]
      : Object.keys(this.#catalog.games || {});

    for (const consoleId of consolesToSearch) {
      const games = this.#catalog.games?.[consoleId] || [];
      for (const game of games) {
        const overrides = this.#catalog.overrides?.[`${consoleId}/${game.id}`] || {};
        if (overrides.hidden) continue;
        const row = this.#gameRow(consoleId, game);
        const matchesSearch = !searchText
          || row.title.toLowerCase().includes(searchText)
          || game.title.toLowerCase().includes(searchText);
        if (!matchesSearch) continue;

        items.push(row);
        if (items.length >= take) break;
      }
      if (items.length >= take) break;
    }

    return { items, total: items.length };
  }

  /** Strip region/revision tags like (USA), (Europe) (Rev 1) from display titles */
  #sanitizeTitle(title) {
    return title.replace(/\s*\(.*$/, '').trim();
  }

  /** What a game says of itself, the same in search, in its console's list and on its own page. */
  #gameFields(consoleId, game) {
    const localId = `${consoleId}/${game.id}`;
    const label = this.#config.consoles?.[consoleId]?.label;
    return {
      id: `retroarch:${localId}`,
      source: 'retroarch',
      localId,
      title: this.#catalog.overrides?.[localId]?.title || this.#sanitizeTitle(game.title),
      type: 'game',
      thumbnail: game.thumbnail ? `/api/v1/proxy/retroarch/thumbnail/${game.thumbnail}` : null,
      metadata: {
        ...this.#gameFacts(consoleId, game.id),
        ...(label != null && { parentTitle: label }),
        ...(game.thumbRatio != null && { thumbRatio: game.thumbRatio }),
        ...(game.lastPlayed != null && { lastPlayed: game.lastPlayed })
      },
    };
  }

  #gameRow(consoleId, game) {
    const fields = this.#gameFields(consoleId, game);
    return new Item({ ...fields, actions: { launch: { contentId: fields.id } } });
  }

  // ── Private ──────────────────────────────────────────

  /**
   * What every answer says of a game: its kind, its console and what can run it. `native` is the console's own
   * emulator; `library` is the web library, whose `library.system` and `library.gameId` name it there and `library.saves` says
   * whether progress can be saved from it.
   */
  #gameFacts(consoleId, gameId) {
    const link = this.#libraryLink(`${consoleId}/${gameId}`);
    return {
      type: 'game', mediaKind: 'game', console: consoleId, reference: `game:${consoleId}/${gameId}`,
      runtimes: link ? ['native', 'library'] : ['native'],
      ...(link && { library: { system: link.system, gameId: link.gameId, saves: link.savesHere } }),
    };
  }

  #listConsoles() {
    const consoles = this.#config.consoles || {};
    return Object.entries(consoles).map(([id, cfg]) => {
      const gameCount = (this.#catalog.games?.[id] || []).length;
      const compoundId = `retroarch:${id}`;
      return Object.assign(new Item({
        id: compoundId,
        source: 'retroarch',
        localId: id,
        title: cfg.label,
        type: 'console',
        metadata: { type: 'console', mediaKind: 'game', reference: `console:${id}`, gameCount, menuStyle: cfg.menuStyle },
        actions: { list: { contentId: compoundId } }
      }), { childCount: gameCount });
    });
  }

  #listGames(consoleId) {
    const games = this.#catalog.games?.[consoleId] || [];
    const consoleConfig = this.#config.consoles?.[consoleId];
    if (!consoleConfig) return [];

    return games
      .filter(game => {
        const overrides = this.#catalog.overrides?.[`${consoleId}/${game.id}`] || {};
        return !overrides.hidden;
      })
      .map(game => this.#gameRow(consoleId, game));
  }

  #parseLocalId(localId) {
    if (!localId) return { consoleId: null, gameId: null };

    const slashIdx = localId.indexOf('/');
    if (slashIdx >= 0) {
      return { consoleId: localId.slice(0, slashIdx), gameId: localId.slice(slashIdx + 1) };
    }

    for (const [consoleId, games] of Object.entries(this.#catalog.games || {})) {
      if (games.some(g => g.id === localId)) {
        return { consoleId, gameId: localId };
      }
    }

    this.#logger.warn?.('retroarch.item.notFound', { localId });
    return { consoleId: null, gameId: null };
  }
}

export default RetroArchAdapter;
