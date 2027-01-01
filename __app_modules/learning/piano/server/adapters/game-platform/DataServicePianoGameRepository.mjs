import path from 'node:path';
import { deepMerge } from "#system/utils/deepMerge.mjs";
import yaml from 'js-yaml';
import { fileSignature, listSubdirectories, listYamlFiles, readDirectoryAsync, readTextFromPathAsync, writeFileExclusive } from "#system/utils/FileIO.mjs";
import { createRecentFiles } from "#system/utils/recentFiles.mjs";
import { IPianoGameRepository } from "../../application/game-platform/ports/IPianoGameRepository.mjs";

const DEFAULT_CONNECT_FOUR_CONFIG = Object.freeze({
  input_mode: 'notes',
  addressing: { vocabulary: 'staff', shuffle: 'never' },
  column_notes: [60, 62, 64, 65, 67, 69, 71],
  column_chords: ['C', 'D', 'E', 'F', 'G', 'A', 'B'],
  default_level: 1,
});
/** Checkers and chess share file/rank instrument axes. */
const DEFAULT_CHECKERS_CONFIG = Object.freeze({
  addressing: { vocabulary: 'staff', shuffle: 'never' },
  file_notes: [60, 62, 64, 65, 67, 69, 71, 72],
  rank_notes: [47, 48, 50, 52, 53, 55, 57, 59],
  default_level: 1,
});

/**
 * Where a game's finished record can live. Per-user files under
 * `users/{id}/apps/{game}/games/`, and the household archive under
 * `household/gaming/log/{dir}/{YYYY-MM-DD}/`. Chess writes only the archive
 * now; `pianochess` is the archive's name before the chess move. The 2048
 * archive holds only games ended early, so it is not read: a finished one is
 * the player's own file.
 */
const ARCHIVE_DIRS = Object.freeze({
  chess: ['gaming/log/chess', 'gaming/log/pianochess'],
  checkers: ['gaming/log/checkers'],
  'connect-four': ['gaming/log/connect-four'],
});
const DAY_DIR = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

function msOf(value) {
  const ms = Date.parse(value ?? '');
  return Number.isFinite(ms) ? ms : null;
}

/**
 * The few fields a finished-game reader needs. Kept instead of the record so
 * the parse cache does not hold every move of ~2000 games in memory.
 */
function summarizeGame(gameId, record, fallbackUser) {
  if (!record || typeof record !== 'object') return null;
  const rawLevel = record.opponent?.level ?? record.level;
  const level = Number.isFinite(Number(rawLevel)) && rawLevel !== null && rawLevel !== '' ? Number(rawLevel) : null;
  return {
    gameId,
    userId: record.user_id ?? fallbackUser ?? null,
    result: record.result ?? null,
    completed: record.completed === true,
    endedBy: record.ended_by ?? null,
    level,
    score: Number.isFinite(record.score) ? record.score : null,
    // A record without the field is older than it, and counts as ranked.
    ranked: record.ranked !== false,
    help: record.help && typeof record.help === 'object' ? record.help : null,
    // Checkers and Connect Four. A record without them is older than the count.
    hints: Number.isInteger(record.hints) && record.hints >= 0 ? record.hints : 0,
    atMs: msOf(record.ended_at) ?? msOf(record.created_at) ?? msOf(record.archived_at),
    playedOn: DAY_DIR.test(record.played_on || '') ? record.played_on : null,
  };
}

/** Both writers put their stamp last, so a record without one was cut off on the way. */
const isWhole = (record) => (msOf(record?.created_at) ?? msOf(record?.archived_at)) !== null;

function stamp(record, field) {
  return { ...record, [field]: new Date().toISOString() };
}

// Keep the original timestamp name unless another writer already claimed it.
// Only EEXIST is a collision: never retry an interrupted write as a new game.
function createGameFile(dir, stem, record) {
  try {
    const content = yaml.dump(record, { lineWidth: -1, quotingType: '"' });
    for (let collision = 0; collision < 100; collision++) {
      const suffix = collision ? `.${collision}` : '';
      try {
        const file = path.join(dir, `${stem}${suffix}.yml`);
        writeFileExclusive(file, content);
        return file;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
  } catch {
    return false;
  }
  return false;
}

export class DataServicePianoGameRepository extends IPianoGameRepository {
  // file -> { signature, summary, whole }. Game files are written once, so after the
  // first full read a listing costs one stat per file.
  #summaries = new Map();

  // Keep replay checks separate for the player's history and each archive day.
  #savedGames = new Map();
  #writes = new Map();

  #recent;

  #onEvidenceChanged;

  /** `onEvidenceChanged(source)` is told after a game is saved (a win can be a gem: the economy's Rewards Board). */
  constructor({ dataService, configService, onEvidenceChanged = null, now }) {
    super();
    this.#recent = createRecentFiles({ now });
    this.dataService = dataService;
    this.configService = configService;
    this.#onEvidenceChanged = onEvidenceChanged;
  }

  #told(written) {
    if (!written) return false;
    try { this.#onEvidenceChanged?.('piano.board-game'); } catch { /* never fails the save */ }
    return written;
  }

  /**
   * The three layers, deep-merged: house defaults, then the household's YAML,
   * then this player's own overrides.
   *
   * DEEP, not shallow. A spread merge replaces a nested block wholesale, so a
   * player who overrode one addressing dimension —
   *   addressing: { x: { tier: 4 } }
   * — silently discarded the household's `vocabulary`, `clefs`, `shuffle` and
   * the other axis, and got defaults for all of them. Every dimension has to be
   * independently overridable at every layer or the layering is decorative.
   * See __docs/reference/piano/grid-addressing.md.
   */
  async readConfig(gameId, userId) {
    const household = this.configService.getHouseholdAppConfig(null, gameId) || {};
    const user = userId ? (this.dataService.user.read(`apps/${gameId}/config`, userId) || {}) : {};
    const defaults = gameId === 'connect-four' ? DEFAULT_CONNECT_FOUR_CONFIG
      : gameId === 'checkers' ? DEFAULT_CHECKERS_CONFIG : {};
    return deepMerge(deepMerge(defaults, household), user);
  }

  /**
   * A patch, deep-merged onto what this player already had — so writing one
   * dimension of a nested block leaves its siblings alone. A spread here made
   * `updateConfig({ addressing: { shuffle: 'each_game' } })` erase the player's
   * vocabulary and tiers.
   */
  writeConfig(gameId, userId, config) {
    const path = `apps/${gameId}/config`;
    const current = this.dataService.user.read(path, userId) || {};
    return this.dataService.user.write(path, deepMerge(current, config), userId);
  }

  #readUserDocument(key, userId) {
    const { found, value: data } = this.dataService.user.readStrictEntry(key, userId);
    if (found === false) return null;
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid piano game document');
    return data;
  }

  #storedLadder(gameId, userId) {
    const stored = this.#readUserDocument(`apps/${gameId}/ladder`, userId);
    if (!stored) return null;
    const level = 'unlocked_through' in stored ? stored.unlocked_through : stored.unlockedThrough;
    if ((level === undefined && !('series' in stored || (gameId === 'chess' && 'results' in stored))) ||
        (level !== undefined && (!Number.isInteger(level) || level < 0)) ||
        ['series', 'results'].some(key => key in stored && (!Array.isArray(stored[key]) ||
          !stored[key].every(entry => ['win', 'loss', 'draw'].includes(typeof entry === 'string' ? entry : entry?.result)))) ||
        ('applied_game_ids' in stored && (!Array.isArray(stored.applied_game_ids) ||
          !stored.applied_game_ids.every(id => typeof id === 'string' && id.trim())))) {
      throw new Error('Invalid piano ladder');
    }
    return stored;
  }

  readProgress(gameId, userId, { forUpdate = false } = {}) {
    const stored = forUpdate ? this.#storedLadder(gameId, userId) : this.dataService.user.read(`apps/${gameId}/ladder`, userId);
    const receipts = forUpdate ? { appliedGameIds: stored?.applied_game_ids ?? [] } : {};
    if (!stored) return null;
    if (gameId === 'chess' && Array.isArray(stored.results)) {
      const nativeLevel = Math.max(0, Number(stored.unlocked_through) || 0);
      return {
        ...receipts,
        // OpponentLadder presents positions one-based; Chess mechanics and its
        // durable ladder remain zero-based.
        unlockedThrough: nativeLevel + 1,
        series: stored.results
          .filter((entry) => Number(entry?.level) === nativeLevel)
          .slice(-7)
          .map((entry) => ({ result: entry.result, counted: entry.counted !== false })),
      };
    }
    return {
      ...receipts,
      unlockedThrough: stored.unlocked_through ?? stored.unlockedThrough,
      // Legacy ladders stored bare result strings. Normalize lazily so old
      // progress remains readable by the richer counted-series aggregate.
      series: Array.isArray(stored.series) ? stored.series.map((entry) => (
        typeof entry === 'string' ? { result: entry, counted: true } : entry
      )) : [],
    };
  }

  writeProgress(gameId, userId, progress) {
    const stored = this.#storedLadder(gameId, userId) ?? {};
    const level = gameId === 'chess' ? Math.max(0, Number(progress.unlockedThrough || 1) - 1) : progress.unlockedThrough;
    const next = { ...stored, unlocked_through: level };
    const key = gameId === 'chess' ? 'results' : 'series';
    const entries = progress.series || [];
    const previous = gameId === 'chess'
      ? (stored.results ?? []).filter(entry => Number(entry?.level) === level)
      : stored.series ?? [];
    // The surviving tail precedes the new result. Keep its existing annotations.
    next[key] = entries.map((entry, index) => {
      if (typeof entry === 'string') return entry;
      const old = index < entries.length - 1 ? previous[previous.length - entries.length + 1 + index] : null;
      const prior = old?.result === entry.result ? old : {};
      return gameId === 'chess' ? { ...prior, level, ...entry, at: prior.at ?? null } : { ...prior, ...entry };
    });
    if (progress.gameId) next.applied_game_ids = [...(stored.applied_game_ids ?? []), progress.gameId];
    return this.dataService.user.write(`apps/${gameId}/ladder`, next, userId);
  }

  /** The player's unfinished games, as `resumeSlot.mjs` shapes them. */
  readResumeSlot(gameId, userId) {
    const slot = this.#readUserDocument(`apps/${gameId}/resume`, userId);
    if (slot && (!slot.games || typeof slot.games !== 'object' || Array.isArray(slot.games))) throw new Error('Invalid piano resume slot');
    return slot;
  }

  writeResumeSlot(gameId, userId, slot) {
    return this.dataService.user.write(`apps/${gameId}/resume`, slot, userId);
  }

  #indexGame(file, signature, record) {
    if (!signature) return;
    if (!isWhole(record) || typeof record.game_id !== 'string' || !record.game_id.trim()) return;
    const key = JSON.stringify([path.dirname(file), record.user_id ?? null, record.game_id]);
    this.#savedGames.set(key, { file, signature });
  }

  // Older files have timestamp names, so a retry after restart must also
  // recognise the identity in the original document. Never infer an ID for
  // an anonymous game. Only completed writes establish a replay.
  async #saveGame(gameId, dir, stem, record, onReplay) {
    const id = record.game_id;
    if (typeof id !== 'string' || !id.trim()) return this.#told(Boolean(createGameFile(dir, stem, record)));
    // Keep the lookup and exclusive creation together while a cold lookup yields.
    const run = (this.#writes.get(dir) ?? Promise.resolve()).catch(() => {}).then(async () => {
      const key = JSON.stringify([dir, record.user_id ?? null, id]);
      const saved = this.#savedGames.get(key);
      if (!saved || fileSignature(saved.file) !== saved.signature) {
        this.#savedGames.delete(key);
        let names;
        try { names = await readDirectoryAsync(dir); }
        catch (error) { if (error.code !== 'ENOENT') throw error; names = []; }
        for (const name of names) {
          if (name.startsWith('._') || !/\.ya?ml$/.test(name)) continue;
          await this.#summaryOf(gameId, path.join(dir, name), null, true);
          if (this.#savedGames.has(key)) break;
        }
      }
      const prior = this.#savedGames.get(key);
      if (prior) {
        // Use the saved result and move count for retries. Keeping whole games
        // out of the summary cache bounds memory even on a large history.
        const original = yaml.load(await readTextFromPathAsync(prior.file));
        if (!isWhole(original) || original.game_id !== id || (original.user_id ?? null) !== (record.user_id ?? null)) return false;
        onReplay?.(original);
        return true;
      }
      const file = createGameFile(dir, stem, record);
      if (!file) return false;
      this.#indexGame(file, fileSignature(file), record);
      return this.#told(true);
    });
    this.#writes.set(dir, run);
    try { return await run; }
    catch { return false; }
    finally { if (this.#writes.get(dir) === run) this.#writes.delete(dir); }
  }

  async saveRecord(gameId, userId, record, { onReplay, studyDate } = {}) {
    const dir = this.dataService.user.resolveDir(`apps/${gameId}/games`, userId);
    const player = { ...record, user_id: userId, player_save: { version: 1, study_date: studyDate ?? null } };
    return this.#saveGame(gameId, dir, Date.now(), stamp(player, 'created_at'), onReplay);
  }

  async saveArchive(gameId, userSegment, record, { onReplay } = {}) {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(record.played_on || '')
      ? record.played_on : new Date().toISOString().slice(0, 10);
    const dir = this.dataService.household.resolveDir(`gaming/log/${gameId}/${day}`);
    return this.#saveGame(gameId, dir, `${userSegment}-${Date.now()}`, stamp(record, 'archived_at'), onReplay);
  }

  // Async on purpose: a cold read is ~2000 files with full move lists (about
  // 2s of parsing). Awaiting each read hands the event loop back between
  // files instead of holding it for the whole sweep.
  /** The file's summary (null when it is not a game) and whether the record is whole. */
  async #summaryOf(gameId, file, fallbackUser, forSave = false) {
    const signature = fileSignature(file);
    const cached = this.#summaries.get(file);
    if (signature && cached?.signature === signature) return cached;
    let text;
    try { text = await readTextFromPathAsync(file); } catch (error) {
      if (forSave) throw error;
      return { summary: null, whole: false }; // not kept: the next read may work
    }
    if (forSave && !signature) throw new Error('Cannot verify game file');
    const read = { signature, summary: null, whole: false };
    try {
      const record = yaml.load(text);
      this.#indexGame(file, signature, record);
      read.whole = isWhole(record);
      read.summary = summarizeGame(gameId, record, fallbackUser);
    } catch { /* a torn or hand-mangled file is not a game */ }
    if (signature) this.#summaries.set(file, read);
    return read;
  }

  /** The game's folders with their files: each player's own, then the archives, whose files are under a day. */
  #gameFolders(gameId, userIds) {
    const filesIn = (dir, day) => listYamlFiles(dir, { stripExtension: false }).map((name) => ({ name, day, file: path.join(dir, name) }));
    const own = [...new Set(userIds.map(String))].map((userId) => {
      const folder = this.dataService.user.resolveDir(`apps/${gameId}/games`, userId);
      return { folder, userId, files: filesIn(folder, null) };
    });
    const archived = (ARCHIVE_DIRS[gameId] || []).flatMap((archive) => {
      let folder;
      try { folder = this.dataService.household.resolveDir(archive); } catch { return []; }
      const days = listSubdirectories(folder).filter((day) => DAY_DIR.test(day));
      return [{ folder, userId: null, files: days.flatMap((day) => filesIn(path.join(folder, day), day)) }];
    });
    return [...own, ...archived];
  }

  /**
   * Every game these players have on file, and in the same pass the files that
   * may hold a game of [fromMs, toMs) but could not be read as one.
   *
   * `games`: per-user records plus the household archive — as `{gameId, userId,
   * result, completed, endedBy, level, score, ranked, help, hints, atMs, playedOn}`.
   * The same game can appear twice (per-user file and archive); a caller that
   * asks "first time" does not care, one that counts games must. `level` is the
   * opponent level as the game stores it (chess zero-based, the others
   * one-based). `ranked` is false when a reply did not come from the server.
   *
   * `unread`: the names of files that are not a whole record, and of files this
   * process saw before that have gone. Placed by name and, when it says, by the
   * time played: a player's file is named by the instant it was saved, an
   * archived one is under its day (a day either side is included). One with no
   * time in its name counts when it cannot be read; an archived file may be
   * anyone's.
   *
   * `unreadOf`: the players those files may be of: the owner of the folder, or
   * for an archived file the player its name starts with (see `saveArchive`),
   * and every player when the name does not say.
   *
   * `fresh`: this process only started to read one of the folders for this
   * window in the last hour, so a file already missing then is not named.
   */
  async readGames(gameId, userIds, { fromMs, toMs }) {
    const wanted = new Set(userIds.map(String));
    const range = { from: utcDay(fromMs - DAY_MS), to: utcDay(toMs) };
    const games = [];
    const unread = [];
    const unreadOf = new Set();
    const cannotRead = (name, owner) => {
      unread.push(name);
      const player = owner ?? /^(.+)-\d+(?:\.\d+)?\.ya?ml$/.exec(name)?.[1];
      for (const id of player ? [String(player)] : wanted) if (wanted.has(id)) unreadOf.add(id);
    };
    let fresh = false;
    for (const { folder, userId, files } of this.#gameFolders(gameId, userIds)) {
      const present = [];
      for (const { name, day, file } of files) {
        const { summary, whole } = await this.#summaryOf(gameId, file, userId);
        if (summary && userId) games.push({ ...summary, userId: summary.userId ?? userId });
        else if (summary && wanted.has(String(summary.userId))) games.push({ ...summary, playedOn: summary.playedOn ?? day });
        const named = day ?? (/^\d{13}\./.test(name) ? utcDay(Number.parseInt(name, 10)) : null);
        const played = Number.isFinite(summary?.atMs) ? utcDay(summary.atMs) : null;
        const days = [named ?? (whole && played ? null : range.to), played].filter(Boolean);
        present.push({ name: day ? `${day}/${name}` : name, days });
        if (!whole && days.some((d) => d >= range.from && d <= range.to)) cannotRead(name, userId);
      }
      const seen = this.#recent.gone(folder, range, present);
      for (const name of seen.gone) cannotRead(path.basename(name), userId);
      fresh ||= seen.fresh;
    }
    return { games, unread, unreadOf: [...unreadOf], fresh };
  }

  readRivalry(gameId, userId) {
    return this.dataService.user.read(`apps/${gameId}/rivalries`, userId);
  }

  writeRivalry(gameId, userId, memory) {
    return this.dataService.user.write(`apps/${gameId}/rivalries`, memory, userId);
  }

  readLegacyChessRivalry(userId) {
    return this.dataService.user.read('apps/chess/rivalry', userId)
      || this.dataService.user.read('apps/chess/rivalries', userId);
  }
}

export default DataServicePianoGameRepository;
