// __backend/src/1_adapters/content/singalong/SingalongAdapter.mjs
import path from 'path';
import { parseFile } from 'music-metadata';
import {
  buildContainedPath,
  loadYamlByPrefix,
  loadContainedYaml,
  findMediaFileByPrefix,
  fileExists,
  dirExists,
  listDirs,
  listYamlFiles,
  loadYamlFromPathAsync,
  fileSignature,
  confirmAbsent,
  saveYamlToPathAtomic
} from '#system/utils/FileIO.mjs';
import { PlayableItem } from "../../../domain/capabilities/Playable.mjs";
import { textMetadata } from "../../../domain/text/textMetadata.mjs";
import { stanzaBlocks } from "../../../domain/text/textBlocks.mjs";
import { foldWords, nameMatches } from "../../../domain/text/nameMatch.mjs";
import { mapBounded } from "../../boundedMap.mjs";
import { manifestMediaFacts, reportManifestProblems } from "../../../domain/media/manifestMedia.mjs";
import { termsFor } from "../../../domain/media/mediaTerms.mjs";
import { buildRelations, treeNode, credit } from "../../../domain/media/mediaRelations.mjs";

/** How long a collection's song count is reused (an item's "Song 3 of 40"). */
const COLLECTION_SIZE_TTL_MS = 60 * 1000;

/** Reads a media file's length in seconds (0 when it cannot be read). */
async function probeMediaSeconds(file) {
  try {
    const meta = await parseFile(file, { duration: true });
    return Math.round(meta?.format?.duration) || 0;
  } catch {
    return 0;
  }
}

// Friendly display titles for the on-disk collection folder keys.
const SINGALONG_COLLECTION_TITLES = {
  hymn: 'Hymns',
  primary: 'Primary Songs',
};

// Search matches titles in an in-memory index instead of building every song.
// It used to call getItem for each of the ~650 songs per search (a directory
// scan to find the YAML, the YAML, the manifest, a scan for the audio file and
// an MP3 header read for its length, per song): ~1 s alone, 8 s (its budget)
// beside the other sources, so "hymn" timed out. The index holds each song's
// collection, number and title; only the matches are built, and built songs
// are kept until the index is rebuilt. Reused this long; an older index is
// served while the next one builds. Songs added on disk show up within it.
const SEARCH_INDEX_TTL_MS = 10 * 60 * 1000;

/** A song's first line: the first line of its first stanza. */
function firstLine(verses) {
  const first = Array.isArray(verses) ? verses[0] : null;
  return String((Array.isArray(first) ? first[0] : first) ?? '');
}

/** The song with `metadata.match` saying it matched by name (title, first line or number). */
function withNameMatch(item) {
  item.metadata = { ...(item.metadata || {}), match: { kind: 'name' } };
  return item;
}

/**
 * Adapter for participatory sing-along content (hymns, primary songs).
 * Uses the 'singalong:' prefix for compound IDs.
 *
 * ID format: singalong:{collection}/{number}
 * Examples: singalong:hymn/123, singalong:primary/1
 */
/**
 * A songbook's index (index.yml beside its manifest): each song's audio file (relative to the book's media
 * folder) and length. Requests read it and never the audio; the boot warm-up reads only what it is missing.
 */
const SONG_INDEX_FILE = 'index.yml';

/** A songbook's cover, by name in its folder, before its icon.svg. */
const COVER_FILES = Object.freeze(['cover.jpg', 'cover.jpeg', 'cover.png', 'cover.webp']);

export class SingalongAdapter {
  /**
   * `getItem(id, { strict: true })` answers null only for an item whose files
   * are not there; it throws when its store cannot be read (confirmAbsent).
   */
  reportsMissing = true;

  /**
   * @param {Object} config
   * @param {string} config.dataPath - Path to data files (YAML metadata)
   * @param {string} config.mediaPath - Path to media files
   * @param {Object} [config.mediaProgressMemory] - Media progress memory instance
   */
  constructor({ dataPath, mediaPath, mediaProgressMemory, storagePaths, probeDuration, logger = null }) {
    this.dataPath = dataPath;
    this.logger = logger;
    /** collection → { at, count } */
    this._collectionSizes = new Map();
    this.mediaPath = mediaPath;
    this.mediaProgressMemory = mediaProgressMemory || null;
    this.storagePaths = storagePaths || {};
    this.probeDuration = typeof probeDuration === 'function' ? probeDuration : probeMediaSeconds;
    /** `<collection>/<number>` → seconds, read by songDurations. */
    this._songDurations = new Map();
    /** collection → Map(number → {media, seconds}): its index.yml, read once. */
    this._songIndexes = new Map();
  }

  /** A songbook's index.yml as number → {media (absolute), seconds}; empty when there is none. Read once. */
  _songIndex(collection) {
    if (this._songIndexes.has(collection)) return this._songIndexes.get(collection);
    const songs = new Map();
    try {
      const doc = loadContainedYaml(path.join(this.dataPath, collection), 'index');
      const mediaDir = path.join(this.mediaPath, collection);
      for (const [n, entry] of Object.entries(doc?.songs ?? {})) {
        const number = Number(n);
        if (!(number > 0) || !entry || typeof entry.media !== 'string') continue;
        const media = path.join(mediaDir, entry.media);
        if (!media.startsWith(mediaDir + path.sep)) continue;
        songs.set(number, { media, seconds: Number(entry.seconds) > 0 ? Number(entry.seconds) : 0 });
        if (Number(entry.seconds) > 0) this._songDurations.set(`${collection}/${number}`, Number(entry.seconds));
      }
    } catch (error) {
      this.logger?.warn?.('singalong.index.unreadable', { collection, error: String(error?.message ?? error) });
    }
    this._songIndexes.set(collection, songs);
    return songs;
  }

  /** Writes a songbook's index.yml from what is known (atomic; a failed write is logged and changes nothing). */
  _saveSongIndex(collection, songs) {
    const mediaDir = path.join(this.mediaPath, collection);
    const out = {};
    for (const number of [...songs.keys()].sort((a, b) => a - b)) {
      const { media, seconds } = songs.get(number);
      out[number] = { media: path.relative(mediaDir, media), ...(seconds > 0 ? { seconds } : {}) };
    }
    try {
      saveYamlToPathAtomic(path.join(this.dataPath, collection, SONG_INDEX_FILE), {
        note: 'Written by Dayside from the audio files: each song\'s audio and length. Rebuilt at boot when a song is missing.',
        songs: out,
      });
    } catch (error) {
      this.logger?.warn?.('singalong.index.write-failed', { collection, error: String(error?.message ?? error) });
    }
  }

  get source() {
    return 'singalong';
  }

  get contentFormat() {
    return 'singalong';
  }

  get prefixes() {
    return [{ prefix: 'singalong' }];
  }

  canResolve(id) {
    return id.startsWith('singalong:');
  }

  /**
   * Get item by local ID (without prefix)
   * @param {string} localId - e.g., "hymn/2" or "primary/custom-song"
   * @returns {Promise<Object|null>}
   */
  async getItem(id, options = {}) {
    const item = await this._readItem(id);
    if (item || !options?.strict) return item;
    await confirmAbsent(this._presencePaths(id));
    return null;
  }

  /** The data root, and the item's own YAML: by number prefix, or by name. */
  _presencePaths(id) {
    const [collection, ...rest] = id.replace(/^singalong:/, '').split('/');
    const itemId = rest.join('/');
    const collectionPath = path.join(this.dataPath, collection);
    if (/^\d+$/.test(itemId)) {
      const numbered = { dir: collectionPath, prefix: itemId, extensions: ['.yml', '.yaml'] };
      return { roots: [this.dataPath], prefixed: [numbered] };
    }
    const base = buildContainedPath(collectionPath, itemId);
    return { roots: [this.dataPath], paths: base ? [`${base}.yml`, `${base}.yaml`] : [] };
  }

  async _readItem(id) {
    // Strip source prefix if present (router passes compound ID)
    const localId = id.replace(/^singalong:/, '');
    const [collection, ...rest] = localId.split('/');
    const itemId = rest.join('/');
    const collectionPath = path.join(this.dataPath, collection);

    // A songbook itself (singalong:hymn): its page's name, cover and description.
    if (!itemId) return this._collectionItem(collection);

    // Load collection manifest if exists
    const manifest = this._loadManifest(collection);

    // Load item metadata
    let metadata;
    if (/^\d+$/.test(itemId)) {
      // Numeric ID - use prefix matching
      metadata = loadYamlByPrefix(collectionPath, itemId);
    } else {
      // Non-numeric - direct path lookup
      metadata = loadContainedYaml(collectionPath, itemId);
    }

    if (!metadata) return null;

    // The song's audio and length from the book's index.yml; a song it lacks is looked for on disk.
    const indexed = this._songIndex(collection).get(Number(metadata.number || itemId));
    const mediaFile = indexed?.media ?? this._findPreferredMedia(
      collection, manifest, metadata.number || itemId
    );

    // Duration: the YAML's, else the length read once and kept (songDurations' cache, warmed at boot),
    // else read from the media file and kept. A book queued whole read every song's audio each time:
    // 412 hymns took 27-37 s, past a screen's 10 s queue wait.
    const number = Number(metadata.number || itemId);
    const durationKey = Number.isFinite(number) && number > 0 ? `${collection}/${number}` : null;
    let duration = metadata.duration || indexed?.seconds || (durationKey ? this._songDurations.get(durationKey) : 0) || 0;
    if (!duration && mediaFile) {
      try {
        const meta = await parseFile(mediaFile, { duration: true });
        duration = parseInt(meta?.format?.duration) || 0;
        if (duration > 0 && durationKey) this._songDurations.set(durationKey, duration);
      } catch {
        // Ignore metadata parsing errors
      }
    }

    // Build response with category defaults + manifest overrides
    const style = { ...this._getDefaultStyle(), ...manifest?.style };
    const contentType = manifest?.contentType || 'stanzas';

    // What the collection says it is (its manifest's kind and terms), the song's place in
    // it, and who wrote it when the song's YAML says.
    const media = manifestMediaFacts(manifest);
    const collectionTitle = this._collectionTitle(collection);
    const relations = buildRelations({
      tree: [treeNode('parent', 'collection', { id: `singalong:${collection}`, title: collectionTitle })],
      credits: [
        credit('maker', 'Composer', typeof metadata.composer === 'string' ? metadata.composer : null),
        credit('author', 'Author', typeof metadata.lyricist === 'string' ? metadata.lyricist
          : (typeof metadata.author === 'string' ? metadata.author : null)),
      ],
    });
    const itemCount = this._collectionSize(collection);
    // Which of the book's recordings this song plays (mediaPreference): a preferred one is marked in the apps.
    const recording = this._recordingOf(collection, manifest, mediaFile);
    // The song's place in its book ("Hymn 1027"), in the book's own words: the person line every player shows.
    // Said here so no player falls back to the file's own tags (a conference recording's mp3 names the conference).
    const ordinal = Number.isFinite(number) && number > 0
      ? termsFor(media.mediaKind ?? 'songs', { override: media.mediaTerms ?? null, position: { index: number } }).ordinal
      : null;

    return new PlayableItem({
      id: `singalong:${localId}`,
      source: 'singalong',
      title: metadata.title || `${collection} ${itemId}`,
      subtitle: metadata.subtitle || `${collection} #${metadata.number || itemId}`,
      thumbnail: this._collectionThumbnail(collection),
      mediaUrl: `/api/v1/stream/singalong/${localId}`,
      mediaType: 'audio',
      duration,
      content: {
        type: contentType,
        data: metadata.verses || []
      },
      style,
      type: collection,
      storagePath: this.getStoragePath(`singalong:${collection}`),
      metadata: {
        contentFormat: 'singalong',
        collection,
        category: 'singalong',
        ...metadata,
        // Canonical number: derive from the route's numeric itemId so the
        // frontend has a stable field regardless of the YAML key name
        // (hymn_num, song_number, etc.).  Placed after spread so it can't
        // be overwritten by collection-specific YAML fields.
        number: /^\d+$/.test(itemId) ? parseInt(itemId) : (metadata.number ?? null),
        // The song's number in its book, as every list answer carries a place (`itemIndex`).
        // Hymn numbers can skip, so this is never the song's position in the list.
        ...(/^\d+$/.test(itemId) ? { itemIndex: parseInt(itemId, 10) } : {}),
        // textKind `hymn` for every songbook's song: its verses are sung along to (spec 4.1, B4).
        ...textMetadata(`singalong:${localId}`, metadata, metadata.title),
        ...media,
        ...(itemCount ? { itemCount } : {}),
        relations,
        artShape: 'square',
        artist: typeof metadata.artist === 'string' && metadata.artist ? metadata.artist : (ordinal ?? collectionTitle),
        album: typeof metadata.album === 'string' && metadata.album ? metadata.album : collectionTitle,
        // The book is the song's library too: what a household shows beside a library is keyed by this title.
        librarySectionTitle: collectionTitle,
        // The book's own id, so a player's album line opens the book (singalong:<book>), never a search on its name.
        ...(typeof metadata.album === 'string' && metadata.album ? {} : { albumId: collection }),
        ...(recording ? { recording } : {}),
      }
    });
  }

  /**
   * Which recording a song resolved to, from the file chosen (by _findPreferredMedia or the book's index.yml,
   * which keeps what it chose): `preferred` when it came from a folder ranked before the book's last (its default),
   * else `default`, with the folder and the manifest's label for it (`mediaPreference.labels`). Null when the book
   * ranks no folders (nothing was chosen) or no file was found.
   * @returns {{choice: 'preferred'|'default', folder: string, label: string|null}|null}
   */
  _recordingOf(collection, manifest, mediaFile) {
    const subdirs = manifest?.mediaPreference?.subdirs;
    if (!mediaFile || !Array.isArray(subdirs) || subdirs.length < 2) return null;
    const rel = path.relative(path.join(this.mediaPath, collection), mediaFile).split(path.sep);
    const folder = rel.length > 1 ? rel[0] : '';
    const rank = subdirs.map((d) => d ?? '').indexOf(folder);
    if (rank < 0) return null;
    const labels = manifest.mediaPreference.labels;
    const label = labels && typeof labels[folder] === 'string' && labels[folder].trim() ? labels[folder].trim() : null;
    return { choice: rank < subdirs.length - 1 ? 'preferred' : 'default', folder, label };
  }

  /** A collection's display title ("Hymns", "Primary Songs", else the folder in Title Case). */
  _collectionTitle(name) {
    return SINGALONG_COLLECTION_TITLES[name] ?? (name.charAt(0).toUpperCase() + name.slice(1));
  }

  /** How many songs a collection holds (numbered YAML files), reused briefly. */
  _collectionSize(collection) {
    const kept = this._collectionSizes.get(collection);
    if (kept && Date.now() - kept.at < COLLECTION_SIZE_TTL_MS) return kept.count;
    const count = listYamlFiles(path.join(this.dataPath, collection)).filter((f) => /^0*\d+/.test(f)).length;
    this._collectionSizes.set(collection, { at: Date.now(), count });
    return count;
  }

  /**
   * A songbook as an item: its title, cover, song count and its manifest's `description` as the
   * summary its page shows under the cover. Null for a name that is not a book here.
   */
  _collectionItem(collection) {
    if (!/^[\w-]+$/.test(collection || '') || !dirExists(path.join(this.dataPath, collection))) return null;
    const manifest = this._loadManifest(collection);
    const summary = typeof manifest?.description === 'string' ? manifest.description.trim() : '';
    const childCount = this._collectionSize(collection);
    return {
      id: `singalong:${collection}`,
      source: 'singalong',
      category: 'singalong',
      title: this._collectionTitle(collection),
      thumbnail: this._collectionThumbnail(collection),
      itemType: 'container',
      metadata: { ...this.collectionMedia(collection), ...(summary ? { summary } : {}), childCount },
    };
  }

  /** The media facts of a collection container: its manifest's kind and terms. */
  collectionMedia(collection) {
    return { ...manifestMediaFacts(this._loadManifest(collection)), artShape: 'square' };
  }

  /**
   * The startup check: each collection manifest's `kind` and `terms`, logged once
   * (`content.manifest.invalid`, with the file and value) when one is not valid.
   * @returns {number} problems logged
   */
  checkManifests() {
    const manifests = listDirs(this.dataPath).map((collection) => ({
      file: path.join(this.dataPath, collection, 'manifest.yml'),
      manifest: this._loadManifest(collection),
    }));
    return reportManifestProblems(manifests, this.logger);
  }

  /**
   * Load collection manifest
   * @param {string} collection - Collection name
   * @returns {Object|null}
   * @private
   */
  _loadManifest(collection) {
    try {
      return loadContainedYaml(path.join(this.dataPath, collection), 'manifest');
    } catch {
      return null;
    }
  }

  /**
   * Find media file using manifest-driven subdirectory preference.
   *
   * When the manifest defines `mediaPreference.subdirs`, the adapter iterates
   * each entry in order, calling `findMediaFileByPrefix()` on:
   *   - `{mediaPath}/{collection}/{subdir}` for non-empty entries
   *   - `{mediaPath}/{collection}` for empty-string entries (collection root)
   *
   * Returns the first match, or null if none found.
   * Falls back to searching only the collection root when no preference is set.
   *
   * @param {string} collection - Collection name (e.g., 'hymn', 'primary')
   * @param {Object|null} manifest - Loaded manifest (may be null)
   * @param {string|number} prefix - Numeric prefix to match media files
   * @returns {string|null} Full path to media file, or null
   * @private
   */
  _findPreferredMedia(collection, manifest, prefix) {
    const collectionMediaDir = path.join(this.mediaPath, collection);
    const subdirs = manifest?.mediaPreference?.subdirs;

    if (!subdirs || !Array.isArray(subdirs) || subdirs.length === 0) {
      // No preference configured - search collection root only
      return findMediaFileByPrefix(collectionMediaDir, prefix);
    }

    // Search each configured subdirectory in order
    for (const subdir of subdirs) {
      const searchDir = subdir
        ? path.join(collectionMediaDir, subdir)
        : collectionMediaDir;
      const found = findMediaFileByPrefix(searchDir, prefix);
      if (found) return found;
    }

    return null;
  }

  /**
   * Resolve collection icon path on disk.
   * Checks manifest `icon` field first, then the cover (`cover.jpg`), then convention `icon.svg`.
   * @param {string} collection - Collection name (e.g., 'hymn')
   * @returns {string|null} Absolute file path or null
   */
  resolveCollectionIcon(collection) {
    const collectionPath = path.join(this.dataPath, collection);
    const manifest = this._loadManifest(collection);
    if (manifest?.icon) {
      const explicit = path.join(collectionPath, manifest.icon);
      if (fileExists(explicit)) return explicit;
    }
    // A songbook's own cover (cover.jpg in its folder) is its picture: the album cover over its songs.
    for (const name of COVER_FILES) {
      const cover = path.join(collectionPath, name);
      if (fileExists(cover)) return cover;
    }
    const convention = path.join(collectionPath, 'icon.svg');
    if (fileExists(convention)) return convention;
    return null;
  }

  /**
   * Build a thumbnail URL for a collection if an icon exists.
   * @param {string} collection - Collection name
   * @returns {string|null}
   * @private
   */
  _collectionThumbnail(collection) {
    const icon = this.resolveCollectionIcon(collection);
    return icon ? `/api/v1/local-content/collection-icon/singalong/${collection}` : null;
  }

  /**
   * Get default style for singalong content
   * @returns {Object}
   * @private
   */
  _getDefaultStyle() {
    return {
      fontFamily: 'serif',
      fontSize: '1.4rem',
      textAlign: 'center'
    };
  }

  /**
   * List collections or items in a collection
   * @param {string} localId - Empty for collections, or collection name for items.
   *   Accepts compound IDs too (routers pass "singalong:" / "singalong:hymn").
   * @returns {Promise<Object>}
   */
  async getList(localId) {
    // Strip source prefix if present (list router passes compound IDs, so a
    // root browse arrives as "singalong:" — without stripping it we'd look
    // for a collection literally named "singalong:" and return nothing)
    localId = (localId || '').replace(/^singalong:/, '');
    if (!localId) {
      // List all collections
      const collections = listDirs(this.dataPath);
      return {
        id: 'singalong:',
        source: 'singalong',
        category: 'singalong',
        itemType: 'container',
        items: collections.map(name => ({
          id: `singalong:${name}`,
          source: 'singalong',
          // Folder keys are lowercase ("hymn", "primary") — present them as
          // pluralized Title Case ("Hymns", "Primary Songs" via the map).
          title: this._collectionTitle(name),
          thumbnail: this._collectionThumbnail(name),
          itemType: 'container',
          metadata: this.collectionMedia(name),
        }))
      };
    }

    const [collection, ...rest] = localId.split('/');
    const subPath = rest.join('/');

    if (!subPath) {
      // List items in collection
      const collectionPath = path.join(this.dataPath, collection);
      const files = listYamlFiles(collectionPath);

      const items = [];
      for (const file of files) {
        const match = file.match(/^0*(\d+)/);
        if (match) {
          const item = await this.getItem(`${collection}/${match[1]}`);
          if (item) items.push(item);
        }
      }

      return {
        id: `singalong:${collection}`,
        source: 'singalong',
        category: 'singalong',
        collection,
        itemType: 'container',
        title: this._collectionTitle(collection),
        metadata: this.collectionMedia(collection),
        items
      };
    }

    // Subfolder listing - return the item
    return this.getItem(localId);
  }

  /**
   * Resolve playable items from a local ID
   * @param {string} localId - Item or collection ID
   * @returns {Promise<Array>}
   */
  async resolvePlayables(localId) {
    const item = await this.getItem(localId);
    // A songbook (singalong:hymn) is a container: its songs play, never the book itself (a hymn
    // moved to a screen as "the hymnbook from hymn 19" loaded the book as one item, owner 2026-12-16).
    if (item && item.itemType !== 'container') return [item];

    const list = await this.getList(localId);
    return list?.items || [];
  }

  /**
   * Get storage path for watch state persistence
   * @returns {string}
   */
  getStoragePath(id) {
    if (id) {
      const localId = id.replace(/^singalong:/, '');
      const collection = localId.split('/')[0];
      if (this.storagePaths[collection]) return this.storagePaths[collection];
    }
    return 'singalong';
  }

  /**
   * Search capabilities for ContentQueryService
   */
  getSearchCapabilities() {
    return {
      canonical: ['text'],
      specific: ['collection']
    };
  }

  /**
   * Search singalong content by text (spec 10.4). Every collection (hymns, Primary
   * songs, sacred) unless the query narrows it with `singalong.collection` (the phone
   * sends `hymn`: the owner left Primary and sacred songs out of the phone's search;
   * the `primary:` / `hymn:` prefix aliases send theirs) or `collection`. A song matches by title,
   * by its first line, or by number when the whole query is the number ("5", "hymn 5");
   * a number is never matched inside a longer one. Titles and lines match by whole
   * words, the last perhaps typed in part (nameMatches; "&" as "and", apostrophes dropped). Every result carries `metadata.match = {kind:
   * 'name'}`. Empty text lists the collection, as before.
   * @param {Object} query - Search query
   * @param {string} query.text - Text to search for
   * @param {string} [query['singalong.collection']] - Limit to one collection
   * @param {string} [query.collection] - Limit to one collection (older form)
   * @param {number} [query.take] - Limit results
   * @returns {Promise<{items: Array, total: number}>}
   */
  async search(query) {
    const { text, take = 50 } = query;
    const numberQuery = /^(hymn\s+)?(\d+)$/i.exec(String(text || '').trim());
    // "hymn 5" names the hymn collection; a bare "5" is number 5 wherever it is.
    const collection = query['singalong.collection'] || query.collection || (numberQuery?.[1] ? 'hymn' : null);
    const tokens = foldWords(text);
    const wanted = numberQuery ? String(Number(numberQuery[2])) : null;
    const items = [];

    const index = await this._searchIndex();
    for (const entry of index.entries) {
      if (collection && entry.collection !== collection) continue;
      const matched = !tokens.length
        || (wanted != null ? String(Number(entry.number)) === wanted
          : (nameMatches(entry.titleWords, tokens) || nameMatches(entry.firstLineWords, tokens)));
      if (!matched) continue;

      const item = await this._indexedItem(index, entry);
      if (!item) continue;
      items.push(withNameMatch(item));
      if (items.length >= take) break;
    }

    return { items, total: items.length };
  }

  /**
   * Build the search index ahead of the first search (called once at boot).
   * @returns {Promise<{entries: number}>}
   */
  async prepareSearch() {
    const index = await this._searchIndex();
    return { entries: index.entries.length };
  }

  /**
   * A collection's songs for browsing (the text: source, spec 8.2): id, number and
   * title from the search index, in number order. No song is built.
   * @param {string} collection - e.g. "hymn"
   * @returns {Promise<Array<{id: string, number: number, title: string}>>}
   */
  async songEntries(collection) {
    const index = await this._searchIndex();
    return index.entries
      .filter(entry => entry.collection === collection)
      .map(entry => ({ id: `singalong:${collection}/${Number(entry.number)}`, number: Number(entry.number), title: entry.title }))
      .sort((a, b) => a.number - b.number);
  }

  /**
   * Reads the length of every song of a collection from its audio, four at a time and
   * yielding between songs, and keeps it (the text: source's boot warm-up; never on a
   * request). A song whose audio is not found, or whose length could not be read, is
   * left unread, so a later call reads it.
   * @param {string} collection - e.g. "hymn"
   * @param {{limit?: number}} [options]
   * @returns {Promise<Map<string, number>>} `<collection>/<number>` → seconds, for the songs read
   */
  async songDurations(collection, { limit = 4 } = {}) {
    const manifest = this._loadManifest(collection);
    const songs = await this.songEntries(collection);
    const index = this._songIndex(collection);
    const read = new Map();
    let changed = false;
    await mapBounded(songs, async (song) => {
      const key = `${collection}/${song.number}`;
      const known = index.get(song.number);
      // The index answers while its audio file is still there: no audio is opened.
      if (known && known.seconds > 0 && fileExists(known.media)) {
        this._songDurations.set(key, known.seconds);
        read.set(key, known.seconds);
        return;
      }
      const file = this._findPreferredMedia(collection, manifest, song.number);
      if (!file) {
        if (known) { index.delete(song.number); changed = true; }
        return;
      }
      const seconds = await this.probeDuration(file);
      index.set(song.number, { media: file, seconds: seconds > 0 ? seconds : 0 });
      changed = true;
      // A probe that read nothing is not kept as a length: the next warm-up reads it again.
      if (!(seconds > 0)) return;
      this._songDurations.set(key, seconds);
      read.set(key, seconds);
    }, { limit });
    if (changed) this._saveSongIndex(collection, index);
    return read;
  }

  /**
   * A collection's songs as loaders for the words-in-the-text index (TextSearchIndex,
   * spec 10.5), in number order, by canonical id (`singalong:hymn/<n>`). `load()` reads
   * the song's YAML asynchronously and answers its stanza blocks.
   * @param {string} collection - e.g. "hymn"
   * @returns {Promise<Array<{id: string, kind: string, load: () => Promise<Array>}>>}
   */
  async textDocuments(collection) {
    const index = await this._searchIndex();
    const kind = collection === 'hymn' ? 'hymn' : collection;
    return index.entries
      .filter(entry => entry.collection === collection && entry.file)
      .sort((a, b) => Number(a.number) - Number(b.number))
      .map(entry => ({
        id: `singalong:${collection}/${Number(entry.number)}`,
        kind,
        load: async () => {
          const data = await loadYamlFromPathAsync(path.join(this.dataPath, collection, entry.file));
          return stanzaBlocks(data?.verses);
        },
      }));
  }

  /**
   * The collection folder's signature (changes when a song is added, removed or
   * renamed), or '' when it is not there.
   * @param {string} collection
   * @returns {string}
   */
  textSourcesSignature(collection) {
    const clean = String(collection || '');
    if (!clean || clean.startsWith('.') || clean.includes('/')) return '';
    return fileSignature(path.join(this.dataPath, clean)) || '';
  }

  /**
   * Whether a collection folder (hymn, primary) is in the data tree.
   * @param {string} collection
   * @returns {boolean}
   */
  hasCollection(collection) {
    const clean = String(collection || '');
    if (!clean || clean.startsWith('.') || clean.includes('/')) return false;
    return dirExists(path.join(this.dataPath, clean));
  }

  /**
   * A song's length as songDurations read it, or null. Reads nothing.
   * @param {string} collection
   * @param {number|string} number
   * @returns {number|null}
   */
  songDuration(collection, number) {
    return this._songDurations.get(`${collection}/${Number(number)}`) ?? null;
  }

  /**
   * The search index (see SEARCH_INDEX_TTL_MS). One build at a time, shared by
   * every caller; a stale index is served while its replacement builds.
   * @returns {Promise<{entries: Array<{collection: string, number: string, title: string, titleLower: string}>, items: Map}>}
   * @private
   */
  _searchIndex() {
    const state = this._searchIndexState ?? {};
    if (state.index && Date.now() - state.builtAt < SEARCH_INDEX_TTL_MS) {
      return Promise.resolve(state.index);
    }
    if (!state.building) {
      const building = this._buildSearchIndex().then((index) => {
        this._searchIndexState = { index, builtAt: Date.now(), building: null };
        return index;
      }, (error) => {
        this._searchIndexState = { ...this._searchIndexState, building: null };
        throw error;
      });
      this._searchIndexState = { ...state, building };
      return state.index ? Promise.resolve(state.index) : building;
    }
    return state.index ? Promise.resolve(state.index) : state.building;
  }

  /** @private */
  async _buildSearchIndex() {
    const entries = [];
    for (const coll of listDirs(this.dataPath)) {
      const collectionPath = path.join(this.dataPath, coll);
      if (!dirExists(collectionPath)) continue;
      const songs = [];
      for (const file of listYamlFiles(collectionPath, { stripExtension: false })) {
        const match = file.match(/^0*(\d+)/);
        if (!match) continue;
        songs.push({ file, number: match[1] });
      }
      const metadata = await Promise.all(songs.map(({ file }) =>
        loadYamlFromPathAsync(path.join(collectionPath, file))
      ));
      songs.forEach(({ number }, i) => {
        const title = metadata[i]?.title || `${coll} ${number}`;
        entries.push({
          collection: coll,
          number,
          file: songs[i].file,
          title: String(title),
          titleLower: String(title).toLowerCase(),
          titleWords: foldWords(title),
          firstLineWords: foldWords(firstLine(metadata[i]?.verses)),
        });
      });
    }
    return { entries, items: new Map() };
  }

  /**
   * A matched song, built once per index.
   * @private
   */
  async _indexedItem(index, entry) {
    const key = `${entry.collection}/${entry.number}`;
    if (!index.items.has(key)) {
      index.items.set(key, this.getItem(key).catch(() => null));
    }
    return index.items.get(key);
  }

  // ---------------------------------------------------------------------------
  // Sibling resolution (ISiblingsCapable)
  // ---------------------------------------------------------------------------

  /**
   * Resolve siblings for singalong items.
   * Singalong items belong to collections (hymn, primary).
   * Siblings are all items in the same collection.
   *
   * @param {string} compoundId - e.g., "singalong:hymn/123", "hymn/123"
   * @returns {Promise<{parent: Object|null, items: Array}|null>}
   */
  async resolveSiblings(compoundId) {
    const localId = compoundId.replace(/^singalong:/, '');
    if (!localId) return null;

    // Extract collection from ID path: "hymn/123" → "hymn"
    const [collection] = localId.split('/');
    if (!collection) return null;

    const listResult = await this.getList(collection);
    const items = Array.isArray(listResult)
      ? listResult
      : (listResult?.items || listResult?.children || []);

    const titleized = collection.charAt(0).toUpperCase() + collection.slice(1);
    const parent = {
      id: `singalong:${collection}`,
      title: `${titleized}s`,
      source: 'singalong',
      thumbnail: items[0]?.thumbnail || null,
      parentId: null,
      libraryId: null
    };

    return { parent, items };
  }
}

export default SingalongAdapter;