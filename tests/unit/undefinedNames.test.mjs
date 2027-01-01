// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const at = path => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const { ESLint } = createRequire(at('frontend/package.json'))('eslint');

/**
 * A name nobody defined only fails when its line runs, and behind a setting that is the day somebody switches it on:
 * `refreshWhenIdle` took down every screen that had it.
 */
it('no browser code uses a name that is not defined', async () => {
  const eslint = new ESLint({
    cwd: at('.'), useEslintrc: false, allowInlineConfig: false, extensions: ['.js', '.jsx'], resolvePluginsRelativeTo: at('frontend'),
    overrideConfig: {
      parserOptions: { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } },
      env: { browser: true, es2024: true, node: true, worker: true, serviceworker: true, webextensions: true, amd: true },
      plugins: ['react'], rules: { 'no-undef': 'error', 'react/jsx-no-undef': 'error' },
      ignorePatterns: ['**/*.test.*', '**/dist/**', '**/node_modules/**', '**/android/**', '**/server/**'],
    },
  });
  const files = await eslint.lintFiles(['frontend/src', '__capabilities', '__app_modules']);
  expect(files.length).toBeGreaterThan(1000);
  expect(files.flatMap(file => file.messages.map(({ line, message }) => `${file.filePath}:${line} ${message}`))).toEqual([]);
}, 240_000);

/** The same for the server: a name nobody defined on the start-up path keeps the whole station down. */
it('no server code uses a name that is not defined', async () => {
  const eslint = new ESLint({
    cwd: at('.'), useEslintrc: false, allowInlineConfig: false,
    overrideConfig: {
      parserOptions: { ecmaVersion: 'latest', sourceType: 'module' },
      env: { es2024: true, node: true },
      rules: { 'no-undef': 'error' },
      overrides: [
        // Shared with the browser extension, which runs it inside a page.
        { files: ['**/pageSelection.mjs'], env: { browser: true } },
        // lookScript serializes lookAtPage for execution inside a device WebView.
        { files: ['__backend/src/1_adapters/devices/pageHands.mjs'],
          globals: { document: 'readonly', location: 'readonly', window: 'readonly' } },
        // rehearsalScript and settleScript serialize their functions to run inside a device WebView.
        { files: ['__backend/src/1_adapters/devices/pageRehearsal.mjs'], env: { browser: true } },
      ],
      ignorePatterns: ['**/*.test.*', '**/dist/**', '**/node_modules/**'],
    },
  });
  const files = await eslint.lintFiles(['__backend/**/*.mjs', '__capabilities/**/server/**/*.mjs', '__app_modules/**/server/**/*.mjs']);
  expect(files.length).toBeGreaterThan(1000);
  const results = (await Promise.all(files.map(async file => file.messages.some(({ fatal }) => fatal)
    // This ESLint cannot read `with { type: 'json' }` yet, so those files are read again without it.
    ? eslint.lintText((await readFile(file.filePath, 'utf8')).replace(/\bwith\s*\{\s*type:\s*['"]json['"]\s*\}/g, ''), { filePath: file.filePath })
    : [file]))).flat();
  expect(results.flatMap(file => file.messages.map(({ line, message }) => `${file.filePath}:${line} ${message}`))).toEqual([]);
}, 240_000);
