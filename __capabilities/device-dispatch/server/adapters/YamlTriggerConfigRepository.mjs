/**
 * YAML-backed trigger config repository. Public adapter entry — bootstrap
 * calls this. Owns the I/O boundary for both reads (boot-time config load,
 * plus the tag re-read on an unknown tap) and writes (note mutations to
 * bindings/nfc.yml).
 *
 * Layer: ADAPTER (1_adapters/trigger). The dependency-injected `loadFile`
 * and `saveFile` helpers handle YAML I/O (provided by app.mjs); this class
 * only knows the file-path layout and serialization concerns.
 *
 * Spec/status split: curated config (sources, bindings, responses,
 * endpoints) is written here; machine-observed state (first/last-seen scan
 * timestamps) is delegated to the injected `observedStore`
 * (YamlObservedStateStore) which owns triggers/nfc.observed.yml.
 * This class never writes observed state into config.
 *
 * Writes are serialized through a Promise-chain mutex so two concurrent
 * scans of different unknown tags can't lose writes to each other.
 *
 * Trigger config lives under ONE root, `triggers/` (see TRIGGER_ROOT below).
 * Reads and writes both use it; there is no per-file fallback.
 *
 * @module adapters/trigger/YamlTriggerConfigRepository
 */

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { buildTriggerRegistry } from "./parsers/buildTriggerRegistry.mjs";
import { serializeNfcTags } from "./parsers/nfcTagsSerializer.mjs";
import { canonicalizeNfcUid } from "../domain/nfcUid.mjs";
import { normalizeNfcAction } from "../domain/NfcAssignment.mjs";
import { isContentKey } from "../domain/services/NfcResolver.mjs";
import { ValidationError } from '#domains/core/errors/ValidationError.mjs';

/**
 * The ONE trigger root. Phase E deleted the retiring `config/triggers/` root
 * along with the rest of `household/config/`.
 *
 * Every read AND every write uses this root; there is deliberately no per-file
 * fallback anywhere in this class, and there never was one across roots either.
 * Why that mattered while two roots existed: a read that fell back while writes
 * always targeted the new root loses data. Trace it — legacy holds
 * bindings/nfc/{books,cards}.yml, grouped is empty, a read falls back and loads
 * both, one note edit flushes ONLY the books subset to the GROUPED root, and
 * next boot the grouped directory wins outright so every cards.yml tag silently
 * disappears. Migration was therefore an atomic move of all files at once. Keep
 * that property if a second root is ever introduced again.
 */
const TRIGGER_ROOT = 'triggers';

const pathsFor = (root) => ({
  sources: `${root}/sources`,
  bindingsNfc: `${root}/bindings/nfc`,
  responses: `${root}/responses`,
  endpoints: `${root}/endpoints`,
  phone: `${root}/phone`,
});

/** Where a tag with no declared home lands. */
const DEFAULT_TAG_FILE = 'unsorted.yml';
/** Where a tag the phone maps to content lands when it has no file of its own yet. */
const CONTENT_TAG_FILE = 'books.yml';
/** What a phone tap fires: a sticker is never edited as content. */
const STICKER_TAG_FILE = 'stickers.yml';

const adminError = (code, message) => Object.assign(new Error(message), { code });
const staleBindings = () => adminError('STALE_REVISION', 'NFC bindings changed. Reload the registry before retrying.');
const unreadableBindings = () => adminError('NFC_BINDINGS_UNREADABLE', 'Repair or restore the NFC bindings and reload before retrying.');
const isMapping = value => Object.prototype.toString.call(value) === '[object Object]';
const groupName = file => file?.replace(/\.yaml$/i, '.yml');

function rawKey(document, uid) {
  const keys = Object.keys(document).filter(key => canonicalizeNfcUid(key) === uid);
  if (keys.length > 1) throw unreadableBindings();
  return keys[0] ?? uid;
}

/** Explicit content wins over shorthand, matching NfcResolver. */
function contentOf(global) {
  if (global.content) {
    if (typeof global.content !== 'string' || !global.content.trim()) return null;
    const contentId = global.content.trim();
    return { key: 'content', value: contentId, contentId };
  }
  for (const [key, value] of Object.entries(global || {})) {
    if (!isContentKey(key, global.action) || ['shuffle', 'path'].includes(key)) continue;
    if (typeof value === 'number' || (typeof value === 'string' && value.trim())) {
      return { key, value, contentId: `${key}:${value}` };
    }
  }
  return null;
}

export class YamlTriggerConfigRepository {
  #saveFile;
  #loadForUpdate;
  // Unfiltered snapshots include rows the dispatch parser skipped.
  #documents = new Map();
  #unwritable = new Set();
  #observedStore;
  #registry = null;
  #writeChain = Promise.resolve();
  // canonical uid -> the grouped file it came from ('books.yml'), or null when
  // the registry is a single legacy file. Drives round-trip writes.
  #tagSource = new Map();
  #tagFileMode = 'single';
  // uids found in the inbox that a curated file already owns. Collected during
  // load, cleared by sweepInbox().
  #promotedFromInbox = new Set();
  // The ONE root, and the paths derived from it. Both reads and writes go
  // through these.
  #root = TRIGGER_ROOT;
  #paths = pathsFor(TRIGGER_ROOT);
  // The readers loadRegistry was given, kept for refreshNfcTags().
  #reader = null;

  constructor({ saveFile, observedStore, loadForUpdate } = {}) {
    this.#saveFile = typeof saveFile === 'function' ? saveFile : null;
    this.#loadForUpdate = loadForUpdate;
    this.#observedStore = observedStore || null;
  }

  /**
   * Load all per-modality YAML blobs and assemble the unified trigger registry.
   * Stores the registry internally so write methods can mutate it.
   *
   * @returns {Object} unified registry: { nfc: { locations, tags }, state: { locations }, responses, endpoints }
   * @throws {ValidationError} if any YAML is malformed.
   */
  loadRegistry({ loadFile, listDir = null, onSkip = null, onWarn = null }) {
    const { registry, nfc } = this.#readRegistry({ loadFile, listDir, onSkip, onWarn });
    this.#commitNfcBindings(nfc, registry.nfc.tags);
    this.#registry = registry;
    this.#reader = { loadFile, listDir, onSkip };
    return this.#registry;
  }

  /**
   * Re-read the trigger files and fold any tag bindings into the LIVE registry,
   * in place — the dispatch service holds this same object, so a tag named after
   * boot resolves on its next tap instead of waiting for a restart.
   *
   * Called on a miss, so a failure here must never cost a tag that already
   * works. Two rules keep it that way:
   *   - A read or parse that throws changes nothing. The caller logs it and the
   *     tap falls through to the ordinary unknown-tag path.
   *   - It adds and updates, never removes. A file Dropbox is halfway through
   *     syncing can read as missing without throwing; treating that as "every
   *     book was deleted" would unregister the house. Removing a tag still takes
   *     a restart.
   *
   * Runs on the write queue so it cannot interleave with a note write.
   *
   * @returns {Promise<{added: string[], updated: number}>}
   */
  refreshNfcTags() {
    return this.#enqueue(() => {
      if (!this.#registry || !this.#reader) {
        throw new Error('YamlTriggerConfigRepository: registry not loaded — call loadRegistry first');
      }
      const { registry: fresh, nfc } = this.#readRegistry(this.#reader);
      // A temporary listing failure also looks like an empty single-file
      // install. Keep the grouped layout until an explicit reload.
      if (this.#tagFileMode === 'dir' && nfc.mode === 'single') return { added: [], updated: 0 };
      const live = this.#registry.nfc.tags;
      this.#commitNfcBindings(nfc, fresh.nfc.tags);
      const added = [];
      let updated = 0;
      // A tag kept solely for dispatch must never be written back by a later edit.
      for (const uid of Object.keys(live)) {
        if (!Object.hasOwn(fresh.nfc.tags, uid)) this.#unwritable.add(uid);
      }
      for (const [uid, entry] of Object.entries(fresh.nfc.tags)) {
        if (live[uid]) updated += 1; else added.push(uid);
        live[uid] = entry;
      }
      return { added, updated };
    });
  }

  /** Read and parse every trigger file. Pure with respect to this instance. */
  #readRegistry({ loadFile, listDir = null, onSkip = null, onWarn = null }) {
    const nfc = this.#loadNfcBindings({ loadFile, listDir });
    const blobs = {
      sources: loadFile(this.#paths.sources),
      bindingsNfc: nfc.merged,
      responses: loadFile(this.#paths.responses),
      endpoints: loadFile(this.#paths.endpoints),
      phone: loadFile(this.#paths.phone),
    };
    return { registry: buildTriggerRegistry(blobs, { onSkip, onWarn }), nfc };
  }

  #commitNfcBindings({ mode, tagSource, promoted, documents }, parsedTags) {
    this.#tagFileMode = mode;
    this.#tagSource = tagSource;
    this.#promotedFromInbox = promoted;
    this.#documents = structuredClone(documents);
    this.#unwritable = new Set([...tagSource.keys()].filter(uid => !Object.hasOwn(parsedTags, uid)));
    // Only a note and scan timestamp constitute an automatically removable
    // inbox stub. A second assignment needs manual reconciliation.
    for (const [key, row] of Object.entries(documents.get(this.#groupFile(DEFAULT_TAG_FILE)) ?? {})) {
      const uid = canonicalizeNfcUid(key);
      if (promoted.has(uid) && (!isMapping(row) || Object.keys(row).some(field => !['note', 'scanned_at'].includes(field)))) {
        this.#unwritable.add(uid);
      }
    }
  }

  #groupFile(name) {
    const alternate = name.replace(/\.yml$/, '.yaml');
    return this.#documents.has(alternate) ? alternate : name;
  }

  /** The root this registry was loaded from (and writes back to). */
  get root() { return this.#root; }

  /**
   * NFC bindings live EITHER as one `bindings/nfc.yml` or as a directory of
   * grouped files (`bindings/nfc/books.yml`, `cards.yml`, …). Grouping exists
   * because one monolith mixes unrelated things — audiobooks and personal
   * identity cards — and makes every edit a merge risk.
   *
   * Both forms present is a HARD ERROR, not a merge. This household already lost
   * an afternoon to two plausible-looking tag files diverging (62 entries in a
   * stale path, 58 in the live one) with nothing to say which was authoritative.
   * Refusing to boot is the cheap version of that lesson.
   *
   * {@link DEFAULT_TAG_FILE} is the ONE exception, because it is not a peer of
   * the curated files — it is the inbox they are curated OUT OF. The app writes
   * a stub there itself on first sight of an unknown tag; a human then pastes
   * the real entry into books.yml or cards.yml. That workflow PRODUCES a
   * duplicate every single time, so treating it as ambiguity meant the routine
   * act of naming a book took the whole tag registry down until someone noticed
   * and hand-edited the inbox. (It did: a book named at 17:51 left every NFC tag
   * in the house unregistered from the next boot until 17:59.)
   *
   * So a uid in both the inbox and a curated file is not ambiguous at all — the
   * curated entry wins, and the stub is DELETED from the inbox on the spot.
   * Ambiguity between two CURATED files is still a hard error: there, nothing
   * says which the author meant.
   *
   * Remembers which file each uid came from so a later note write goes back to
   * that file instead of collapsing every group into one.
   *
   * Touches no instance state: it returns what it found, and the caller commits
   * it. A throw halfway through a re-read must leave the live bookkeeping alone.
   */
  #loadNfcBindings({ loadFile, listDir }) {
    const dirPath = this.#paths.bindingsNfc;
    const files = listDir?.(dirPath) || [];
    const single = loadFile(this.#paths.bindingsNfc);
    const documents = new Map([[null, single ?? null]]);

    if (files.length && single && Object.keys(single).length) {
      throw new ValidationError(
        `NFC bindings exist BOTH as ${this.#paths.bindingsNfc}.yml and as files in ${dirPath}/ `
        + `(${files.join(', ')}). Move the single file's entries into the directory and delete it — `
        + 'two sources of truth for one tag registry is how a card silently resolves to the wrong thing.',
        { code: 'NFC_BINDINGS_AMBIGUOUS', files }
      );
    }

    const tagSource = new Map();
    const promoted = new Set();

    // Legacy single-file mode: everything belongs to that one file.
    if (!files.length) {
      for (const rawUid of Object.keys(single || {})) {
        tagSource.set(canonicalizeNfcUid(rawUid), null); // null => the single file
      }
      return { mode: 'single', merged: single, tagSource, promoted, documents };
    }

    const merged = {};
    // Read the curated files FIRST and the inbox last, so "already curated" is
    // always a fact by the time an inbox stub is considered — independent of
    // readdir order, which is what made the old rule depend on the filesystem.
    const curated = files.filter((f) => groupName(f) !== DEFAULT_TAG_FILE);
    const inbox = files.filter((f) => groupName(f) === DEFAULT_TAG_FILE);

    for (const file of [...curated, ...inbox]) {
      const blob = loadFile(`${dirPath}/${file.replace(/\.ya?ml$/i, '')}`);
      documents.set(file, blob ?? null);
      for (const [rawUid, entry] of Object.entries(blob || {})) {
        const uid = canonicalizeNfcUid(rawUid);
        const prior = tagSource.get(uid);

        if (prior !== undefined) {
          // The inbox never wins and never argues: the curated entry stands and
          // the stub is swept up below.
          if (groupName(file) === DEFAULT_TAG_FILE) {
            promoted.add(uid);
            continue;
          }
          // A curated file colliding with the inbox read earlier is impossible
          // (the inbox is read last), so this is curated-vs-curated: genuine
          // ambiguity, and nothing here can say which the author meant. Name
          // both files so the fix is obvious.
          throw new ValidationError(
            `tag "${rawUid}" appears in both ${dirPath}/${prior} and ${dirPath}/${file}`,
            { code: 'DUPLICATE_TAG_ACROSS_FILES', field: rawUid, files: [prior, file] }
          );
        }
        tagSource.set(uid, file);
        merged[rawUid] = entry;
      }
    }
    return { mode: 'dir', merged, tagSource, promoted, documents };
  }

  /**
   * Rewrite the inbox without the stubs that have since been curated elsewhere.
   *
   * Called after a successful load, never during one: a read must not depend on
   * a write having succeeded, and a read-only deployment (no `saveFile`) has to
   * keep booting. The registry in memory is already correct either way — this
   * only stops the same stubs being re-swept on every boot, and keeps the inbox
   * meaning what it says: tags nobody has named yet.
   *
   * @returns {Promise<{swept: string[]}>} the uids removed from the inbox.
   */
  sweepInbox() {
    return this.#enqueue(async () => {
      const swept = [...this.#promotedFromInbox];
      if (!swept.length || !this.#saveFile || this.#tagFileMode !== 'dir') return { swept: [] };
      const inbox = this.#groupFile(DEFAULT_TAG_FILE);
      const keep = { ...this.#documents.get(inbox) };
      for (const uid of swept) {
        if (this.#unwritable.has(uid)) throw unreadableBindings();
        delete keep[rawKey(keep, uid)];
      }
      await this.#persist(new Map([[inbox, keep]]));
      this.#promotedFromInbox.clear();
      return { swept };
    });
  }

  /**
   * Record an observed NFC scan in the machine-written history store.
   * Never writes to config — delegates entirely to the injected
   * observedStore. No-op (created: false) if no observedStore is configured.
   *
   * @param {string} uid lowercased tag UID
   * @param {string} scannedAt formatted timestamp string
   * @returns {Promise<{created: boolean}>} created = first sighting of this uid
   */
  recordObserved(uid, scannedAt) {
    if (!this.#observedStore) return Promise.resolve({ created: false });
    const key = canonicalizeNfcUid(uid);
    const firstSight = !this.#observedStore.has(key);
    return Promise.resolve(this.#observedStore.record(key, scannedAt)).then(() => ({ created: firstSight }));
  }

  /**
   * Set/overwrite the note on a tag. Idempotent upsert — creates the
   * bindings entry if missing. The note is curated config (written to
   * bindings/nfc.yml); the scan timestamp is observed state (delegated to
   * the observedStore for history).
   *
   * @param {string} uid lowercased tag UID
   * @param {string} note the user-supplied freeform name
   * @param {string} scannedAtIfNew timestamp to record in history
   * @returns {Promise<{created: boolean, observationErrorCode?: string}>} created = binding newly created
   */
  setNfcNote(uid, note, scannedAtIfNew) {
    return this.#enqueue(async () => {
      this.#assertReady();
      const tags = this.#registry.nfc.tags;
      const key = canonicalizeNfcUid(uid);
      if (!key || ['constructor', 'prototype', '__proto__'].includes(key)) throw adminError('BAD_UID', 'invalid UID');
      const created = !Object.hasOwn(tags, key);
      const prior = tags[key] ?? { overrides: {} };
      const entry = { ...prior, global: { ...prior.global, note } };
      const file = this.#tagSource.get(key) ?? (this.#tagFileMode === 'dir' ? this.#groupFile(DEFAULT_TAG_FILE) : null);
      await this.#replace(key, entry, file, { noteOnly: true });
      // The note is already on disk. Report a history error separately so
      // the caller can acknowledge the note without retrying the save.
      if (this.#observedStore) {
        try { await this.#observedStore.record(key, scannedAtIfNew); }
        catch (error) { return { created, observationErrorCode: error?.code || 'OBSERVATION_FAILED' }; }
      }
      return { created };
    });
  }

  /**
   * What kind of tag is this uid, for the phone's tag admin.
   *   sticker  — bound in stickers.yml with an action the phone editor does not know
   *   action   — a supported playback, HA, page, clear or script trigger
   *   content  — it names something to play
   *   unmapped — the registry has no content for it (unknown, an inbox stub, or a note alone)
   *
   * @returns {{known: boolean, kind: 'sticker'|'content'|'unmapped', file: string|null, note: string|null, content: {key, value, contentId}|null}}
   */
  describeNfcTag(uid) {
    const key = canonicalizeNfcUid(uid);
    const entry = key && this.#registry?.nfc?.tags && Object.hasOwn(this.#registry.nfc.tags, key)
      ? this.#registry.nfc.tags[key] : null;
    if (!entry) return { known: false, kind: 'unmapped', file: null, note: null, content: null, editable: true };
    const file = this.#tagSource.get(key) ?? null;
    const global = entry.global;
    const note = global.note?.trim?.() || null;
    const content = contentOf(global);
    let action = null;
    if (global.phone_action === true) {
      try { action = normalizeNfcAction({ ...global, contentId: content?.contentId }); } catch { /* protected */ }
    }
    const personId = global.school_learner == null ? null : String(global.school_learner).trim();
    const overrides = Object.values(entry.overrides);
    const fixedAction = global.target || global.phone_action || global.scene || global.service || global.endpoint
      || (global.action && (!content || !['play', 'queue', 'play-next'].includes(global.action)));
    const readerOnly = !content && overrides.length > 0;
    const kind = personId ? 'person' : action ? 'action'
      : groupName(file) === STICKER_TAG_FILE || fixedAction || readerOnly ? 'sticker'
      : content ? 'content' : 'unmapped';

    // Permit only fields whose semantics are understood by the editor. A
    // mixed learner + media card is repairable: the resolver uses the learner.
    const allowed = new Set(['note', 'scanned_at']);
    if (kind === 'action') {
      allowed.add('phone_action');
      for (const name of Object.keys(action)) {
        if (!['content', 'contentId'].includes(name)) allowed.add(name);
      }
      if (action.content) allowed.add(content.key);
    } else if (kind === 'content') {
      for (const name of [content.key, 'action', 'shuffle', 'home']) allowed.add(name);
    } else if (kind === 'person') {
      allowed.add('school_learner');
      if (content) allowed.add(content.key);
    }
    const editable = kind !== 'sticker' && Object.keys(global).every(name => allowed.has(name))
      && (!overrides.length || (kind === 'person' && content != null &&
        overrides.every(fields => Object.keys(fields).every(name => name === 'target'))));
    return { known: true, kind, file, note, content: kind === 'content' ? content : null, personId, action, editable };
  }

  revisionFor(uid) {
    const key = canonicalizeNfcUid(uid);
    const tag = this.#registry.nfc.tags[key];
    const { scanned_at, ...global } = tag?.global ?? {};
    const value = [key, this.describeNfcTag(key).kind, global, tag?.overrides ?? {}, tag?.binding];
    return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32);
  }

  #compare(key, revision) {
    if (revision !== undefined && revision !== this.revisionFor(key)) {
      throw adminError('STALE_REVISION', 'Refresh required');
    }
  }

  hasNfcTag(uid) {
    const key = canonicalizeNfcUid(uid);
    return Object.hasOwn(this.#registry.nfc.tags, key) || !!this.#observedStore?.has(key);
  }

  listNfcTags() {
    return [...new Set([...Object.keys(this.#registry.nfc.tags), ...(this.#observedStore?.uids?.() ?? [])])]
      .map(uid => ({ uid, ...this.describeNfcTag(uid) }));
  }

  setNfcContent(uid, { key, value } = {}, options) {
    if (!isContentKey(key) || !(typeof value === 'string' && value.trim() || Number.isFinite(value))) {
      return Promise.reject(adminError('BAD_CONTENT', 'invalid content reference'));
    }
    return this.replaceAssignment(uid, { kind: 'content', contentId: key + ':' + String(value).trim() }, options);
  }

  setNfcAction(uid, trigger, options) {
    return this.replaceAssignment(uid, { kind: 'action', trigger }, options);
  }

  replaceAssignment(uid, assignment, { noteIfEmpty, revision } = {}) {
    return this.#enqueue(async () => {
      this.#assertReady();
      const key = canonicalizeNfcUid(uid);
      if (!key || ['constructor', 'prototype', '__proto__'].includes(key)) throw adminError('BAD_UID', 'invalid UID');
      this.#compare(key, revision);
      const current = this.describeNfcTag(key);
      if (!current.editable) throw adminError('STICKER_TAG', 'protected tag');
      const old = this.#registry.nfc.tags[key];
      const global = {};
      const changedPerson = current.kind === 'person' &&
        (assignment?.kind !== 'person' || current.personId !== assignment.personId?.trim?.());
      const note = changedPerson ? null : current.note || noteIfEmpty?.trim();
      if (note) global.note = note;
      let destination;
      let overrides = {};
      if (assignment?.kind === 'content') {
        const match = /^([a-z][a-z0-9_-]*):(.+)$/i.exec(assignment.contentId);
        if (!match || !isContentKey(match[1]) || ['constructor','prototype','__proto__'].includes(match[1])) throw adminError('BAD_CONTENT', 'invalid content reference');
        global[match[1]] = /^(0|[1-9][0-9]{0,14})$/.test(match[2]) ? Number(match[2]) : match[2];
        destination = CONTENT_TAG_FILE;
        if (current.kind === 'content') {
          for (const k of ['action','shuffle','home']) if (k in old.global) global[k] = old.global[k];
          overrides = old.overrides;
        }
      } else if (assignment?.kind === 'person') {
        if (typeof assignment.personId !== 'string' || !assignment.personId.trim()) throw adminError('BAD_PERSON', 'invalid person');
        global.school_learner = assignment.personId.trim();
        destination = 'cards.yml';
      } else if (assignment?.kind === 'action') {
        const { content, contentId, ...fields } = normalizeNfcAction(assignment.trigger);
        Object.assign(global, fields, { phone_action: true });
        if (content) global[content.key] = content.value;
        destination = STICKER_TAG_FILE;
      } else throw adminError('BAD_ASSIGNMENT', 'unknown assignment kind');
      const file = this.#tagFileMode === 'dir' ? this.#groupFile(destination) : null;
      await this.#replace(key, { global, overrides, ...(global.home && old?.binding ? { binding: old.binding } : {}) }, file);
      return { created: !current.known, file };
    });
  }

  removeNfcContent(uid, { scannedAt, revision }) {
    return this.#enqueue(async () => {
      this.#assertReady();
      const key = canonicalizeNfcUid(uid);
      this.#compare(key, revision);
      const current = this.describeNfcTag(key);
      if (!current.known) throw adminError('UNKNOWN_TAG', 'unknown tag');
      if (!current.editable) throw adminError('STICKER_TAG', 'protected tag');
      if (groupName(current.file) === DEFAULT_TAG_FILE && current.kind === 'unmapped') return { removed: false, file: current.file };
      const global = { scanned_at: scannedAt };
      if (current.kind !== 'person' && current.note) global.note = current.note;
      const file = this.#tagFileMode === 'dir' ? this.#groupFile(DEFAULT_TAG_FILE) : null;
      await this.#replace(key, { global, overrides: {} }, file);
      return { removed: true, file };
    });
  }

  async #replace(key, entry, file, { noteOnly = false } = {}) {
    if (this.#unwritable.has(key)) throw unreadableBindings();
    const before = this.#tagSource.get(key);
    const destination = { ...this.#documents.get(file) };
    const targetKey = rawKey(destination, key);
    destination[targetKey] = noteOnly
      ? { ...destination[targetKey], note: entry.global.note }
      : serializeNfcTags({ [key]: entry })[key];
    const changes = new Map([[file, destination]]);
    const previous = new Set([before]);
    if (!noteOnly && this.#promotedFromInbox.has(key)) previous.add(this.#groupFile(DEFAULT_TAG_FILE));
    for (const source of previous) {
      if (source === undefined || source === file) continue;
      const remaining = { ...this.#documents.get(source) };
      delete remaining[rawKey(remaining, key)];
      changes.set(source, remaining);
    }
    await this.#persist(changes);
    this.#registry.nfc.tags[key] = entry;
    this.#tagSource.set(key, file);
    if (!noteOnly) this.#promotedFromInbox.delete(key);
  }

  // Serialize all writes through a single Promise chain. Each call awaits the
  // prior chain head before doing its own work. Errors don't poison the chain.
  #enqueue(task) {
    const next = this.#writeChain.then(task, task);
    // Detach from the chain so a rejection in this task doesn't propagate
    // forward (still surfaces to the caller via the returned promise).
    this.#writeChain = next.then(() => undefined, () => undefined);
    return next;
  }

  #assertReady() {
    if (!this.#registry) {
      throw new Error('YamlTriggerConfigRepository: registry not loaded — call loadRegistry first');
    }
    if (!this.#saveFile) {
      throw new Error('YamlTriggerConfigRepository: saveFile not configured — write methods unavailable');
    }
  }

  #checkedPath(file, expected = this.#documents.get(file) ?? null) {
    const base = file === null ? this.#paths.bindingsNfc : `${this.#paths.bindingsNfc}/${file.replace(/\.ya?ml$/i, '')}`;
    let current;
    try {
      current = this.#loadForUpdate
        ? this.#loadForUpdate(base, isMapping)
        : { path: base, value: this.#reader.loadFile(base) };
    } catch { throw unreadableBindings(); }
    if (current.value != null && !isMapping(current.value)) throw unreadableBindings();
    if (!isDeepStrictEqual(current.value ?? null, expected)) throw staleBindings();
    return current.path;
  }

  async #persist(changes) {
    // A tag may have been curated in another group since boot. Check the full
    // layout before starting any move, and recheck each file just before saving.
    let files;
    try { files = this.#reader.listDir?.(this.#paths.bindingsNfc) ?? []; }
    catch { throw unreadableBindings(); }
    if ((this.#tagFileMode === 'dir' && !files.length) ||
        files.some(file => !this.#documents.has(file))) throw staleBindings();
    for (const file of this.#documents.keys()) this.#checkedPath(file);
    const written = [];
    try {
      for (const [file, value] of changes) {
        // Never remove a source if the destination changed during an awaited save.
        if (written.length) this.#checkedPath(written[0], changes.get(written[0]));
        const saved = await this.#saveFile(this.#checkedPath(file), value);
        if (saved === false) throw adminError('NFC_BINDINGS_WRITE_FAILED', 'NFC bindings could not be saved');
        written.push(file);
      }
    } catch (error) {
      // Never compensate over a newer hand edit or a file we failed to write.
      let incomplete = false;
      for (const file of written.reverse()) {
        try {
          const original = this.#documents.get(file) ?? {};
          const path = this.#checkedPath(file, changes.get(file));
          if (await this.#saveFile(path, original) === false) incomplete = true;
          else this.#documents.set(file, original);
        } catch { incomplete = true; }
      }
      if (incomplete) throw adminError('NFC_BINDINGS_REPAIR_REQUIRED', 'Check the affected NFC groups and repair any duplicate tags before reloading.');
      throw error;
    }
    for (const [file, value] of changes) this.#documents.set(file, structuredClone(value));
  }
}

export default YamlTriggerConfigRepository;
