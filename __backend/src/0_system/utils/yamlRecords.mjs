/**
 * A YAML mapping of many records (id -> record), changed one record at a time.
 *
 * The text of each top-level record is kept as it stands in the file. A change
 * turns only its own records into YAML; every other record is copied as text.
 * Turning a 9 MB receipt file into YAML for one new receipt held the server for
 * 13 s (2026-12-30).
 */
import yaml from 'js-yaml';
import { fileSignature, readTextFromPathAsync, resolveYamlPathStrict } from './FileIO.mjs';
import { takeTurns } from './takeTurns.mjs';

const TURN_MS = 10;
const FILES_KEPT = 32;
// file -> YamlRecords, least recently used first
const kept = new Map();

const isMapping = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const toText = (key, value) => yaml.dump({ [key]: value }, { lineWidth: -1 });

/** Where the next line that is not blank, indented or the end begins. */
function nextRecord(text, from) {
  for (let at = text.indexOf('\n', from) + 1; at > 0 && at < text.length; at = text.indexOf('\n', at) + 1) {
    if (!' \n\r\t'.includes(text[at])) return at;
  }
  return text.length;
}

/**
 * The text of each record, or null when the text cannot be cut that way (an
 * alias to another record, a comment between records, a flow mapping, damage).
 * Every record is parsed once, so damage anywhere is found before a save.
 */
async function cut(text) {
  const turn = takeTurns(TURN_MS);
  const records = new Map();
  for (let start = 0, end; start < text.length; start = end) {
    end = nextRecord(text, start);
    const own = text.slice(start, end);
    let value;
    try { value = yaml.load(own); } catch { return null; }
    const keys = isMapping(value) ? Object.keys(value) : [];
    if (keys.length !== 1 || records.has(keys[0])) return null;
    // Another record can only follow a finished line. The parser reads both the same.
    records.set(keys[0], own.endsWith('\n') ? own : `${own}\n`);
    await turn();
  }
  return records.size ? records : null;
}

async function parseWhole(text, file) {
  const value = yaml.load(text);
  if (!isMapping(value)) throw Object.assign(new Error(`Expected a mapping: ${file}`), { code: 'YAML_NOT_A_MAPPING' });
  const turn = takeTurns(TURN_MS);
  const records = new Map();
  for (const [key, record] of Object.entries(value)) {
    records.set(key, toText(key, record));
    await turn();
  }
  return records;
}

/** One version of the file. A change gives a new one; nothing is written here. */
class YamlRecords {
  #texts;
  constructor(signature, texts) { this.signature = signature; this.#texts = texts; }

  keys() { return [...this.#texts.keys()]; }

  /** The caller's own copy of one record, or undefined. */
  get(key) {
    const text = this.#texts.get(key);
    return text === undefined ? undefined : yaml.load(text)[key];
  }

  /** These records with some set and some removed: `this` itself when that changes nothing. */
  with({ set = {}, remove = [] }) {
    const texts = new Map(this.#texts);
    let changed = false;
    for (const key of remove) changed = texts.delete(key) || changed;
    for (const [key, value] of Object.entries(set)) {
      const text = toText(key, value);
      if (texts.has(key) && toText(key, yaml.load(texts.get(key))[key]) === text) continue;
      texts.set(key, text);
      changed = true;
    }
    return changed ? new YamlRecords(this.signature, texts) : this;
  }

  /** The file's text, in pieces that each end a line. */
  pieces() { return this.#texts.size ? [...this.#texts.values()] : ['{}\n']; }

  /** Say that these records are now what the file holds, so it is not read back. */
  keepFor(file) {
    this.signature = fileSignature(file);
    kept.delete(file);
    if (!this.signature) return;
    kept.set(file, this);
    if (kept.size > FILES_KEPT) kept.delete(kept.keys().next().value);
  }
}

/**
 * The records of a file, read again only when the file changed. A missing file
 * has none (`signature` null); one that is damaged or not a mapping throws.
 * @param {string} basePath - Path without extension
 * @returns {Promise<YamlRecords>}
 */
export async function openYamlRecords(basePath) {
  const file = resolveYamlPathStrict(basePath);
  if (!file) return new YamlRecords(null, new Map());
  const signature = fileSignature(file);
  const known = kept.get(file);
  if (signature && known?.signature === signature) return known;
  const text = await readTextFromPathAsync(file);
  const records = new YamlRecords(signature, await cut(text) ?? await parseWhole(text, file));
  if (signature && fileSignature(file) === signature) records.keepFor(file);
  return records;
}
