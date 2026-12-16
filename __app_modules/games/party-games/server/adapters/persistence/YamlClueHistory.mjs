import path from 'node:path';
import YAML from 'yaml';
import { ensureDir, fileExists, readTextFromPath, writeFileAtomic } from '#system/utils/FileIO.mjs';
import { ClueHistory } from "../../application/ports/ClueHistory.mjs";

const DEFINITION_ID = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/;
// An experience id names its file, so it must be a plain file name.
const EXPERIENCE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function validateEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)
    || typeof entry.key !== 'string' || !entry.key.trim()
    || typeof entry.clue_id !== 'string' || !entry.clue_id.trim()) {
    throw new Error('invalid clue history entry');
  }
  return structuredClone(entry);
}

function validateDocument(value) {
  if (!value || value.version !== 1 || !value.definitions
    || typeof value.definitions !== 'object' || Array.isArray(value.definitions)) {
    throw new Error('invalid clue history');
  }
  const definitions = {};
  for (const [definitionId, entries] of Object.entries(value.definitions)) {
    if (!DEFINITION_ID.test(definitionId) || !Array.isArray(entries)) throw new Error('invalid clue history');
    definitions[definitionId] = entries.map(validateEntry);
  }
  return { version: 1, definitions };
}

function checkDefinitionId(definitionId) {
  if (!DEFINITION_ID.test(String(definitionId))) throw new Error('invalid clue history definition id');
}

/**
 * Clue history in one YAML file per experience: `<historyDir>/<experience id>.yml`,
 * holding `{ version: 1, definitions: { <definition id>: [entry, ...] } }`.
 */
export class YamlClueHistory extends ClueHistory {
  constructor({ historyDir }) {
    super();
    if (!historyDir) throw new Error('clue history directory is required');
    this.historyDir = historyDir;
    ensureDir(historyDir);
  }

  fileFor(experienceId) {
    if (typeof experienceId !== 'string' || !EXPERIENCE_ID.test(experienceId)) throw new Error('invalid experience id for clue history');
    return path.join(this.historyDir, `${experienceId}.yml`);
  }

  #read(file) {
    if (!fileExists(file)) return { version: 1, definitions: {} };
    try { return validateDocument(YAML.parse(readTextFromPath(file), { uniqueKeys: true })); }
    catch (error) {
      if (error.message.startsWith('invalid clue history')) throw error;
      throw new Error(`invalid clue history: ${error.message}`);
    }
  }

  #write(file, document) {
    const value = validateDocument(document);
    writeFileAtomic(file, YAML.stringify(value));
    return value;
  }

  async list(experienceId, definitionId) {
    const file = this.fileFor(experienceId);
    checkDefinitionId(definitionId);
    return structuredClone(this.#read(file).definitions[definitionId] || []);
  }

  async append(experienceId, definitionId, entry) {
    const file = this.fileFor(experienceId);
    checkDefinitionId(definitionId);
    const document = this.#read(file);
    const entries = structuredClone(document.definitions[definitionId] || []);
    const value = validateEntry(entry);
    const existing = entries.find(candidate => candidate.key === value.key);
    if (existing) return existing;
    entries.push(value);
    document.definitions[definitionId] = entries;
    this.#write(file, document);
    return structuredClone(value);
  }

  async replace(experienceId, definitionId, entries) {
    const file = this.fileFor(experienceId);
    checkDefinitionId(definitionId);
    if (!Array.isArray(entries)) throw new Error('invalid clue history entries');
    const document = this.#read(file);
    document.definitions[definitionId] = entries.map(validateEntry);
    this.#write(file, document);
    return this.list(experienceId, definitionId);
  }
}
