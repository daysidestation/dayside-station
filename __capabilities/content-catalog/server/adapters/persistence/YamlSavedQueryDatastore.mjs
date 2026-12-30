// __backend/src/1_adapters/persistence/yaml/YamlSavedQueryDatastore.mjs

import path from 'path';
import { loadYamlSafe, listYamlFiles, listSubdirectories, readTextFromPath, resolveYamlPathStrict, saveYaml, deleteYaml } from '#system/utils/FileIO.mjs';
import { amendYamlText, openYamlText, replaceYamlText } from '#system/utils/yamlAmend.mjs';

/**
 * YamlSavedQueryDatastore — YAML-file persistence for saved query definitions
 * (query:dailynews etc.), with household-over-user precedence.
 *
 * Extracted from the inline read/list closures in bootstrap's
 * createContentRegistry (audit S-3).
 *
 * Layout:
 * - Household queries: `{householdConfigDir}/lists/queries/{name}.yml` (queriesDir)
 * - Per-user queries:  `users/{username}/config/queries/{name}.yml` (userQueryDirs)
 *
 * Precedence (behavior-preserving):
 * - readQuery: household first, then user dirs in listed order.
 * - listQueries: union of names (household + all user dirs), deduped.
 * - listQueriesDetailed: household entries first, then user entries; first
 *   occurrence of a name wins (household shadows user, earlier user shadows later).
 * - writeQuery/deleteQuery/items: household dir only.
 * - items.save keeps the text before in `queries/versions/`, the last 50 of each query.
 */
export class YamlSavedQueryDatastore {
  #queriesDir;
  #userQueryDirs;

  /**
   * @param {Object} config
   * @param {string} config.queriesDir - Household queries directory
   * @param {Array<{username: string, dir: string}>} [config.userQueryDirs] - Per-user query directories, in precedence order
   */
  constructor({ dataPath, queriesDir = dataPath && path.join(dataPath, 'content', 'lists', 'queries'), userQueryDirs } = {}) {
    this.#queriesDir = queriesDir;
    this.#userQueryDirs = userQueryDirs || (dataPath
      ? listSubdirectories(path.join(dataPath, 'users')).map((username) => ({
        username,
        dir: path.join(dataPath, 'users', username, 'config', 'queries'),
      }))
      : []);
  }

  /**
   * Read a query definition by name (household first, then users).
   * @param {string} name
   * @returns {Object|null}
   */
  readQuery(name) {
    const householdResult = loadYamlSafe(path.join(this.#queriesDir, name));
    if (householdResult) return householdResult;
    for (const { dir } of this.#userQueryDirs) {
      const userResult = loadYamlSafe(path.join(dir, name));
      if (userResult) return userResult;
    }
    return null;
  }

  /**
   * List all query names (household + users, deduped).
   * @returns {string[]}
   */
  listQueries() {
    const names = new Set(listYamlFiles(this.#queriesDir));
    for (const { dir } of this.#userQueryDirs) {
      for (const name of listYamlFiles(dir)) {
        names.add(name);
      }
    }
    return [...names];
  }

  /**
   * List queries with origin metadata. Household entries first; first
   * occurrence of a name wins.
   * @returns {Array<{name: string, origin: 'household'|'user', username?: string}>}
   */
  listQueriesDetailed() {
    const seen = new Set();
    const results = [];
    for (const name of listYamlFiles(this.#queriesDir)) {
      if (!seen.has(name)) {
        seen.add(name);
        results.push({ name, origin: 'household' });
      }
    }
    for (const { username, dir } of this.#userQueryDirs) {
      for (const name of listYamlFiles(dir)) {
        if (!seen.has(name)) {
          seen.add(name);
          results.push({ name, origin: 'user', username });
        }
      }
    }
    return results;
  }

  /**
   * Write a query definition to the household dir.
   * @param {string} name
   * @param {Object} data
   */
  writeQuery(name, data) {
    return saveYaml(path.join(this.#queriesDir, name), data);
  }

  /**
   * Delete a query definition from the household dir.
   * @param {string} name
   */
  deleteQuery(name) {
    return deleteYaml(path.join(this.#queriesDir, name));
  }

  #itemsPath(name) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name)) throw new Error(`"${name}" cannot name a query's file`);
    return path.join(this.#queriesDir, name);
  }

  /** Changes a query's `items` where they stand in its file, so its comments and other words stay. */
  items = Object.freeze({
    holds: (name) => {
      try {
        return Array.isArray(openYamlText(this.#itemsPath(name)).value?.items);
      } catch {
        return false;
      }
    },
    /** Whether there is a file of this name that nobody can read. `readQuery` takes it for none. */
    damaged: (name) => [this.#queriesDir, ...this.#userQueryDirs.map(({ dir }) => dir)].some((dir) => {
      try {
        openYamlText(path.join(dir, name));
        return false;
      } catch {
        return true;
      }
    }),
    /** Whether a list or another query says this name anywhere; when one cannot be read, it may. */
    named: (name) => {
      const word = new RegExp(`(?<![\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`);
      const own = resolveYamlPathStrict(this.#itemsPath(name));
      try {
        return [path.dirname(this.#queriesDir), ...this.#userQueryDirs.map(({ dir }) => dir)].some((dir) => (
          listYamlFiles(dir, { stripExtension: false, recursive: true }).map((file) => path.join(dir, file))
            .some((file) => file !== own && path.dirname(file) !== this.#versionsDir && word.test(readTextFromPath(file)))));
      } catch {
        return true;
      }
    },
    save: (name, { title, items, comments }) => {
      const file = this.#itemsPath(name);
      const { text, value } = openYamlText(file);
      const now = amendYamlText(text ?? '', { ...(value ?? { title }), items }, { comments, name: `${name}.yml` });
      this.#replace(file, text, now);
      return { was: text, now };
    },
    /** `was` null: the file was new, and goes. */
    restore: (name, { was, now }) => {
      const file = this.#itemsPath(name);
      if (was !== null) this.#replace(file, now, was);
      else if (openYamlText(file).text === now) deleteYaml(file);
    },
  });

  get #versionsDir() {
    return path.join(this.#queriesDir, 'versions');
  }

  #replace(file, expect, text) {
    replaceYamlText(file, { expect, text, versions: this.#versionsDir });
  }
}
