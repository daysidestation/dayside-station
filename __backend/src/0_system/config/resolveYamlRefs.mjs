/**
 * YAML $ref resolution for household app configs.
 *
 * A config can hand a piece of policy to its own file, so that piece can be
 * edited and versioned on its own:
 *
 *   # media/config.yml
 *   continue_watching:
 *     $ref: continue-watching.yml
 *
 * The mapping is replaced by the referenced file's document. Only a mapping
 * whose ONLY key is `$ref` counts; a `$ref` beside other keys is left as
 * written, because merging the two would make it unclear which file owns a key.
 *
 * Every failure resolves to null with a warning instead of throwing: one bad
 * reference should cost the app that one setting, not the whole config load.
 *
 * Symlinks are not resolved before the root check; these are files the owner
 * writes.
 *
 * Writers must edit the original document. Serializing this expanded
 * projection inlines the referenced file and loses the `$ref`.
 */

import path from 'path';

const DEFAULT_MAX_DEPTH = 8;
const REF_PATTERN = /\.ya?ml$/i;

/**
 * @param {unknown} doc - a loaded YAML document
 * @param {{file: string, rootDir: string, readYaml: (p: string) => unknown, logger?: {warn?: Function}, maxDepth?: number}} opts
 *   `file`: absolute path doc was read from (refs resolve against its directory); `rootDir`: refs may not resolve outside it
 * @returns {unknown} doc with every `{ $ref: '<relative>.yml' }` mapping replaced by that file's (resolved) document
 */
export function resolveYamlRefs(doc, opts) {
  try {
    const { file, rootDir, readYaml, logger = console, maxDepth = DEFAULT_MAX_DEPTH } = opts ?? {};
    if (!file || !rootDir || typeof readYaml !== 'function') return doc;
    const ctx = { rootDir: path.resolve(rootDir), readYaml, logger, maxDepth };
    return walk(doc, path.resolve(file), [path.resolve(file)], ctx);
  } catch {
    return doc;
  }
}

/**
 * The one way a household app config gets its refs resolved, shared by the
 * boot loader and the runtime reload so the two cannot drift. Refs may not
 * leave the household folder.
 * @param {unknown} doc
 * @param {{file: string, householdDir: string, readYaml: (p: string) => unknown, logger?: {warn?: Function}}} opts
 * @returns {unknown}
 */
export function resolveAppConfigRefs(doc, { file, householdDir, readYaml, logger } = {}) {
  return resolveYamlRefs(doc, { file, rootDir: householdDir, readYaml, logger });
}

// Only plain mappings are rebuilt. js-yaml hands back Dates for unquoted
// timestamps, and rebuilding one from its (empty) own keys would turn it into {}.
function isPlainObject(node) {
  if (!node || typeof node !== 'object') return false;
  const proto = Object.getPrototypeOf(node);
  return proto === Object.prototype || proto === null;
}

function isRef(node) {
  const keys = Object.keys(node);
  return keys.length === 1 && keys[0] === '$ref';
}

function isFollowable(ref) {
  return typeof ref === 'string' && REF_PATTERN.test(ref);
}

// `chain` holds the files on the current path from the root config down, so a
// file referenced twice by siblings is fine while a file referencing its own
// ancestor is a cycle.
function walk(node, file, chain, ctx) {
  if (Array.isArray(node)) return node.map(item => walk(item, file, chain, ctx));
  if (!isPlainObject(node)) return node;
  if (isRef(node)) {
    // Still a reference, just one that cannot be followed; a bare `{ $ref }`
    // left in place would be unreadable to every consumer.
    if (!isFollowable(node.$ref)) return warn(ctx, 'config.ref.invalid', { file, ref: node.$ref });
    return follow(node.$ref, file, chain, ctx);
  }

  // fromEntries defines own properties, so a YAML key named __proto__ survives
  // where `out[key] =` would set the prototype instead.
  return Object.fromEntries(
    Object.entries(node).map(([key, value]) => [key, walk(value, file, chain, ctx)]),
  );
}

function follow(ref, file, chain, ctx) {
  const info = { file, ref };

  if (path.isAbsolute(ref)) return warn(ctx, 'config.ref.outside_root', info);
  const target = path.resolve(path.dirname(file), ref);
  const rel = path.relative(ctx.rootDir, target);
  // Compare path segments, not a prefix: `..odd.yml` is a file inside the root.
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return warn(ctx, 'config.ref.outside_root', info);

  if (chain.includes(target)) return warn(ctx, 'config.ref.cycle', { ...info, chain });
  // The root config is chain[0], so chain.length is how many refs deep the
  // target would sit.
  if (chain.length > ctx.maxDepth) return warn(ctx, 'config.ref.too_deep', { ...info, maxDepth: ctx.maxDepth });

  let loaded;
  try {
    loaded = ctx.readYaml(target);
  } catch (err) {
    return warn(ctx, 'config.ref.unreadable', { ...info, error: err?.message });
  }
  if (loaded === null || loaded === undefined) return warn(ctx, 'config.ref.unreadable', info);

  return walk(loaded, target, [...chain, target], ctx);
}

function warn(ctx, event, data) {
  try {
    ctx.logger?.warn?.(event, data);
  } catch {
    // A logger that throws must not turn a bad reference into a failed load.
  }
  return null;
}
