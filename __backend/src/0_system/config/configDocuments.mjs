import path from 'node:path';
import { getLinkStatsIfPresent, readTextFromPath } from '../utils/FileIO.mjs';
import { isRecord } from '../utils/canonicalJson.mjs';
import { appConfigProblem, decodeConfigYaml, RecursiveAliasError } from '../utils/appConfigValidation.mjs';
import { ConfigValidationError } from './configValidator.mjs';
import { resolveAppConfigRefs } from './resolveYamlRefs.mjs';

// Track provenance without putting paths or internal flags in the config
// snapshot. Legacy-only snapshots must survive a missing registered file.
const registeredValues = new WeakSet();
export function isRegisteredAppValue(value) {
  return registeredValues.has(value);
}

function existingFile(file) {
  return getLinkStatsIfPresent(file) ? file : null;
}

// A dangling link still owns its name. Writers must select the same file as
// readers and let its read fail before attempting to replace either sibling.
export function resolveAppConfigFile(base) {
  return existingFile(base + '.yml') ?? existingFile(base + '.yaml');
}

// A null result means the file itself was absent. A present YAML null, an
// unreadable parent and a parser failure must never trigger a legacy fallback.
export function readDocument(input, { appBase = false } = {}) {
  let file;
  let text;
  try {
    file = appBase ? resolveAppConfigFile(input) : existingFile(input);
    if (!file) return null;
    text = readTextFromPath(file);
  } catch (error) {
    // A failed lstat has no selected file yet. Report only a known candidate.
    file ??= appBase ? input + (error.path === input + '.yaml' ? '.yaml' : '.yml') : input;
    return { file, problem: { code: 'config.read.failed', key: '$', remedy: 'Check the file, parent directories and read permissions.' } };
  }
  try {
    return { file, value: decodeConfigYaml(text) };
  } catch (error) {
    // Parser messages and marks can contain the complete source document.
    const location = error.mark ? { line: error.mark.line + 1, column: error.mark.column + 1 } : {};
    const remedy = error instanceof RecursiveAliasError ? error.message : 'Correct the YAML syntax.';
    return { file, problem: { code: 'config.yaml.invalid', key: '$', remedy, ...location } };
  }
}

export function readCoreDocument(file) {
  const doc = readDocument(file);
  if (!doc) return null;
  if (!isRecord(doc.value)) {
    const message = doc.problem?.remedy ?? 'Expected a YAML mapping.';
    throw new ConfigValidationError([{ path: file, message }]);
  }
  return doc.value;
}

// School treats a non-list device policy as unconfigured, but honors a
// parent's force override independently. Keep that override in effect.
function isolateProblem(app, value, problem) {
  if (app === 'school' && problem.key === 'gate.devices') {
    const gate = { ...value.gate };
    delete gate.devices;
    return { ...value, gate };
  }
  return null;
}

/** Optional files outside the registered paths do not expand references.
 * Unregistered legacy documents keep their original owner-defined shapes. */
export function readOptionalDocument(dataDir, file, app, warnings, { mapping = false, fallback, appBase = false } = {}) {
  let doc = readDocument(file, { appBase });
  if (!doc && fallback) doc = readDocument(fallback);
  if (!doc) return null;
  const problem = doc.problem ?? (mapping && appConfigProblem(app, doc.value));
  if (!problem) return doc.value;
  warnings.push({ app, path: path.relative(dataDir, doc.file).split(path.sep).join('/'), ...problem });
  return isolateProblem(app, doc.value, problem);
}

/** Shared registered-file precedence and decoding for boot and live reload. */
export function readHouseholdApp({ dataDir, folderName, app, base }) {
  const householdDir = path.join(dataDir, folderName);
  const doc = readDocument(base, { appBase: true });
  if (!doc) return null;
  const { file } = doc;
  const location = { app, path: path.relative(dataDir, file).split(path.sep).join('/') };
  let referenceProblem;
  const value = doc.problem ? null : resolveAppConfigRefs(doc.value, {
    file, householdDir,
    readYaml: target => readDocument(target)?.value,
    logger: {
      warn(code) {
        referenceProblem ??= { code, key: '$ref', remedy: 'Check the relative YAML reference and its target inside the household folder.' };
      },
    },
  });
  const problem = doc.problem ?? appConfigProblem(app, value);
  const issue = referenceProblem ?? problem;
  const settings = problem ? isolateProblem(app, value, problem) : value;
  if (settings) registeredValues.add(settings);
  return {
    value: settings,
    warning: issue ? { ...location, ...issue } : null,
  };
}
