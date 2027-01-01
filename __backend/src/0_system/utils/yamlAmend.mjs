/**
 * Changing a YAML file that people also edit by hand.
 *
 * `amendYamlText` writes a new value into the text that is there: what did not change
 * keeps its place, its comments, its quotes and its spacing. `openYamlText` and
 * `replaceYamlText` read a file and write it back only while it is still what was read.
 */
import path from 'path';
import { isDeepStrictEqual } from 'node:util';
import { isAlias, isMap, isScalar, isSeq, parseDocument, visit } from 'yaml';
import { deleteFile, listFiles, readTextFromPath, resolveYamlPathStrict, writeFileAtomic } from './FileIO.mjs';

const VERSIONS_KEPT = 50;

const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const refuse = (code, message) => Object.assign(new Error(message), { code });

function read(text, name) {
  const doc = parseDocument(text);
  if (doc.errors.length) throw refuse('YAML_MALFORMED', `${name} cannot be read: ${doc.errors[0].message}`);
  return doc;
}

/** Writes `next` into nodes that are there wherever they can hold it. */
function writer(doc, said, identity) {
  const make = (value, { quoted = false, inFlow = false } = {}) => {
    const node = doc.createNode(value, { aliasDuplicateObjects: false });
    visit(node, {
      Scalar(key, scalar) {
        if (key === 'key' || typeof scalar.value !== 'string') return;
        // What a person wrote about an id goes where the id goes. A list on one line has no room for it.
        if (said.has(scalar.value) && !inFlow) scalar.comment = said.get(scalar.value);
        if (scalar.value.includes(':') || (quoted && scalar === node)) scalar.type = 'QUOTE_DOUBLE';
      },
    });
    return node;
  };

  const into = (node, value) => {
    if (node && isDeepStrictEqual(isAlias(node) ? node.toJSON(null, { doc, anchors: new Map() }) ?? node.resolve(doc)?.toJS(doc) : node.toJS(doc), value)) return node;
    if (isMap(node) && plain(value)) {
      for (const { key } of [...node.items]) if (!Object.hasOwn(value, String(key?.value ?? key))) node.delete(key);
      for (const [key, held] of Object.entries(value)) {
        const pair = node.items.find((each) => String(each.key?.value ?? each.key) === key);
        if (pair) pair.value = into(pair.value, held);
        else node.items.push(doc.createPair(key, make(held, { inFlow: node.flow })));
      }
      return node;
    }
    if (isSeq(node) && Array.isArray(value)) {
      node.items = placed(node, value);
      return node;
    }
    if (isScalar(node) && !plain(value) && !Array.isArray(value)) {
      node.value = value;
      delete node.source;
      return node;
    }
    return make(value);
  };

  /** Each new entry in the node of the same entry before: the same id (see `identity`), the same value, else the same place and type. */
  const placed = (node, value) => {
    const free = node.items.map((item) => ({ item, value: item.toJS(doc) }));
    const take = (found) => { if (found) free.splice(free.indexOf(found), 1); return found?.item; };
    const quoted = free.some(({ item }) => item.type === 'QUOTE_DOUBLE');
    const find = (match) => (held, i) => items[i] ?? take(free.find((old) => match(old, held, i)));
    let items = [];
    const alike = (old, held) => plain(held) && plain(old.value) && old.value.type === held.type;
    for (const match of [
      (old, held) => isDeepStrictEqual(old.value, held),
      (old, held) => alike(old, held) && identity.some((key) => held[key] !== undefined && old.value[key] === held[key]),
      (old, held, i) => alike(old, held) && held.type !== undefined && old.item === node.items[i],
    ]) items = value.map(find(match));
    return value.map((held, i) => (items[i] ? into(items[i], held) : make(held, { quoted, inFlow: node.flow })));
  };
  return into;
}

/** The lines that say the same as before, as they were before. */
function asWritten(before, after) {
  const bare = (line) => line.replace(/\s+/g, '');
  const indent = (line) => /^ */.exec(line)[0];
  const known = new Map();
  for (const line of before.split('\n')) if (bare(line)) known.set(indent(line) + bare(line), line);
  return after.split('\n').map((line) => known.get(indent(line) + bare(line)) ?? line).join('\n');
}

/**
 * @param {string} text - the file as it is
 * @param {any} next - what it shall hold
 * @param {{comments?: Object<string, string>, name?: string, identity?: string[]}} [how] - `comments`: what to say beside a text that is new in a list;
 *   `identity`: the keys that name a list entry, so a changed one keeps its node
 * @returns {string} throws rather than write anything that would not read back as `next`
 */
export function amendYamlText(text, next, { comments = {}, name = 'the file', identity = ['id'] } = {}) {
  const doc = read(text, name);
  const was = doc.toJS() ?? null;
  if (isDeepStrictEqual(was, next)) return text;
  const said = new Map(Object.entries(comments).filter(([, words]) => words).map(([key, words]) => [key, ` ${String(words).replace(/\s+/g, ' ')}`]));
  visit(doc, { Scalar(_, node) { if (typeof node.value === 'string' && node.value.includes(':') && node.comment) said.set(node.value, node.comment); } });
  const into = writer(doc, said, identity);
  doc.contents = doc.contents ? into(doc.contents, next) : doc.createNode(next);
  const written = doc.toString({ lineWidth: 0 });
  for (const candidate of [asWritten(text, written), written]) {
    const again = parseDocument(candidate);
    if (!again.errors.length && isDeepStrictEqual(again.toJS(), next)) return candidate;
  }
  throw refuse('YAML_UNWRITABLE', `${name} was not written: the change would not read back as it was made`);
}

/** @returns {{text: string|null, value: any}} `text` null: there is no such file */
export function openYamlText(basePath) {
  const file = resolveYamlPathStrict(basePath);
  if (!file) return { text: null, value: null };
  const text = readTextFromPath(file);
  return { text, value: read(text, path.basename(file)).toJS() ?? null };
}

/** The text before a change, beside the ones before it: `<dir>/<file's name>-0007.yml`. The oldest go. */
function keepVersion(dir, name, text) {
  const own = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)\\.yml$`);
  const numbers = listFiles(dir).map((file) => Number(own.exec(file)?.[1])).filter(Number.isInteger).sort((a, b) => a - b);
  const file = (number) => path.join(dir, `${name}-${String(number).padStart(4, '0')}.yml`);
  writeFileAtomic(file((numbers.at(-1) ?? 0) + 1), text);
  for (const number of numbers.slice(0, -(VERSIONS_KEPT - 1))) deleteFile(file(number));
}

/**
 * Writes a file whole, unless it is no longer the `expect`ed text (null: it was not there).
 * `versions`: the folder that keeps the texts before.
 */
export function replaceYamlText(basePath, { expect, text, versions = null }) {
  const file = resolveYamlPathStrict(basePath);
  const now = file ? readTextFromPath(file) : null;
  if (now !== expect) throw refuse('YAML_CHANGED', `${path.basename(basePath)} was changed by someone else in the meantime`);
  if (now === text) return;
  if (versions && now !== null) keepVersion(versions, path.basename(basePath), now);
  writeFileAtomic(file ?? `${basePath}.yml`, text, { preserveMode: true });
}
