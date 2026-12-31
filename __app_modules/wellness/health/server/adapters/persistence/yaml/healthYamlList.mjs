/**
 * A YAML file that is one long list of rows, changed a row at a time.
 *
 * The text of each row is kept as it stands in the file: a change turns only
 * its own row into YAML and copies the others as text. Logging one food used to
 * parse the 1.2 MB catalog twice and turn all of it back into YAML, which held
 * the server for 3 s (2026-12-30).
 */
import yaml from 'js-yaml';
import { fileSignature, readTextFromPathAsync, writeBinaryAtomic } from '#system/utils/FileIO.mjs';
import { takeTurns } from '#system/utils/takeTurns.mjs';

const TURN_MS = 10;
const FILES_KEPT = 16;
// file -> { signature, rows: [{ value, text }] }, least recently used first
const kept = new Map();
// file -> the reading under way, so requests that arrive together share it
const reading = new Map();

/** One row as the file holds it, sharing nothing with the value it was made from. */
export function listRow(value) {
  const text = yaml.dump([value], { lineWidth: -1 });
  return { value: yaml.load(text)[0], text };
}

/** Every row starts at a "- " in the first column; null when the text is not laid out so. */
async function cut(text) {
  if (!text.startsWith('- ')) return null;
  const turn = takeTurns(TURN_MS);
  const rows = [];
  for (let start = 0, end; start < text.length; start = end) {
    const next = text.indexOf('\n- ', start);
    end = next < 0 ? text.length : next + 1;
    const own = text.slice(start, end);
    let value;
    try { value = yaml.load(own); } catch { return null; }
    if (!Array.isArray(value) || value.length !== 1) return null;
    rows.push({ value: value[0], text: own.endsWith('\n') ? own : `${own}\n` });
    await turn();
  }
  return rows;
}

async function parseWhole(text) {
  const values = yaml.load(text);
  if (values == null) return [];
  if (!Array.isArray(values)) throw Object.assign(new Error('Expected a list'), { code: 'YAML_NOT_A_LIST' });
  const turn = takeTurns(TURN_MS);
  const rows = [];
  for (const value of values) {
    rows.push(listRow(value));
    await turn();
  }
  return rows;
}

function keep(file, state) {
  kept.delete(file);
  if (!state.signature) return;
  kept.set(file, state);
  if (kept.size > FILES_KEPT) kept.delete(kept.keys().next().value);
}

async function read(file, signature) {
  const text = await readTextFromPathAsync(file);
  const state = { signature, rows: await cut(text) ?? await parseWhole(text) };
  if (fileSignature(file) === signature) keep(file, state);
  return state;
}

const current = (file) => {
  const signature = fileSignature(file);
  const known = kept.get(file);
  return { signature, known: signature && known?.signature === signature ? known : null };
};

/**
 * The rows of a file, read again only when the file changed. A missing file has
 * none. The rows are shared: copy a value before changing it.
 * @returns {Promise<{ signature: string|null, rows: Array<{ value: any, text: string }> }>}
 */
export async function openHealthList(file) {
  const { signature, known } = current(file);
  if (known) return known;
  const key = `${file}\n${signature}`;
  if (!reading.has(key)) {
    reading.set(key, read(file, signature)
      .catch((error) => { if (error.code === 'ENOENT') return { signature: null, rows: [] }; throw error; })
      .finally(() => reading.delete(key)));
  }
  return reading.get(key);
}

/**
 * Change the rows and replace the file. `change` gets the rows and returns the
 * new ones, or null to leave the file alone. From the last look at the file to
 * its replacement nothing is awaited, so two changes never undo each other.
 * @returns {Promise<boolean>} whether the file was replaced
 */
export async function changeHealthList(file, change) {
  let state = await openHealthList(file);
  // Changed by someone else while it was being read: read it again.
  while (state.signature !== fileSignature(file)) state = await openHealthList(file);
  const rows = change(state.rows);
  if (!rows) return false;
  writeBinaryAtomic(file, Buffer.from(rows.length ? rows.map(row => row.text).join('') : '[]\n'), { durable: true });
  keep(file, { signature: fileSignature(file), rows });
  return true;
}
