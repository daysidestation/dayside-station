#!/usr/bin/env node
// admin-screenshot.mjs — screenshots of admin pages as a signed-in person
// sees them, for checking a change on the rendered screen.
//
//   DAYSIDE_BASE_URL=<origin> DAYSIDE_ADMIN_TOKEN_FILE=<0600 file holding a session token> \
//   (or, with no token file: DAYSIDE_AGENT_USERNAME=… DAYSIDE_AGENT_PASSWORD=…, exported by the caller
//   from the secret store, never typed on the command line) \
//     node tools/scripts/admin-screenshot.mjs --out <dir> --shot name=/admin/path[@WIDTHxHEIGHT] [--shot …]
//       [--wait <selector>] [--element <selector>] [--scroll-x <px> [--track <selector>]]
//
// Read only: it logs in, loads pages and saves pictures. Any request the page
// makes other than GET/HEAD is blocked, and it never clicks or types. It uses
// the session token in DAYSIDE_ADMIN_TOKEN_FILE when given, else logs in with
// the agent account. Credentials and token are never printed, logged or written.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ENV_VARS = ['DAYSIDE_BASE_URL', 'DAYSIDE_ADMIN_TOKEN_FILE'];
const LOGIN_VARS = ['DAYSIDE_AGENT_USERNAME', 'DAYSIDE_AGENT_PASSWORD'];
export const EXIT_USAGE = 64;

const DEFAULT_VIEWPORT = { width: 1440, height: 900 };
const MAX_CAPTURE_HEIGHT = 6000;
const SCROLL_CONTAINER = '.admin-content';
const DEFAULT_TRACK = '.lists-view.has-columns';
const SETTLE_MS = 1500;

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * The main checkout that holds `dir`: the parent of git's common directory,
 * so a worktree resolves to the checkout it belongs to. Falls back to the
 * directory two levels above this script when git cannot answer.
 */
export function findRepoRoot(dir = SCRIPT_DIR) {
  const result = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: dir,
    encoding: 'utf8',
  });
  const commonDir = result.status === 0 ? result.stdout.trim() : '';
  const root = commonDir ? path.dirname(commonDir) : path.resolve(SCRIPT_DIR, '..', '..');
  return fs.realpathSync(root);
}

/** A path with every link resolved, as far as the path exists. */
function realPath(target) {
  const missing = [];
  let current = path.resolve(target);
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    missing.unshift(path.basename(current));
    current = parent;
  }
  return path.join(fs.realpathSync(current), ...missing);
}

export const USAGE = [
  `usage: ${ENV_VARS.map((name) => `${name}=…`).join(' ')} \\`,
  '  node tools/scripts/admin-screenshot.mjs --out <dir outside the repo> --shot name=/admin/path[@WIDTHxHEIGHT]',
  '  [--shot …] [--wait <selector>] [--element <selector>] [--scroll-x <px> [--track <selector>]]',
  `  (no token file: export ${LOGIN_VARS.join(' and ')} from the secret store instead)`,
].join('\n');

class UsageError extends Error {}

/** "lists=/admin/content/lists/menus@390x844" → {name, path, viewport}. */
export function parseShot(text) {
  const match = /^([\w.-]+)=(\/[^@\s]*)(?:@(\d+)x(\d+))?$/.exec(text || '');
  if (!match) throw new UsageError(`bad --shot "${text}": expected name=/path or name=/path@WIDTHxHEIGHT`);
  const [, name, pagePath, width, height] = match;
  const viewport = width ? { width: Number(width), height: Number(height) } : { ...DEFAULT_VIEWPORT };
  return { name, path: pagePath, viewport };
}

/** Command-line options; throws a UsageError for anything malformed. */
export function parseArgs(argv) {
  const options = { out: null, shots: [], wait: null, element: null, scrollX: null, track: DEFAULT_TRACK };
  const takesValue = new Set(['--out', '--shot', '--wait', '--element', '--scroll-x', '--track']);
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (!takesValue.has(flag)) throw new UsageError(`unknown argument "${flag}"`);
    const value = argv[index + 1];
    if (value === undefined) throw new UsageError(`${flag} needs a value`);
    index += 1;
    if (flag === '--out') options.out = value;
    if (flag === '--shot') options.shots.push(parseShot(value));
    if (flag === '--wait') options.wait = value;
    if (flag === '--element') options.element = value;
    if (flag === '--track') options.track = value;
    if (flag === '--scroll-x') {
      if (!/^\d+$/.test(value)) throw new UsageError('--scroll-x needs a number of pixels');
      options.scrollX = Number(value);
    }
  }
  if (!options.out) throw new UsageError('--out is required');
  if (options.shots.length === 0) throw new UsageError('at least one --shot is required');
  return options;
}

/** The output directory, resolved; refuses one inside the repository. */
export function resolveOutDir(out, repoRoot = findRepoRoot()) {
  const resolved = path.resolve(out);
  const relative = path.relative(realPath(repoRoot), realPath(resolved));
  const inside = relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
  if (inside) throw new UsageError('--out must be outside the repository (screenshots are never committed)');
  return resolved;
}

/**
 * Names of the required variables that are missing (never their values): the
 * base URL, and either a token file or both login variables.
 */
export function missingEnv(env) {
  const missing = env.DAYSIDE_BASE_URL ? [] : ['DAYSIDE_BASE_URL'];
  if (env.DAYSIDE_ADMIN_TOKEN_FILE) return missing;
  const login = LOGIN_VARS.filter((name) => !env[name]);
  if (login.length === 0) return missing;
  return [...missing, `DAYSIDE_ADMIN_TOKEN_FILE (or ${login.join(' and ')})`];
}

/** Replaces every secret in a message with "***". */
export function scrub(message, secrets) {
  let text = String(message ?? '');
  for (const secret of secrets) {
    if (secret) text = text.split(secret).join('***');
  }
  return text;
}

/**
 * The session token from its file; refuses an empty file, and warns (naming
 * the mode, never the token) when others can read it.
 */
export function readTokenFile(file, warn = (message) => process.stderr.write(`${message}\n`)) {
  const mode = fs.statSync(file).mode & 0o777;
  if (mode & 0o077) {
    const shown = mode.toString(8).padStart(4, '0');
    warn(`warning: the token file is mode ${shown}, readable by others; chmod 600 it`);
  }
  const token = fs.readFileSync(file, 'utf8').trim();
  if (!token) throw new Error('the token file is empty');
  return token;
}

async function logIn(baseUrl, username, password) {
  const response = await fetch(new URL('/api/v1/auth/token', baseUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!response.ok) throw new Error(`login failed: HTTP ${response.status}`);
  const body = await response.json();
  if (!body?.token) throw new Error('login failed: no token in the response');
  return body.token;
}

/** A token the server no longer accepts: say so plainly, without the token. */
async function checkToken(baseUrl, token) {
  const response = await fetch(new URL('/api/v1/admin/content/lists', baseUrl), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (response.status === 401 || response.status === 403) {
    throw new Error(`the admin session token was rejected (HTTP ${response.status})`);
  }
}

function groupByViewport(shots) {
  const groups = new Map();
  for (const shot of shots) {
    const key = `${shot.viewport.width}x${shot.viewport.height}`;
    if (!groups.has(key)) groups.set(key, { viewport: shot.viewport, shots: [] });
    groups.get(key).shots.push(shot);
  }
  return [...groups.values()];
}

async function newReadOnlyContext(browser, viewport, token) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await context.addInitScript((value) => {
    try { localStorage.setItem('ds_token', value); } catch { /* storage unavailable */ }
  }, token);
  // Read only: the page may load whatever it reads, but nothing it would write leaves.
  await context.route('**/*', (route) => {
    const method = route.request().method();
    if (method === 'GET' || method === 'HEAD') return route.continue();
    return route.abort();
  });
  return context;
}

async function scrollTrack(page, track, scrollX) {
  if (scrollX == null) return;
  await page.evaluate(({ selector, left }) => {
    const element = document.querySelector(selector);
    if (element) element.scrollLeft = left;
  }, { selector: track, left: scrollX });
}

// The admin scrolls inside an inner container (.admin-content, or the frame
// element that holds it), so a full-page shot clips at the viewport: grow the
// viewport until that container shows all of its content.
async function captureAdminContent(page, viewport, file) {
  const size = await page.evaluate((selector) => {
    const content = document.querySelector(selector);
    if (!content) return null;
    const scrolls = (element) => {
      const overflow = getComputedStyle(element).overflowY;
      return (overflow === 'auto' || overflow === 'scroll') && element.scrollHeight > element.clientHeight;
    };
    let element = content;
    while (element && element !== document.body && !scrolls(element)) element = element.parentElement;
    const scroller = element && element !== document.body ? element : content;
    return { hidden: scroller.scrollHeight - scroller.clientHeight };
  }, SCROLL_CONTAINER);
  if (!size) {
    await page.screenshot({ path: file, fullPage: true });
    return;
  }
  const height = Math.min(MAX_CAPTURE_HEIGHT, viewport.height + Math.max(0, size.hidden));
  await page.setViewportSize({ width: viewport.width, height });
  await page.waitForTimeout(500);
  await page.screenshot({ path: file });
  await page.setViewportSize(viewport);
}

async function takeShot(page, shot, options, baseUrl) {
  const url = new URL(shot.path, baseUrl).href;
  await page.goto(url, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
  if (options.wait) await page.waitForSelector(options.wait, { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(SETTLE_MS);
  await scrollTrack(page, options.track, options.scrollX);
  const file = path.join(options.outDir, `${shot.name}.png`);
  if (options.element) {
    await page.locator(options.element).first().screenshot({ path: file });
  } else {
    await captureAdminContent(page, shot.viewport, file);
  }
  return file;
}

async function run(argv, env) {
  const missing = missingEnv(env);
  if (missing.length) throw new UsageError(`missing environment: ${missing.join(', ')}`);
  const options = parseArgs(argv);
  options.outDir = resolveOutDir(options.out);
  fs.mkdirSync(options.outDir, { recursive: true });

  const baseUrl = env.DAYSIDE_BASE_URL;
  const secrets = [env.DAYSIDE_AGENT_PASSWORD];
  try {
    const token = env.DAYSIDE_ADMIN_TOKEN_FILE
      ? readTokenFile(env.DAYSIDE_ADMIN_TOKEN_FILE)
      : await logIn(baseUrl, env.DAYSIDE_AGENT_USERNAME, env.DAYSIDE_AGENT_PASSWORD);
    secrets.push(token);
    await checkToken(baseUrl, token);
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    try {
      for (const group of groupByViewport(options.shots)) {
        const context = await newReadOnlyContext(browser, group.viewport, token);
        const page = await context.newPage();
        for (const shot of group.shots) {
          console.log(await takeShot(page, shot, options, baseUrl));
        }
        await context.close();
      }
    } finally {
      await browser.close();
    }
  } catch (error) {
    error.message = scrub(error.message, secrets);
    error.stack = scrub(error.stack, secrets);
    throw error;
  }
}

async function main() {
  const secrets = [process.env.DAYSIDE_AGENT_PASSWORD];
  try {
    await run(process.argv.slice(2), process.env);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(error.message);
      console.error(USAGE);
      process.exit(EXIT_USAGE);
    }
    console.error(`admin-screenshot: ${scrub(error.message, secrets)}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
