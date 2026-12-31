import path from 'node:path';

const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

/** Every absolute file written anywhere in a household definition. */
function absoluteFiles(value, found = new Set()) {
  if (typeof value === 'string') {
    const file = value.startsWith('file:') ? value.slice(5) : value;
    if (path.isAbsolute(file)) found.add(file);
  } else if (value && typeof value === 'object') {
    for (const entry of Object.values(value)) absoluteFiles(entry, found);
  }
  return found;
}

/**
 * Which files a channel may open: those inside the media and programs folders,
 * plus absolute paths the household wrote into its own config or programs.
 *
 * @param {Object} options
 * @param {string} options.mediaBasePath
 * @param {string} options.programsBasePath
 * @param {() => Object} [options.loadConfig] - the household's livestream config
 */
export function createMediaPathPolicy({ mediaBasePath, programsBasePath, loadConfig = () => ({}) }) {
  const fromPrograms = new Set();
  const configured = (file) => fromPrograms.has(file) || absoluteFiles(loadConfig() ?? {}).has(file);
  const allowed = (root, asset) => {
    if (typeof asset !== 'string' || !asset) return null;
    const file = path.resolve(root, path.isAbsolute(asset) ? asset : path.join(root, asset));
    if (inside(path.resolve(root), file)) return file;
    return path.isAbsolute(asset) && configured(asset) ? asset : null;
  };

  return {
    /** The file to open, or null when it may not be. */
    resolveMediaAsset: (asset) => allowed(mediaBasePath, asset),
    resolveProgramPath(programPath) {
      const file = allowed(programsBasePath, programPath);
      if (!file) throw new Error('Program path is outside the programs folder');
      return file;
    },
    /** Note the files a loaded household program names. */
    remember(program) {
      for (const file of absoluteFiles(program)) fromPrograms.add(file);
    },
  };
}
