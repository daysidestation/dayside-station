/**
 * YamlListDatastore - YAML-based list persistence
 *
 * Implements IListStore port for content list storage.
 * Lists are stored at: content/lists/{type}/{name}.yml — a top-level tree,
 * sibling to household/, NOT household-scoped (menus/programs/watchlists
 * are shared household content, not per-household config).
 *
 * Handles normalization (raw YAML -> canonical sections format) on read
 * and serialization (canonical -> compact YAML) on write via listConfigNormalizer.
 */
import path from 'path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import YAML from 'yaml';
import jsYaml from 'js-yaml';
import {
  readTextFromPath, resolveYamlPath, resolveYamlPathStrict, writeFileAtomic, getLinkStats,
  loadYamlSafe, loadYamlForUpdate,
  saveYaml,
  listYamlFiles,
  ensureDir,
  deleteYaml
} from '#system/utils/FileIO.mjs';
import { IListStore, ValidationError, ConflictError, NotFoundError } from "../../application/ports/IListStore.mjs";

// Valid list types
const LIST_TYPES = ['menus', 'watchlists', 'programs'];
const isList = value => Array.isArray(value) || (Object.prototype.toString.call(value) === '[object Object]'
  && (value.items === undefined || Array.isArray(value.items))
  && (value.sections === undefined || Array.isArray(value.sections)));

export class YamlListDatastore extends IListStore {
  /**
   * @param {Object} config
   * @param {string} config.dataDir - Root data directory
   */
  constructor(config) {
    super();
    if (!config.dataDir) throw new Error('YamlListDatastore requires dataDir');
    this.dataDir = config.dataDir;
    this.assertWritable=config.assertWritable ?? (()=>{});
    if (!config.listConfigCodec) throw new Error('YamlListDatastore requires listConfigCodec');
    this.listConfigCodec = config.listConfigCodec;
  }

  /**
   * Get the lists base directory. content/lists is a top-level tree, sibling
   * to household/ — NOT household-scoped, so householdId is accepted (for
   * call-site signature compatibility) but does not affect the path.
   */
  _getListsBaseDir(_householdId) {
    return path.join(this.dataDir, 'content', 'lists');
  }

  /**
   * Get directory for a specific list type
   */
  _getTypeDir(type, householdId) {
    if (!LIST_TYPES.includes(type)) throw new ValidationError('Invalid list type', { field: 'type' });
    return path.join(this._getListsBaseDir(householdId), type);
  }

  /**
   * Get full path to a list file. Every read, write and delete goes through
   * here: the name comes from the caller, so it must be a single file name
   * inside the type directory. Hand-written names may hold spaces or dots.
   */
  _getListPath(type, listName, householdId) {
    if (typeof listName !== 'string' || ['', '.', '..'].includes(listName) || /[/\\\0]/.test(listName)) {
      throw new ValidationError('Invalid list name', { field: 'name' });
    }
    return path.join(this._getTypeDir(type, householdId), listName);
  }

  _watchlistPath(name, householdId) {
    if (typeof name !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(name)) throw new ValidationError('Invalid watchlist name');
    const filename = resolveYamlPath(this._getListPath('watchlists', name, householdId));
    if (!filename || !getLinkStats(filename).isFile()) throw new NotFoundError('Watchlist', name);
    return filename;
  }

  readWatchlist(name, householdId) {
    const yaml = readTextFromPath(this._watchlistPath(name, householdId));
    return { yaml, revision: createHash('sha256').update(yaml).digest('hex') };
  }

  parseWatchlist(yaml) {
    if (typeof yaml !== 'string' || !yaml.trim()) throw new ValidationError('Watchlist YAML is required');
    try {
      // Limit expansion before decoding with the exact same loader as playback.
      const raw = YAML.parse(yaml, { maxAliasCount: 50 });
      // Validate against the playback loader too, but keep unquoted date
      // strings intact so an impossible day cannot roll over to next month.
      jsYaml.load(yaml);
      return raw;
    } catch (error) {
      const pos = error.linePos?.[0] || error.mark;
      const at = error.mark
        ? ' at line ' + (pos.line + 1) + ', column ' + (pos.column + 1)
        : pos ? ' at line ' + pos.line + ', column ' + pos.col : '';
      throw new ValidationError('Invalid YAML' + at + '. Check indentation and duplicate keys.');
    }
  }

  saveWatchlist(name, householdId, { yaml, revision }) {
    this.assertWritable({ kind: 'watchlist', id: name });
    const filename = this._watchlistPath(name, householdId);
    // The draft may have awaited a catalog read. Check again synchronously
    // under the station writer lock, immediately before the atomic rename.
    const before = this.readWatchlist(name, householdId);
    if (before.revision !== revision) throw new ConflictError('This watchlist has changed. Reload before saving.');
    writeFileAtomic(filename, yaml, { preserveMode: true });
    return { yaml, revision: createHash('sha256').update(yaml).digest('hex'), previousYaml: before.yaml };
  }

  /** @inheritdoc */
  getOverview(householdId) {
    const baseDir = this._getListsBaseDir(householdId);

    return LIST_TYPES.map(type => {
      const typeDir = path.join(baseDir, type);
      const names = listYamlFiles(typeDir);
      return { type, count: names.length };
    });
  }

  /** @inheritdoc */
  listByType(type, householdId) {
    const typeDir = this._getTypeDir(type, householdId);
    const listNames = listYamlFiles(typeDir);

    return listNames.map(name => {
      const content = loadYamlSafe(path.join(typeDir, name));
      const list = this.listConfigCodec.normalizeListConfig(content, name);
      const itemCount = list.sections.reduce((sum, s) => sum + s.items.length, 0);
      return {
        name,
        title: list.title,
        description: list.description,
        metadata: list.metadata,
        itemCount
      };
    });
  }

  /** @inheritdoc */
  getList(type, name, householdId) {
    const listPath = this._getListPath(type, name, householdId);
    const content = loadYamlSafe(listPath);

    if (content === null) return null;

    return this.listConfigCodec.normalizeListConfig(content, name);
  }

  /** @inheritdoc */
  saveList(type, name, householdId, listConfig) {
    const listPath = this._getListPath(type, name, householdId);
    this.assertWritable({kind:({menus:'menu',watchlists:'watchlist',programs:'program'})[type],id:name});
    const { file, value } = loadYamlForUpdate(listPath, isList);
    const saved = this.listConfigCodec.serializeListConfig(listConfig);
    // Leave unrecognized on-disk fields out of the editor's public view.
    const extra = Array.isArray(value) ? {} : { ...value };
    for (const key of ['title', 'label', 'image', 'description', 'metadata', 'fixed_order', 'group', 'items', 'sections']) {
      delete extra[key];
    }
    if (file) {
      // The codec projects legacy items onto the editor's supported fields.
      // A settings-only edit must not discard fields the editor cannot see.
      const prior = this.listConfigCodec.normalizeListConfig(value, name);
      if (isDeepStrictEqual(prior.sections, listConfig.sections)) {
        if (Array.isArray(value.sections)) {
          delete saved.items;
          saved.sections = value.sections;
        } else {
          saved.items = Array.isArray(value) ? value : value.items ?? [];
        }
      }
    }
    saveYaml(file ?? listPath, { ...extra, ...saved });
  }

  /** @inheritdoc */
  createList(type, name, householdId) {
    const typeDir = this._getTypeDir(type, householdId);
    const listPath = this._getListPath(type, name, householdId);

    // Even a blank or unparseable file still owns its name.
    if (resolveYamlPathStrict(listPath)) return false;

    // Ensure the type directory exists
    ensureDir(typeDir);

    // Create empty list with new object format
    this.assertWritable({kind:({menus:'menu',watchlists:'watchlist',programs:'program'})[type],id:name});
    saveYaml(listPath, { items: [] });
    return true;
  }

  /** @inheritdoc */
  deleteList(type, name, householdId) {
    const listPath = this._getListPath(type, name, householdId);

    // Check if list exists
    const existing = loadYamlSafe(listPath);
    if (existing === null) return false;

    this.assertWritable({kind:({menus:'menu',watchlists:'watchlist',programs:'program'})[type],id:name});
    deleteYaml(listPath);
    return true;
  }
}

export default YamlListDatastore;
