// __backend/src/0_system/utils/FileIO.mjs
import fs from 'fs';
import path from 'path';
import { createHash } from 'node:crypto';
import yaml from 'js-yaml';
import axios from 'axios';

/**
 * Log actionable diagnostics for EACCES errors
 */
function logPermissionError(filePath, err) {
  if (err.code !== 'EACCES') return;
  let stat;
  try { stat = fs.statSync(filePath); } catch { /* ignore */ }
  if (!stat) try { stat = fs.statSync(path.dirname(filePath)); } catch { /* ignore */ }
  console.error(
    `[FileIO] EACCES writing ${filePath} — ` +
    `owner uid=${stat?.uid ?? '?'}, ` +
    `running as uid=${process.getuid?.() ?? '?'}. ` +
    `Fix: chown node:node "${filePath}"`
  );
}

/**
 * FileIO - Centralized filesystem gateway for the DDD backend.
 *
 * ALL file operations in adapters/services MUST go through these utilities.
 * NEVER use direct fs.* calls outside of this file.
 *
 * Features:
 * - Automatic .yml/.yaml extension resolution for YAML files
 * - Path containment validation for security
 * - Consistent error handling
 */

/**
 * Does a path exist? ENOENT / ENOTDIR mean "absent"; any other failure
 * (EACCES, EIO, ELOOP...) is rethrown. `fs.existsSync` collapses all of them to
 * `false`, which turns an unreadable file into a missing one.
 */
function probeExists(file) {
  try {
    fs.statSync(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw error;
  }
}

/**
 * Resolve a path to an existing YAML file, trying .yml first then .yaml.
 * Returns null only when every supported extension is absent; an unreadable
 * path (permissions, I/O error) throws rather than reading as absent.
 * @param {string} basePath - Path without extension (e.g., '/data/content/scripture/bom/sebom/31103')
 * @returns {string|null} Full path to existing file, or null if neither exists
 * @throws {Error} When existence cannot be determined (anything but ENOENT/ENOTDIR)
 */
export function resolveYamlPath(basePath) {
  return findYamlPath(basePath, probeExists);
}

function findYamlPath(basePath, exists) {
  if (basePath.endsWith('.yml') || basePath.endsWith('.yaml')) {
    return exists(basePath) ? basePath : null;
  }
  const ymlPath = `${basePath}.yml`;
  if (exists(ymlPath)) return ymlPath;
  const yamlPath = `${basePath}.yaml`;
  if (exists(yamlPath)) return yamlPath;
  return null;
}

// A dangling link still owns the filename. Falling through to another
// extension could update the wrong document or create a shadow copy.
export function strictYamlExists(file) {
  const entry = getLinkStatsIfPresent(file);
  if (!entry) return false;
  if (entry.isSymbolicLink()) {
    try { fs.statSync(file); }
    catch (cause) {
      if (cause.code !== 'ENOENT') throw cause;
      throw Object.assign(new Error(`${path.basename(file)} is a dangling YAML link`, { cause }),
        { code: 'YAML_DANGLING_LINK', file });
    }
  }
  return true;
}

/** Resolve existing YAML for strict readers. A broken link is an error. */
export function resolveYamlPathStrict(basePath) {
  return findYamlPath(basePath, strictYamlExists);
}

/**
 * Check if a YAML file exists (either .yml or .yaml extension)
 * @param {string} basePath - Path without extension
 * @returns {boolean}
 */
export function yamlExists(basePath) {
  try {
    return resolveYamlPath(basePath) !== null;
  } catch {
    return false;
  }
}

/**
 * Load and parse a YAML file, trying .yml first then .yaml
 * @param {string} basePath - Path without extension
 * @returns {any|null} Parsed YAML content, or null if file doesn't exist
 * @throws {Error} If file exists but parsing fails
 */
export function loadYaml(basePath) {
  const resolvedPath = resolveYamlPath(basePath);
  if (!resolvedPath) return null;

  const content = fs.readFileSync(resolvedPath, 'utf8');
  return yaml.load(content);
}

// resolved path -> { signature, value }, least-recently-used first.
const yamlParseCache = new Map();
const YAML_PARSE_CACHE_MAX = 256;

/**
 * loadYaml for a file read far more often than it changes (a background tick
 * polling state). The parse is kept and reused until the file's signature
 * (mtime, size, inode) changes, and every call returns a CLONE, so a caller
 * may mutate the result as freely as a fresh loadYaml. Every write path here
 * (atomic rename, in-place write) changes the signature.
 *
 * Why it exists: the nutrition-cleanup tick re-parsed a 1.9 MB agent-state
 * file and the month's food archive every 30 s, holding the backend event
 * loop about 0.7 s each time (CPU profile, 2026-09-25).
 * @param {string} basePath - Path without extension
 * @returns {any|null} Parsed YAML content (a clone), or null if the file doesn't exist
 */
function loadYamlCachedResolved(resolvedPath) {
  const signature = fileSignature(resolvedPath);
  const cached = keptParse(resolvedPath, signature);
  if (cached) return structuredClone(cached.value);
  const value = yaml.load(fs.readFileSync(resolvedPath, 'utf8'));
  if (signature) {
    yamlParseCache.delete(resolvedPath);
    yamlParseCache.set(resolvedPath, { signature, value: structuredClone(value) });
    if (yamlParseCache.size > YAML_PARSE_CACHE_MAX) yamlParseCache.delete(yamlParseCache.keys().next().value);
  }
  return value;
}

export function loadYamlCached(basePath) {
  const resolvedPath = resolveYamlPath(basePath);
  return resolvedPath ? loadYamlCachedResolved(resolvedPath) : null;
}

function keptParse(resolvedPath, signature) {
  const cached = yamlParseCache.get(resolvedPath);
  if (!signature || cached?.signature !== signature) return null;
  yamlParseCache.delete(resolvedPath);
  yamlParseCache.set(resolvedPath, cached);
  return cached;
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}

/**
 * For a reader that needs a few rows of a large file: `select` is handed the
 * kept document itself, frozen, and only what it returns is copied. Copying all
 * of it to look at one part held the server for seconds (2026-12-30).
 * Strict, like loadYamlCachedEntry. `select` is not called for a missing file.
 * @param {string} basePath - Path without extension
 * @param {(value: any) => any} select - must not keep what it is given
 * @returns {{ found: boolean, value: any }}
 */
export function selectFromYamlCached(basePath, select) {
  const resolvedPath = resolveYamlPathStrict(basePath);
  if (!resolvedPath) return { found: false, value: null };
  const signature = fileSignature(resolvedPath);
  let kept = keptParse(resolvedPath, signature);
  if (!kept) {
    const fresh = loadYamlCachedResolved(resolvedPath);
    kept = keptParse(resolvedPath, signature) ?? { value: fresh };
  }
  return { found: true, value: structuredClone(select(deepFreeze(kept.value))) };
}

/** Cached strict YAML read with absence distinguished from read/parse failure. */
export function loadYamlCachedEntry(basePath) {
  const resolvedPath = resolveYamlPathStrict(basePath);
  if (!resolvedPath) return { found: false, file: null, value: null };
  return { found: true, file: resolvedPath, value: loadYamlCachedResolved(resolvedPath) };
}

/**
 * Load a YAML file, treating a missing file or malformed YAML as `null`.
 * An unreadable file (EACCES, EIO) still throws: "I could not read it" is not
 * "there is nothing there". Use `loadYaml` when malformed YAML must also throw.
 * @param {string} basePath - Path without extension
 * @returns {any|null} Parsed YAML content, or null if the file is absent or not valid YAML
 * @throws {Error} If the file exists but cannot be read
 */
export function loadYamlSafe(basePath) {
  try {
    return loadYaml(basePath);
  } catch (error) {
    if (error?.name === 'YAMLException') return null;
    throw error;
  }
}

function rejectYamlLink(file) {
  if (getLinkStatsIfPresent(file)?.isSymbolicLink()) {
    throw Object.assign(new Error(`${path.basename(file)} is a link and cannot be replaced`),
      { code: 'YAML_LINK', file });
  }
}

/**
 * Read a YAML document that is about to be amended and written back.
 *
 * Only a verified absence answers `{ found: false }`. Every other failure
 * throws, so a caller cannot rewrite a file it did not load:
 *   - unreadable (EACCES, EIO...): the native error, with its code
 *   - malformed YAML:              code YAML_MALFORMED
 *   - wrong shape, empty file too: code YAML_WRONG_SHAPE
 *   - dangling link:               code YAML_DANGLING_LINK
 *   - conflicting suffixes:        code YAML_AMBIGUOUS for an extensionless request
 * @param {string} basePath - Path without extension or an exact YAML filename
 * @param {(value: any) => boolean} isValid - does the document have the expected shape?
 * @param {object} [options]
 * @param {boolean} [options.rejectLinks] Fail with YAML_LINK before a deletion or a billable operation.
 * @returns {{ found: boolean, file: string|null, value: any }}
 */
export function loadYamlForUpdate(basePath, isValid, { rejectLinks = false } = {}) {
  if (typeof isValid !== 'function') throw new TypeError('loadYamlForUpdate requires a shape check');
  const file = resolveYamlPathStrict(basePath);
  if (!file) return { found: false, file: null, value: undefined };
  const refuse = (code, reason, cause) => Object.assign(
    new Error(`${path.basename(file)} ${reason}; it was not changed`, cause ? { cause } : undefined),
    { code, file },
  );
  if (file === basePath + '.yml' && strictYamlExists(basePath + '.yaml')) {
    throw refuse('YAML_AMBIGUOUS', 'has a conflicting .yaml file');
  }
  if (rejectLinks) rejectYamlLink(file);
  let value;
  try {
    value = yaml.load(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error?.name === 'YAMLException') throw refuse('YAML_MALFORMED', 'is not valid YAML', error);
    throw error;
  }
  if (!isValid(value)) throw refuse('YAML_WRONG_SHAPE', 'does not have the expected shape');
  return { found: true, file, value };
}

/**
 * Keep a copy of a file whose content could not be used, before a writer
 * replaces it: `<file>.unreadable-<hash of its bytes>`. The same bytes are kept
 * once however often this runs. Throws when the copy cannot be made, so the
 * caller must not go on to overwrite.
 * @param {string} filePath
 * @returns {string|null} the copy's path, or null when there is no such file
 */
export function keepUnreadableCopy(filePath) {
  if (!probeExists(filePath)) return null;
  const hash = createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').slice(0, 12);
  const copy = `${filePath}.unreadable-${hash}`;
  copyFileOnce(filePath, copy);
  return copy;
}

/**
 * List all YAML files in a directory (both .yml and .yaml)
 * @param {string} dirPath - Directory path
 * @param {Object} options
 * @param {boolean} options.stripExtension - If true, return filenames without extension (default: true)
 * @param {boolean} options.excludeHidden - If true, exclude files starting with ._ (default: true)
 * @param {boolean} options.recursive - If true, also descend into subdirectories and return
 *   POSIX-style relative paths ("book/chapter"). Off by default: every existing caller
 *   treats the result as a flat list of ids.
 * @returns {string[]} Array of filenames
 */
export function listYamlFiles(dirPath, options = {}) {
  const { stripExtension = true, excludeHidden = true, recursive = false } = options;

  if (!fs.existsSync(dirPath)) return [];

  const isYaml = (f) => f.endsWith('.yml') || f.endsWith('.yaml');
  const hidden = (f) => f.startsWith('._') || f.startsWith('.');

  const walk = (dir, prefix) => {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (excludeHidden && hidden(entry.name)) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (recursive) out.push(...walk(path.join(dir, entry.name), rel));
      } else if (isYaml(entry.name)) {
        out.push(rel);
      }
    }
    return out;
  };

  // Preserve the original (non-recursive) behaviour exactly: hidden-file filtering
  // there only ever excluded the "._" AppleDouble prefix.
  const files = recursive
    ? walk(dirPath, '')
    : fs.readdirSync(dirPath).filter(f => {
      if (excludeHidden && f.startsWith('._')) return false;
      return isYaml(f);
    });

  if (!stripExtension) return files;

  return files.map(f => f.replace(/\.(yml|yaml)$/, ''));
}

/**
 * List subdirectory names in a directory
 * @param {string} dirPath - Directory to list
 * @returns {string[]} Array of subdirectory names
 */
export function listSubdirectories(dirPath) {
  if (!fs.existsSync(dirPath)) return [];
  return fs.readdirSync(dirPath, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => d.name);
}

/**
 * Save content as YAML file (always uses .yml extension)
 * @param {string} basePath - Path without extension
 * @param {any} content - Content to serialize
 * @param {Object} options - js-yaml dump options
 */
export function saveYaml(basePath, content, options = {}) {
  const filePath = basePath.endsWith('.yml') || basePath.endsWith('.yaml')
    ? basePath
    : `${basePath}.yml`;
  saveYamlToPathAtomic(filePath, content, { preserveMode: true, ...options });
}

/**
 * Build a validated path that stays within a base directory
 * @param {string} baseDir - Base directory (containment boundary)
 * @param {string} relativePath - Relative path to resolve
 * @returns {string|null} Resolved path if valid, null if escapes containment
 */
export function buildContainedPath(baseDir, relativePath) {
  // Normalize to resolve any . or .. segments
  const normalizedPath = path.normalize(relativePath).replace(/^(\.\.[/\\])+/, '');
  const candidatePath = path.resolve(baseDir, normalizedPath);

  // Ensure path stays within base directory
  if (!candidatePath.startsWith(baseDir + path.sep) && candidatePath !== baseDir) {
    return null;
  }

  return candidatePath;
}

/**
 * Resolve a contained YAML file path (combines containment validation with extension resolution)
 * @param {string} baseDir - Base directory (containment boundary)
 * @param {string} relativePath - Relative path without extension
 * @returns {string|null} Full path to existing file, or null if invalid/doesn't exist
 */
export function resolveContainedYaml(baseDir, relativePath) {
  const basePath = buildContainedPath(baseDir, relativePath);
  if (!basePath) return null;
  return resolveYamlPath(basePath);
}

/**
 * Load a contained YAML file (combines containment validation with loading)
 * @param {string} baseDir - Base directory (containment boundary)
 * @param {string} relativePath - Relative path without extension
 * @returns {any|null} Parsed content, or null if invalid/doesn't exist
 */
export function loadContainedYaml(baseDir, relativePath) {
  const basePath = buildContainedPath(baseDir, relativePath);
  if (!basePath) return null;
  return loadYamlSafe(basePath);
}

// ============================================================
// Directory utilities
// ============================================================

/**
 * Check if a directory exists
 * @param {string} dirPath - Directory path
 * @returns {boolean}
 */
export function dirExists(dirPath) {
  try {
    return fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Check if a file exists (any type)
 * @param {string} filePath - File path
 * @returns {boolean}
 */
export function fileExists(filePath) {
  return fs.existsSync(filePath);
}

/**
 * A cheap "has this file changed" key: modification time plus size, or null
 * when the file cannot be stat'ed. For caching a parse of a file that is
 * rewritten in place (every write changes the mtime).
 * @param {string} filePath - File path
 * @returns {string|null}
 */
export function fileSignature(filePath) {
  try {
    const stat = fs.statSync(filePath);
    // The inode too: an atomic write renames a new file into place.
    return `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
  } catch {
    return null;
  }
}

/**
 * Modification time in ms, or null when the file cannot be stat'ed.
 * @param {string} filePath - File path
 * @returns {number|null}
 */
export function fileMtimeMs(filePath) {
  try { return fs.statSync(filePath).mtimeMs; }
  catch { return null; }
}

/**
 * Ensure a directory exists, creating it if necessary
 * @param {string} dirPath - Directory path
 */
export function ensureDir(dirPath, { mode } = {}) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true, ...(mode === undefined ? {} : { mode }) });
  }
}

/** Asynchronously ensure a directory exists. */
export async function ensureDirAsync(dirPath) {
  await fs.promises.mkdir(dirPath, { recursive: true });
}

/** Create a uniquely named temporary directory from a full prefix path. */
export async function createTempDir(prefix) {
  return fs.promises.mkdtemp(prefix);
}

/** Whether a path is executable by this process. */
export function isExecutable(filePath) {
  try { fs.accessSync(filePath, fs.constants.X_OK); return true; } catch { return false; }
}

/**
 * List subdirectories in a directory
 * @param {string} dirPath - Directory path
 * @returns {string[]} Array of directory names
 */
export function listDirs(dirPath) {
  if (!fs.existsSync(dirPath)) return [];
  // Use withFileTypes so the directory check comes from the single readdir call
  // rather than a per-entry statSync. On large histories (e.g. fitness/log/
  // with thousands of date-folders) this turns N+1 sync syscalls into one,
  // which is the dominant cost of the fitness /sessions + /suggestions queries.
  // Symlinks report isDirectory()=false from a dirent, so resolve only those few
  // with statSync — preserving the prior behavior of including symlinked dirs.
  try {
    const out = [];
    for (const d of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (d.isDirectory()) {
        out.push(d.name);
      } else if (d.isSymbolicLink()) {
        try {
          if (fs.statSync(path.join(dirPath, d.name)).isDirectory()) out.push(d.name);
        } catch {
          // dangling symlink — skip, matching the old statSync-in-try behavior
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * List all files in a directory (non-recursive)
 * @param {string} dirPath - Directory path
 * @param {Object} options
 * @param {boolean} options.excludeHidden - Exclude files starting with ._ (default: true)
 * @returns {string[]} Array of filenames
 */
export function listFiles(dirPath, options = {}) {
  const { excludeHidden = true } = options;
  if (!fs.existsSync(dirPath)) return [];
  // Use withFileTypes so the is-it-a-file check rides along on the single
  // scandir call instead of costing a statSync per entry. Measured on the
  // cloud-synced media tree (warm cache): 1,321-entry dir 9.4ms -> 0.9ms,
  // 3,866-entry dir 25.9ms -> 2.6ms, i.e. the same cost as a bare readdir.
  // Symlinks report isFile()===false from a dirent, so resolve just those with
  // statSync — preserving the previous behaviour of including symlinked files.
  try {
    const out = [];
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (excludeHidden && entry.name.startsWith('._')) continue;
      if (entry.isFile()) {
        out.push(entry.name);
      } else if (entry.isSymbolicLink()) {
        try {
          if (fs.statSync(path.join(dirPath, entry.name)).isFile()) out.push(entry.name);
        } catch {
          // dangling symlink — skip, matching the old statSync-in-try behavior
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * List directory entries without turning filesystem failures into an empty
 * result. Use when an adapter's caller must retain the native error contract.
 */
export function readDirectory(dirPath, options = undefined) {
  return options === undefined ? fs.readdirSync(dirPath) : fs.readdirSync(dirPath, options);
}

// ============================================================
// Raw file operations (for non-YAML files)
// ============================================================

/**
 * Read a file as string (for non-YAML files)
 * @param {string} filePath - Full file path
 * @returns {string|null} File content, or null if doesn't exist
 */
export function readFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Read a text file without masking errors. Persistence adapters use this when
 * a missing file has a defined meaning but malformed/unreadable data must not
 * be silently treated as absent.
 */
export function readTextFromPath(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

/** Asynchronously read text without masking filesystem errors. */
export async function readTextFromPathAsync(filePath) {
  return fs.promises.readFile(filePath, 'utf8');
}

/** Asynchronously list directory entries without masking filesystem errors. */
export async function readDirectoryAsync(dirPath, options = undefined) {
  return options === undefined ? fs.promises.readdir(dirPath) : fs.promises.readdir(dirPath, options);
}

/** Asynchronously stat a path without masking filesystem errors. */
export async function getFileStatsAsync(filePath) {
  return fs.promises.stat(filePath);
}

/**
 * Read at most `maxBytes` from the start of a file as UTF-8 text (a multi-byte
 * character cut at the end decodes as U+FFFD). For sniffing a header without
 * reading a large file whole.
 */
export async function readTextPrefixAsync(filePath, maxBytes) {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(Math.max(0, maxBytes));
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return buffer.subarray(0, offset).toString('utf8');
  } finally {
    await handle.close();
  }
}

/** Asynchronously lstat a path (a symlink is reported as itself, not followed). */
export async function getLinkStatsAsync(filePath) {
  return fs.promises.lstat(filePath);
}

/** Asynchronously test for a path while treating only absence as false. */
export async function fileExistsAsync(filePath) {
  try {
    await fs.promises.access(filePath);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

/**
 * Write a file (for non-YAML files)
 * @param {string} filePath - Full file path
 * @param {string} content - File content
 */
export function writeFile(filePath, content) {
  writeFileAtomic(filePath, content, { preserveMode: true });
}

/** Asynchronously write text, creating the parent directory first. */
export async function writeTextFileAsync(filePath, content, options = {}) {
  const dir = path.dirname(filePath);
  await fs.promises.mkdir(dir, { recursive: true });
  try {
    await fs.promises.writeFile(filePath, content, { encoding: 'utf8', ...options });
  } catch (err) {
    logPermissionError(filePath, err);
    throw err;
  }
}

/**
 * Asynchronously write text without creating a parent directory. This retains
 * Node's native ENOENT contract for adapters whose configured storage root
 * must already exist.
 */
export async function writeTextFileStrictAsync(filePath, content) {
  try {
    await fs.promises.writeFile(filePath, content, 'utf8');
  } catch (err) {
    logPermissionError(filePath, err);
    throw err;
  }
}

/** Asynchronously rename a path, preserving Node's native failure contract. */
export async function renameFileAsync(sourcePath, destinationPath) {
  await fs.promises.rename(sourcePath, destinationPath);
}

/** Create a hard link while preserving native filesystem errors. */
export async function createHardLinkAsync(sourcePath, destinationPath) {
  await fs.promises.link(sourcePath, destinationPath);
}

/** Asynchronously set a file's permission bits, preserving native filesystem errors. */
export async function changeModeAsync(filePath, mode) {
  await fs.promises.chmod(filePath, mode);
}

/** Copy one file while preserving native filesystem errors. */
export async function copyFileAsync(sourcePath, destinationPath) {
  await fs.promises.copyFile(sourcePath, destinationPath);
}

/**
 * Write text only when a destination is absent. The native EEXIST error is
 * intentionally preserved for durable claim/receipt adapters.
 */
export function writeFileExclusive(filePath, content, { mode } = {}) {
  ensureDir(path.dirname(filePath));
  const options = { encoding: 'utf8', flag: 'wx', ...(mode === undefined ? {} : { mode }) };
  return fs.writeFileSync(filePath, content, options);
}

/** Return the final byte of a regular file, or null for an absent or empty file. */
export function readLastByte(filePath) {
  let fd;
  try { fd = openFileReadOnlyNoFollow(filePath); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new Error('Expected a regular file');
    if (stat.size === 0) return null;
    const byte = Buffer.alloc(1);
    if (fs.readSync(fd, byte, 0, 1, stat.size - 1) !== 1) throw new Error('File changed during read');
    return byte[0];
  } finally { fs.closeSync(fd); }
}

/** Append text to a file, creating its parent directory if needed. */
export function appendTextFile(filePath, content, { durable = false } = {}) {
  const dir = path.dirname(filePath);
  ensureDir(dir);
  fs.appendFileSync(filePath, content, 'utf8');
  if (durable) {
    for (const target of [filePath, dir]) {
      const fd = fs.openSync(target, 'r');
      try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    }
  }
}

/** Truncate an existing file to an exact byte length. */
export function truncateFile(filePath, length) {
  fs.truncateSync(filePath, length);
}

/**
 * Atomically replace a text file by staging beside it and renaming. Readers
 * observe either the old complete file or the new complete one, never the
 * truncated middle that `writeFile` briefly exposes.
 *
 * The text counterpart to `saveYamlToPathAtomic` / `writeBinaryAtomic`; it
 * existed for YAML and for buffers but not for plain text, which pushed
 * callers back onto `node:fs` for the one case it did not cover.
 * @param {string} filePath - Full file path
 * @param {string} content - File content
 */
export function writeFileAtomic(filePath, content, { preserveMode = false } = {}) {
  const dir = path.dirname(filePath);
  ensureDir(dir);
  const stagingPath = atomicStagingPath(filePath);
  try {
    let existingMode;
    if (preserveMode) {
      try {
        existingMode = fs.statSync(filePath).mode & 0o777;
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
    fs.writeFileSync(stagingPath, content, 'utf8');
    if (existingMode !== undefined && (fs.statSync(stagingPath).mode & 0o777) !== existingMode) {
      fs.chmodSync(stagingPath, existingMode);
    }
    fs.renameSync(stagingPath, filePath);
  } catch (err) {
    try { if (fs.existsSync(stagingPath)) fs.unlinkSync(stagingPath); } catch { /* preserve original error */ }
    logPermissionError(filePath, err);
    throw err;
  }
}

/**
 * Copy a directory tree to a destination that does not exist yet — a one-time
 * migration copy. Built beside the destination and renamed into place, so a
 * crash mid-copy never leaves a half-populated destination. The source is
 * never modified. Returns true when it copied; false when the source is not a
 * directory or the destination already exists (including when another writer
 * won the race to create it).
 */
export function copyDirectoryOnce(sourceDir, destinationDir) {
  if (!dirExists(sourceDir) || fs.existsSync(destinationDir)) return false;
  fs.mkdirSync(path.dirname(destinationDir), { recursive: true });
  const staging = `${destinationDir}.copying-${process.pid}-${Date.now()}`;
  try {
    fs.cpSync(sourceDir, staging, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
    if (fs.existsSync(destinationDir)) { fs.rmSync(staging, { recursive: true, force: true }); return false; }
    fs.renameSync(staging, destinationDir);
    return true;
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    if (fs.existsSync(destinationDir)) return false;
    throw error;
  }
}

/**
 * Copy one file to a destination that does not exist yet — a one-time
 * migration copy. Staged beside the destination and hard-linked into place,
 * which fails rather than overwrites if the destination appeared meanwhile.
 * The source is never modified. Returns true when it copied.
 */
export function copyFileOnce(sourcePath, destinationPath) {
  if (!fs.existsSync(sourcePath) || fs.existsSync(destinationPath)) return false;
  fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
  const staging = `${destinationPath}.copying-${process.pid}-${Date.now()}`;
  try {
    fs.copyFileSync(sourcePath, staging, fs.constants.COPYFILE_EXCL);
    fs.linkSync(staging, destinationPath);
    return true;
  } catch (error) {
    if (error?.code === 'EEXIST' && fs.existsSync(destinationPath)) return false;
    throw error;
  } finally {
    fs.rmSync(staging, { force: true });
  }
}

/** Atomically move a prepared file into place on the same filesystem. */
export function renameFile(sourcePath, destinationPath, { durable = false } = {}) {
  fs.renameSync(sourcePath, destinationPath);
  if (durable) {
    for (const dir of new Set([path.dirname(sourcePath), path.dirname(destinationPath)])) {
      const fd = fs.openSync(dir, 'r');
      try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    }
  }
}

/** Set filesystem timestamps synchronously, preserving native errors. */
export function setFileTimes(filePath, atime, mtime) {
  fs.utimesSync(filePath, atime, mtime);
}

/**
 * Open a text/binary file for synchronous append, creating its parent
 * directory first. Kept here so adapter streaming sinks do not reach around
 * the central filesystem gateway for file-descriptor operations.
 * @param {string} filePath
 * @returns {number} file descriptor
 */
export function openFileForAppend(filePath) {
  ensureDir(path.dirname(filePath));
  return fs.openSync(filePath, 'a');
}

/** Create an append-mode write stream, creating its parent directory first. */
export function createAppendWriteStream(filePath) {
  ensureDir(path.dirname(filePath));
  return fs.createWriteStream(filePath, { flags: 'a' });
}

/** Create a write stream with caller-provided options. */
export function createWriteStream(filePath, options = undefined) {
  return options === undefined ? fs.createWriteStream(filePath) : fs.createWriteStream(filePath, options);
}

/** Create a read stream with caller-provided byte-range options. */
export function createReadStream(filePath, options = undefined) {
  return options === undefined ? fs.createReadStream(filePath) : fs.createReadStream(filePath, options);
}

/** Open a new file exclusively, preserving Node's EEXIST conflict signal. */
export function openFileExclusive(filePath) {
  ensureDir(path.dirname(filePath));
  return fs.openSync(filePath, 'wx');
}

/** Open a file descriptor without following the final symlink or blocking on a replaced FIFO. */
export function openFileReadOnlyNoFollow(filePath) {
  return fs.openSync(filePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
}

/** Inspect an open descriptor with nanosecond-resolution identity metadata. */
export function getFileDescriptorStats(fd) {
  return fs.fstatSync(fd, { bigint: true });
}

export function getFilesystemStats(directory) {
  return fs.promises.statfs(directory);
}

/** Measure writable capacity on the filesystem that contains this directory. */
export function getAvailableBytes(directory) {
  const { bsize, bavail } = fs.statfsSync(directory, { bigint: true });
  return bsize * bavail;
}

/** Persist newly created directory entries on the target filesystem. */
export function syncDirectory(directory) {
  const fd = fs.openSync(directory, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

/** Write a complete chunk to an open synchronous file descriptor. */
export function writeToFileDescriptor(fd, content) {
  const chunk = Buffer.isBuffer(content) ? content : Buffer.from(content);
  let offset = 0;
  while (offset < chunk.length) {
    const written = fs.writeSync(fd, chunk, offset, chunk.length - offset);
    if (!Number.isInteger(written) || written <= 0) {
      throw new Error(`File descriptor write made no progress at byte ${offset} of ${chunk.length}`);
    }
    offset += written;
  }
  return offset;
}

/** Close an open synchronous file descriptor. */
export function closeFileDescriptor(fd) {
  fs.closeSync(fd);
}

/** Flush an open synchronous file descriptor to durable storage. */
export function syncFileDescriptor(fd) {
  fs.fsyncSync(fd);
}

/**
 * Load YAML from a full path (when extension is already known)
 * @param {string} filePath - Full file path with extension
 * @returns {any|null} Parsed content, or null if doesn't exist
 */
export function loadYamlFromPath(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const content = fs.readFileSync(filePath, 'utf8');
    return yaml.load(content);
  } catch {
    return null;
  }
}

/**
 * Async twin of loadYamlFromPath: parsed YAML, or null when the file is
 * missing, unreadable or not valid YAML. Never blocks the event loop on the read.
 * @param {string} filePath - Full path with extension
 * @returns {Promise<any|null>}
 */
export async function loadYamlFromPathAsync(filePath) {
  try {
    return yaml.load(await fs.promises.readFile(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Load YAML from a known path without hiding read or parse failures.
 *
 * Use this when a caller must distinguish a missing file from corrupt or
 * unreadable data. `ENOENT` is deliberately left intact for the caller to
 * interpret; every other error is likewise preserved for logging or recovery.
 *
 * @param {string} filePath - Full path with extension
 * @returns {any} Parsed YAML content
 * @throws {Error} If the file cannot be read or parsed
 */
export function readYamlFromPath(filePath) {
  return yaml.load(fs.readFileSync(filePath, 'utf8'));
}

/** readYamlFromPath, parsed again only when the file has changed (see loadYamlCached). */
export function readYamlFromPathCached(filePath) {
  return loadYamlCachedResolved(filePath);
}

/**
 * Save YAML to a full path (when extension is already known). Atomic: readers
 * never observe a partial document.
 * @param {string} filePath - Full file path with extension
 * @param {any} content - Content to serialize
 * @param {Object} options - js-yaml dump options
 */
export function saveYamlToPath(filePath, content, options = {}) {
  saveYamlToPathAtomic(filePath, content, { preserveMode: true, ...options });
}

/** Rename succeeded, but persistence of the new directory entry is uncertain. */
export class AtomicWriteSyncError extends Error {
  constructor(cause) {
    super('Directory sync failed after atomic replacement', { cause });
    this.name = 'AtomicWriteSyncError';
    this.code = cause?.code;
  }
}

/**
 * Atomically replace a YAML file by staging beside it and renaming. Readers
 * observe either the old complete document or the new complete document.
 * Refuses to detach a symbolic link at the destination.
 * @param {Object} options
 * @param {boolean} options.preserveMode Preserve an existing target's POSIX mode bits.
 * @param {number} [options.fileMode] Mode for all writes, including replacements.
 * @param {number} [options.newFileMode] Mode for a target that does not exist yet (e.g. 0o600).
 */
export function saveYamlToPathAtomic(filePath, content, options = {}) {
  const { durable = false, preserveMode = false, newFileMode, fileMode, ...yamlOptions } = options;
  const dir = path.dirname(filePath);
  ensureDir(dir);
  const stagingPath = atomicStagingPath(filePath);
  try {
    let existingMode = fileMode;
    if (preserveMode) {
      try {
        existingMode = fs.statSync(filePath).mode & 0o777;
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
    if (existingMode === undefined && newFileMode !== undefined && !fs.existsSync(filePath)) {
      existingMode = newFileMode;
    }

    const yamlContent = yaml.dump(content, { lineWidth: -1, ...yamlOptions });
    fs.writeFileSync(
      stagingPath,
      yamlContent,
      existingMode === undefined ? 'utf8' : { encoding: 'utf8', mode: existingMode }
    );
    if (existingMode !== undefined && (fs.statSync(stagingPath).mode & 0o777) !== existingMode) {
      fs.chmodSync(stagingPath, existingMode);
    }
    if (durable) {
      const fd = fs.openSync(stagingPath, 'r');
      try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    }
    // A linked record can be read, but rename would silently separate it
    // from its original. Check the directory entry at publication time.
    rejectYamlLink(filePath);
    fs.renameSync(stagingPath, filePath);
    if (durable) {
      try {
        const fd = fs.openSync(dir, 'r');
        try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      } catch (error) {
        throw new AtomicWriteSyncError(error);
      }
    }
  } catch (err) {
    try { if (fs.existsSync(stagingPath)) fs.unlinkSync(stagingPath); } catch { /* preserve original error */ }
    logPermissionError(filePath, err);
    throw err;
  }
}

/**
 * Delete a file if it exists
 * @param {string} filePath - Full file path
 * @returns {boolean} True if file was deleted, false if didn't exist
 */
export function deleteFile(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** Delete one path while preserving native filesystem errors for the caller. */
export function deleteFileStrict(filePath, { durable = false } = {}) {
  fs.unlinkSync(filePath);
  if (durable) {
    const fd = fs.openSync(path.dirname(filePath), 'r');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  }
}

/** Asynchronously delete one path while preserving native filesystem errors. */
export async function deleteFileStrictAsync(filePath) {
  await fs.promises.unlink(filePath);
}

/** Rollback may remove only directories it created that are still empty. */
export function removeEmptyDirectory(dirPath) {
  try {
    fs.rmdirSync(dirPath);
    syncDirectory(path.dirname(dirPath));
  } catch (error) {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
  }
}

/** Asynchronously remove a file, optionally treating absence as success. */
export async function removeFileAsync(filePath, { force = false } = {}) {
  await fs.promises.rm(filePath, { force });
}

/**
 * Delete a YAML file (tries both .yml and .yaml extensions)
 * @param {string} basePath - Path without extension
 * @returns {boolean} True if any file was deleted
 */
export function deleteYaml(basePath) {
  const ymlDeleted = deleteFile(`${basePath}.yml`);
  const yamlDeleted = deleteFile(`${basePath}.yaml`);
  return ymlDeleted || yamlDeleted;
}

/**
 * Delete a directory and all its contents recursively
 * @param {string} dirPath - Directory path
 * @returns {boolean} True if directory was deleted, false if didn't exist
 */
export function deleteDir(dirPath) {
  try {
    if (!fs.existsSync(dirPath)) return false;
    fs.rmSync(dirPath, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

/** Asynchronously delete a directory tree, preserving native failures. */
export async function deleteDirAsync(dirPath, { force = false } = {}) {
  await fs.promises.rm(dirPath, { recursive: true, force });
}

/**
 * Write binary data to a file
 * @param {string} filePath - Full file path
 * @param {Buffer} buffer - Binary data
 */
export function writeBinary(filePath, buffer) {
  const dir = path.dirname(filePath);
  ensureDir(dir);
  try {
    fs.writeFileSync(filePath, buffer);
  } catch (err) {
    logPermissionError(filePath, err);
    throw err;
  }
}

/**
 * Write the next version of a text file beside it without holding the event
 * loop. Nothing changes until `commit()`, a single synchronous rename, so a
 * caller can prepare several files and then replace them all in one step.
 * After a durable commit the directory still needs `syncDirectoryAsync`.
 * @param {string} filePath - Full file path
 * @param {Iterable<string>} pieces - the content, in order
 * @returns {Promise<{ commit: () => void, discard: () => Promise<void> }>}
 */
export async function stageFileAsync(filePath, pieces, { durable = false, preserveMode = false } = {}) {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  const stagingPath = atomicStagingPath(filePath);
  const discard = () => fs.promises.rm(stagingPath, { force: true });
  let handle;
  try {
    let mode;
    if (preserveMode) {
      try { mode = (await fs.promises.stat(filePath)).mode & 0o777; }
      catch (err) { if (err.code !== 'ENOENT') throw err; }
    }
    handle = await fs.promises.open(stagingPath, 'wx', mode);
    let waiting = [];
    let size = 0;
    const flush = async () => {
      await handle.writeFile(waiting.join(''), 'utf8');
      waiting = [];
      size = 0;
    };
    for (const piece of pieces) {
      waiting.push(piece);
      size += piece.length;
      if (size >= STAGED_WRITE_CHARS) await flush();
    }
    await flush();
    if (mode !== undefined && ((await handle.stat()).mode & 0o777) !== mode) await handle.chmod(mode);
    if (durable) await handle.sync();
    await handle.close();
  } catch (err) {
    await handle?.close().catch(() => {});
    await discard().catch(() => {});
    logPermissionError(filePath, err);
    throw err;
  }
  return { commit: () => fs.renameSync(stagingPath, filePath), discard };
}
const STAGED_WRITE_CHARS = 256 * 1024;

/** `syncDirectory` without holding the event loop. */
export async function syncDirectoryAsync(directory) {
  const handle = await fs.promises.open(directory, 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}

/** Atomically replace a binary file using a same-directory staging file. */
export function writeBinaryAtomic(filePath, buffer, { durable = false, mode, directoryMode, preserveMode = false } = {}) {
  const dir = path.dirname(filePath);
  const newDirectories = [];
  if (durable) {
    for (let current = dir; !fs.existsSync(current); current = path.dirname(current)) newDirectories.push(current);
  }
  ensureDir(dir, { mode: directoryMode });
  const stagingPath = atomicStagingPath(filePath);
  try {
    const previous = preserveMode ? getLinkStatsIfPresent(filePath) : null;
    const existingMode = previous?.isFile() ? previous.mode & 0o777 : undefined;
    const createMode = existingMode ?? mode;
    fs.writeFileSync(stagingPath, buffer, createMode === undefined ? undefined : { mode: createMode });
    // Creation applies the process umask. Restore only an existing file's bits.
    if (existingMode !== undefined) fs.chmodSync(stagingPath, existingMode);
    if (durable) {
      const fd = fs.openSync(stagingPath, 'r');
      try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    }
    fs.renameSync(stagingPath, filePath);
    if (durable) {
      // A durable new game also needs its ancestor directory entries persisted.
      for (const directory of new Set([dir, ...newDirectories.map(value => path.dirname(value))])) {
        const fd = fs.openSync(directory, 'r');
        try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      }
    }
  } catch (err) {
    try { if (fs.existsSync(stagingPath)) fs.unlinkSync(stagingPath); } catch { /* preserve original error */ }
    logPermissionError(filePath, err);
    throw err;
  }
}

/**
 * Read binary data from a file
 * @param {string} filePath - Full file path
 * @returns {Buffer|null} File content as Buffer, or null if doesn't exist
 */
export function readBinary(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath);
  } catch {
    return null;
  }
}

/** Read binary content without masking missing, permission, or I/O errors. */
export function readBinaryFromPath(filePath) {
  return fs.readFileSync(filePath);
}

/** Asynchronously read binary content without masking filesystem errors. */
export async function readBinaryFromPathAsync(filePath) {
  return fs.promises.readFile(filePath);
}

/** Asynchronously write binary data, creating the parent directory first. */
export async function writeBinaryAsync(filePath, buffer) {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  try {
    await fs.promises.writeFile(filePath, buffer);
  } catch (err) {
    logPermissionError(filePath, err);
    throw err;
  }
}

/** Asynchronously create a binary file exclusively, preserving EEXIST. */
export async function writeBinaryExclusiveAsync(filePath, buffer) {
  await fs.promises.writeFile(filePath, buffer, { flag: 'wx' });
}

/**
 * Write binary content only if the destination does not already exist.
 * The caller receives Node's EEXIST error, which is important for immutable
 * artifact stores that distinguish a replay from a newly-created artifact.
 */
export function writeBinaryExclusive(filePath, buffer, { mode, durable = false } = {}) {
  const directory = path.dirname(filePath);
  ensureDir(directory);
  if (!durable) return fs.writeFileSync(filePath, buffer, { flag: 'wx', ...(mode === undefined ? {} : { mode }) });
  const descriptor = fs.openSync(filePath, 'wx', mode);
  try {
    fs.writeFileSync(descriptor, buffer);
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
  syncDirectory(directory);
}

function atomicStagingPath(filePath) {
  return `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * Get the basename of a file path
 * @param {string} filePath - Full file path
 * @returns {string} Filename without directory
 */
export function getBasename(filePath) {
  return path.basename(filePath);
}

/**
 * Check if a path is a file (not directory)
 * @param {string} filePath - Path to check
 * @returns {boolean}
 */
export function isFile(filePath) {
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/**
 * Get file stats
 * @param {string} filePath - File path
 * @returns {fs.Stats|null}
 */
export function getStats(filePath) {
  try {
    return fs.statSync(filePath);
  } catch {
    return null;
  }
}

const ABSENT_CODES = new Set(['ENOENT', 'ENOTDIR']);

function cannotTell(reason) {
  return Object.assign(new Error(`Absence cannot be told: ${reason}`), { code: 'cannot_tell' });
}

/** 'absent' (ENOENT/ENOTDIR) or 'present'; any other error is thrown. */
async function pathState(filePath) {
  try {
    await fs.promises.stat(filePath);
    return 'present';
  } catch (error) {
    if (ABSENT_CODES.has(error?.code)) return 'absent';
    throw error;
  }
}

/** Whether a folder holds a file numbered `prefix` (as findFileByPrefix matches it). */
async function prefixedState({ dir, prefix, extensions }) {
  let names;
  try {
    names = await fs.promises.readdir(dir);
  } catch (error) {
    if (ABSENT_CODES.has(error?.code)) return 'absent';
    throw error;
  }
  const wanted = String(prefix).replace(/^0+/, '') || '0';
  const found = names.some((name) => {
    if (name.startsWith('._') || !extensions.some((ext) => name.endsWith(ext))) return false;
    const digits = name.match(/^(\d+)/)?.[1];
    return digits !== undefined && (digits.replace(/^0+/, '') || '0') === wanted;
  });
  return found ? 'present' : 'absent';
}

/** How long a root's health (readable and not empty, or the error) is kept. */
const ROOT_HEALTH_KEPT_MS = 30 * 1000;
/** The whole check gives up after this, as unreachable: a stuck mount never answers. */
const ABSENCE_CHECK_MS = 1000;
/** Root path → { at, error }. */
const rootHealth = new Map();
/** Root path → the one root check under way (resolves with its error, or null). */
const rootChecks = new Map();

/** Null when the root is a readable folder with an entry; the error otherwise. Reads one entry only. */
async function readRootHealth(root) {
  try {
    const dir = await fs.promises.opendir(root);
    try {
      const first = await dir.read();
      if (first) return null;
    } finally {
      await dir.close();
    }
    return Object.assign(new Error(`Empty store root (an unmounted mountpoint?): ${root}`), { code: 'EMPTY_ROOT' });
  } catch (error) {
    return error;
  }
}

function keptHealth(root) {
  const kept = rootHealth.get(root);
  return kept && Date.now() - kept.at < ROOT_HEALTH_KEPT_MS ? kept : null;
}

/**
 * The root check under way, or a new one. Only one runs per root: on a hung
 * mount each opendir holds a libuv thread until the mount answers. A late
 * answer does not replace a timeout still kept.
 */
function rootCheck(root) {
  const running = rootChecks.get(root);
  if (running) return running;
  const check = readRootHealth(root).then((error) => {
    rootChecks.delete(root);
    if (!keptHealth(root)?.timedOut) rootHealth.set(root, { at: Date.now(), error });
    return error;
  });
  rootChecks.set(root, check);
  return check;
}

/**
 * Throws unless the root is a readable folder holding at least one entry;
 * kept for 30 s. A root whose check outlives the deadline is kept as
 * ETIMEDOUT from that moment, so later misses answer at once.
 */
async function checkRoot(root, deadline) {
  const kept = keptHealth(root);
  if (kept) {
    if (kept.error) throw kept.error;
    return;
  }
  let error;
  try {
    error = await Promise.race([rootCheck(root), deadline.promise]);
  } catch (timeout) {
    rootHealth.set(root, { at: Date.now(), error: timeout, timedOut: true });
    throw timeout;
  }
  if (error) throw error;
}

/** A promise that rejects with ETIMEDOUT after `ms`; `cancel` stops it. */
function absenceDeadline(ms) {
  let timer;
  const promise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(Object.assign(new Error(`Absence check took over ${ms} ms`), { code: 'ETIMEDOUT' }));
    }, ms);
  });
  promise.catch(() => {});
  return { promise, cancel: () => clearTimeout(timer) };
}

/**
 * For a file-backed source that found nothing: proves the item absent, or
 * throws. Each root must be a readable folder with at least one entry (a
 * dropped NFS mount leaves an empty mountpoint behind). The item's own
 * candidates (`paths`, and `prefixed` numbered files) must all be missing
 * (ENOENT/ENOTDIR), and there must be at least one: a candidate that exists
 * (an unreadable or unsupported file) or none to check throws `cannot_tell`.
 * Any other error (EIO, ESTALE, EACCES, ETIMEDOUT: an unavailable mount) is
 * thrown as it is. A throw means the caller answers "could not be reached",
 * never "gone".
 *
 * Asynchronous throughout, so a stuck mount never blocks the process; a
 * root's health is kept for 30 s, one root check runs per root at a time,
 * and the whole check gives up after 1 s (ETIMEDOUT), which is then kept as
 * that root's health.
 * @param {{roots?: string[], paths?: string[],
 *   prefixed?: Array<{dir: string, prefix: string, extensions: string[]}>}} where
 * @param {{timeoutMs?: number}} [options]
 */
export async function confirmAbsent(where = {}, { timeoutMs = ABSENCE_CHECK_MS } = {}) {
  const deadline = absenceDeadline(timeoutMs);
  try {
    return await Promise.race([checkAbsent(where, deadline), deadline.promise]);
  } finally {
    deadline.cancel();
  }
}

/** Roots first: no candidate is stat'ed until every root is known healthy. */
async function checkAbsent({ roots = [], paths = [], prefixed = [] }, deadline) {
  for (const root of roots.filter(Boolean)) {
    await checkRoot(root, deadline);
  }
  const states = await Promise.all([
    ...paths.filter(Boolean).map(pathState),
    ...prefixed.map(prefixedState),
  ]);
  if (!states.length) throw cannotTell('no candidate to check');
  if (states.includes('present')) throw cannotTell('a candidate exists');
}

/** Inspect the path itself with exact device and inode numbers, preserving errors. */
export function getLinkStats(filePath) {
  return fs.lstatSync(filePath, { bigint: true });
}

/** Inspect the directory entry itself. Only an absent entry counts as missing. */
export function getLinkStatsIfPresent(filePath, options) {
  try {
    return fs.lstatSync(filePath, options);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** Read filesystem metadata while preserving native filesystem errors. */
export function getFileStats(filePath) {
  return fs.statSync(filePath);
}

/**
 * Resolve a path through symlinks. Returns null when it cannot be resolved so
 * callers that intentionally tolerate a vanished/unreadable path can retain
 * their existing fallback behavior.
 */
export function resolveRealPath(filePath) {
  try {
    return fs.realpathSync(filePath);
  } catch {
    return null;
  }
}

/**
 * List directory entries (files and dirs)
 * @param {string} dirPath - Directory path
 * @returns {string[]} Array of entry names
 */
export function listEntries(dirPath) {
  if (!fs.existsSync(dirPath)) return [];
  return fs.readdirSync(dirPath);
}

/**
 * List directories matching a pattern
 * @param {string} dirPath - Directory to search
 * @param {RegExp} pattern - Pattern to match directory names
 * @returns {string[]} Matching directory names
 */
export function listDirsMatching(dirPath, pattern) {
  return listDirs(dirPath).filter(d => pattern.test(d));
}

/**
 * Find a file by numeric prefix in a directory.
 * Files are named like "0017-some-title.ext" and matched by prefix "17" or "0017".
 * @param {string} dirPath - Directory to search
 * @param {string|number} prefix - Numeric prefix to match (e.g., '17', '0017', '017', 17)
 * @param {string|string[]} extensions - File extension(s) to match (e.g., '.yml' or ['.yml', '.yaml'])
 * @returns {string|null} Full path to matching file, or null if not found
 */
// mtime-keyed directory-listing cache: dirPath -> { mtimeMs, files }.
// findFileByPrefix is called once per item for both the YAML and the media
// lookup, so a large readalong watchlist re-readdir'd the same 921-entry
// scripture directory hundreds of times. Caching the raw listing (invalidated
// when the directory mtime changes — i.e. a file is added/removed) collapses
// that to one read per directory per change.
const _dirListCache = new Map();

function _readdirCached(dirPath) {
  const stat = getStats(dirPath);
  if (!stat || !stat.isDirectory()) return null;
  const cached = _dirListCache.get(dirPath);
  if (cached && cached.mtimeMs === stat.mtimeMs) return cached.files;
  const files = fs.readdirSync(dirPath);
  _dirListCache.set(dirPath, { mtimeMs: stat.mtimeMs, files });
  return files;
}

export function findFileByPrefix(dirPath, prefix, extensions) {
  const all = _readdirCached(dirPath);
  if (!all) return null;

  // Normalize prefix: remove leading zeros for comparison
  const normalizedPrefix = String(prefix).replace(/^0+/, '') || '0';

  // Normalize extensions to array
  const extArray = Array.isArray(extensions) ? extensions : [extensions];

  const files = all.filter(f => {
    if (f.startsWith('._')) return false;
    return extArray.some(ext => f.endsWith(ext));
  });

  const match = files.find(file => {
    // Extract leading digits from filename
    const m = file.match(/^(\d+)/);
    if (!m) return false;
    // Remove leading zeros for comparison
    const fileNum = m[1].replace(/^0+/, '') || '0';
    return fileNum === normalizedPrefix;
  });

  return match ? path.join(dirPath, match) : null;
}

/**
 * Find a YAML file by numeric prefix in a directory.
 * Files are named like "0017-some-title.yml" and matched by prefix "17" or "0017".
 * @param {string} dirPath - Directory to search
 * @param {string|number} prefix - Numeric prefix to match (e.g., '17', '0017', '017', 17)
 * @returns {string|null} Full path to matching file, or null if not found
 */
export function findYamlByPrefix(dirPath, prefix) {
  return findFileByPrefix(dirPath, prefix, ['.yml', '.yaml']);
}

/**
 * Find a media file by numeric prefix in a directory.
 * Files are named like "0017-some-title.mp3" and matched by prefix "17" or "0017".
 * @param {string} dirPath - Directory to search
 * @param {string|number} prefix - Numeric prefix to match
 * @returns {string|null} Full path to matching file, or null if not found
 */
export function findMediaFileByPrefix(dirPath, prefix) {
  return findFileByPrefix(dirPath, prefix, ['.mp3', '.m4a', '.wav', '.flac', '.ogg']);
}

/**
 * Load a YAML file by numeric prefix in a directory.
 * Combines findYamlByPrefix with YAML parsing.
 * @param {string} dirPath - Directory to search
 * @param {string|number} prefix - Numeric prefix to match
 * @returns {any|null} Parsed YAML content, or null if not found
 */
export function loadYamlByPrefix(dirPath, prefix) {
  const filePath = findYamlByPrefix(dirPath, prefix);
  if (!filePath) return null;
  return loadYamlFromPath(filePath);
}

// ============================================================
// Image operations
// ============================================================

/**
 * Save an image from a URL to the local filesystem.
 * Mirrors legacy io.mjs saveImage behavior:
 * - Creates directory if needed
 * - Skips download if file exists and is < 24 hours old
 * - Downloads as stream and saves as .jpg
 *
 * @param {string} url - Source URL of the image
 * @param {string} baseDir - Base directory for images (e.g., media/img)
 * @param {string} folder - Subfolder name (e.g., 'lists', 'shopping')
 * @param {string} uid - Unique identifier for the file (becomes filename)
 * @returns {Promise<string|false>} File path on success, false on failure
 */
export async function saveImage(url, baseDir, folder, uid) {
  if (!url) return false;

  const filePath = path.join(baseDir, folder, `${uid}.jpg`);
  const dirPath = path.dirname(filePath);

  // Ensure directory exists
  ensureDir(dirPath);

  // Check if file already exists and is fresh (< 24 hours old)
  if (fs.existsSync(filePath)) {
    try {
      const stats = fs.statSync(filePath);
      const fileAgeMs = Date.now() - stats.mtimeMs;
      const oneDayMs = 24 * 60 * 60 * 1000;
      if (fileAgeMs < oneDayMs) {
        return filePath; // Skip download, file is fresh
      }
    } catch {
      // Stats failed, proceed with download
    }
  }

  try {
    const response = await axios({
      method: 'get',
      url: url,
      responseType: 'stream',
    });

    const writer = fs.createWriteStream(filePath);
    response.data.pipe(writer);

    return new Promise((resolve, reject) => {
      writer.on('finish', () => resolve(filePath));
      writer.on('error', reject);
    });
  } catch {
    return false;
  }
}

/**
 * Create an IO adapter with saveImage bound to a specific media directory.
 * Useful for passing to harvesters that expect io.saveImage(url, folder, uid).
 *
 * @param {string} mediaImgDir - Base directory for images (e.g., '/data/media/img')
 * @returns {Object} IO adapter with saveImage method
 */
export function createImageIO(mediaImgDir) {
  return {
    /**
     * Save image to folder/uid.jpg under the configured media directory
     * @param {string} url - Source URL
     * @param {string} folder - Subfolder name
     * @param {string} uid - Unique ID (filename without extension)
     * @returns {Promise<string|false>}
     */
    saveImage: (url, folder, uid) => saveImage(url, mediaImgDir, folder, uid),
  };
}

// ============================================================
// Strict primitives for repair/backup CLIs (native errors preserved)
// ============================================================

/**
 * Create a directory, preserving native errors. Without `recursive`, an
 * existing directory throws EEXIST, which "never overwrite an earlier backup"
 * callers rely on (unlike `ensureDir`, which is a no-op when present).
 */
export function makeDirStrict(dirPath, { recursive = false, mode } = {}) {
  return fs.mkdirSync(dirPath, { recursive, ...(mode === undefined ? {} : { mode }) });
}

/** Copy one file, failing with EEXIST when the destination already exists. */
export function copyFileExclusive(sourcePath, destinationPath) {
  fs.copyFileSync(sourcePath, destinationPath, fs.constants.COPYFILE_EXCL);
}

/** Create a uniquely named temporary directory (sync); `prefix` is a full path prefix. */
export function makeTempDirSync(prefix) {
  return fs.mkdtempSync(prefix);
}

/** Resolve a path through symlinks, throwing when it cannot be resolved. */
export function resolveRealPathStrict(filePath) {
  return fs.realpathSync(filePath);
}

/** Read the first `maxBytes` bytes of a file as a Buffer (byte-exact; errors preserved). */
export async function readBytesPrefixAsync(filePath, maxBytes) {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(Math.max(0, maxBytes));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

export function readOwnedPrivateText(filePath, { uid, maxBytes }) {
  const flags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
  const fd = fs.openSync(filePath, flags);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.uid !== uid || (stat.mode & 0o077) !== 0 || stat.nlink !== 1 || stat.size > maxBytes) {
      throw new Error('Invalid private file');
    }
    const buffer = Buffer.alloc(maxBytes + 1);
    const length = fs.readSync(fd, buffer, 0, buffer.length, 0);
    if (length > maxBytes) throw new Error('Invalid private file');
    return buffer.subarray(0, length).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

/** Read a small owner-only regular file, refusing links and any replacement during the read. */
export function readOwnedPrivateFile(filePath, { maxBytes = 65536, identity = null } = {}) {
  const refuse = () => { throw new Error('private file required'); };
  if (!path.isAbsolute(filePath) || fs.realpathSync(filePath) !== filePath) refuse();
  const before = fs.lstatSync(filePath, { bigint: true });
  if (!before.isFile()) refuse();
  const descriptor = fs.openSync(filePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const inspect = () => {
      const stat = fs.fstatSync(descriptor, { bigint: true });
      const current = fs.lstatSync(filePath, { bigint: true });
      const id = `${stat.dev}:${stat.ino}`;
      if (!stat.isFile() || stat.nlink !== 1n || stat.uid !== BigInt(process.getuid())
        || (stat.mode & 0o077n) !== 0n || stat.size > BigInt(maxBytes)
        || [before, current].some((other) => other.dev !== stat.dev || other.ino !== stat.ino)
        || (identity && id !== identity)) refuse();
      return id;
    };
    const id = inspect();
    const buffer = Buffer.alloc(maxBytes + 1);
    let length = 0;
    while (length < buffer.length) {
      const count = fs.readSync(descriptor, buffer, length, buffer.length - length, null);
      if (!count) break;
      length += count;
    }
    if (length > maxBytes) refuse();
    inspect();
    return { bytes: buffer.subarray(0, length), identity: id };
  } finally {
    fs.closeSync(descriptor);
  }
}
