// The station image leaves out most of the fitness controller. Follow every
// import of the mounted recording station and check the image build keeps it.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, matchesGlob } from 'node:path/posix';
import { expect, it } from 'vitest';

const controller = '__app_modules/wellness/fitness/services/fitness-controller/';
const aliases = Object.entries(JSON.parse(readFileSync('package.json', 'utf8')).imports);

function resolveImport(from, specifier) {
  if (specifier.startsWith('.')) return join(dirname(from), specifier);
  for (const [alias, target] of aliases) {
    const prefix = alias.replace(/\*$/, '');
    if (specifier.startsWith(prefix)) return join(target.replace('*', specifier.slice(prefix.length)));
  }
  return null; // an installed package or a Node built-in
}

function importsOf(file) {
  const source = readFileSync(file, 'utf8');
  return [...source.matchAll(/^\s*(?:import|export)\b[^'";]*?from\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]/gm)]
    .map(match => match[1] ?? match[2] ?? match[3]);
}

function importedFiles(entry) {
  const found = new Set([entry]);
  for (const file of found) {
    for (const specifier of importsOf(file)) {
      const target = resolveImport(file, specifier);
      if (target) found.add(target);
    }
  }
  return [...found];
}

/** Docker's rules: the last pattern that matches the path or one of its folders decides. */
function leftOut(file, patterns) {
  const parts = file.split('/');
  const paths = parts.map((_, index) => parts.slice(0, index + 1).join('/'));
  let ignored = false;
  for (const line of patterns) {
    const pattern = join(line.replace(/^!/, '')).replace(/\/$/, '');
    if (paths.some(path => matchesGlob(path, pattern))) ignored = !line.startsWith('!');
  }
  return ignored;
}

const patterns = readFileSync('tools/docker/Dockerfile.dockerignore', 'utf8').split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#'));
const files = importedFiles('__app_modules/wellness/recording/server/composition-station.mjs');

it('ships every file the mounted recording station imports', () => {
  expect(files).toContain(controller + 'src/receiverControl.mjs');
  expect(files).toContain('__backend/src/0_system/utils/FileIO.mjs');
  expect(files.filter(file => !existsSync(file))).toEqual([]);
  expect(files.filter(file => leftOut(file, patterns))).toEqual([]);
});

it('still leaves the rest of the controller out, and names each shipped file in the build check', () => {
  const shipped = files.filter(file => file.startsWith(controller)).map(file => file.slice(controller.length));
  for (const file of ['src/server.mjs', 'src/ant.mjs', 'src/decoders/heart_rate.mjs', 'package.json', 'test/receiverControl.test.mjs']) {
    expect(leftOut(controller + file, patterns), file).toBe(true);
  }
  const dockerfile = readFileSync('tools/docker/Dockerfile', 'utf8');
  for (const file of shipped) expect(dockerfile).toContain(`"$controller/${file}"`);
  expect(dockerfile).toContain("await import('./__app_modules/wellness/recording/server/composition-station.mjs')");
});

it('keeps the controller package self-contained', () => {
  for (const file of files.filter(name => name.startsWith(controller))) {
    for (const specifier of importsOf(file)) {
      const target = resolveImport(file, specifier);
      if (target) expect(target.startsWith(controller), `${file} imports ${specifier}`).toBe(true);
      else expect(builtinModules, `${file} imports ${specifier}`).toContain(specifier.replace(/^node:/, ''));
    }
  }
});

it('ships every folder that holds browser source', () => {
  const sources = execFileSync('git', ['ls-files', '--', 'frontend/src', 'shared', ':(glob)__app_modules/*/*/browser/**', ':(glob)__capabilities/*/browser/**'],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n')
    .filter(file => /\.(jsx?|mjs|s?css)$/.test(file) && !/\.test\./.test(file));
  // Folder by folder: a template line such as `**/charts` drops a whole one.
  const folders = [...new Set(sources.map(dirname))];
  expect(folders).toContain('frontend/src/lib/ui/charts');
  expect(folders.filter(folder => leftOut(folder, patterns))).toEqual([]);
}, 60000);
