#!/usr/bin/env node
// One command for the Library capture: build the frontend at this commit, load
// every page of the sample household, then judge and write the results.
//
//   npm run capture:library              build, measure, judge
//   npm run capture:library -- --no-build   measure the build already in frontend/dist
//
// Exit 0: measured, everything inside its limit.
// Exit 1: measured, something over its limit (the table says what).
// Exit 2: the harness could not measure. Nothing in the table can be trusted.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONDITION_SETS, EXPECTED } from './plan.mjs';
import { PAGES } from './worstCaseHousehold.fixture.mjs';
import { EXIT, renderMarkdown, summarise } from './report.mjs';

const root = fileURLToPath(new URL('../../../../../', import.meta.url));
const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout.trim();
const broke = (message) => { console.error(`\nLibrary capture: the harness broke. ${message}`); process.exit(EXIT.harnessBroke); };

const commit = git('rev-parse', '--short=10', 'HEAD');
if (!commit) broke('This is not a git checkout, so the results cannot name their commit.');
const dirty = git('status', '--porcelain', '--untracked-files=no') !== '';
// Its own folder: other browser suites clear `test-results/` when they start.
const out = path.join(root, 'tests', '_artifacts', 'library-capture', `${commit}${dirty ? '-uncommitted' : ''}`);

const build = process.argv.includes('--no-build') ? 'reused' : 'fresh';
if (build === 'fresh') {
  console.log(`Library capture: building the frontend at ${commit}…`);
  const build = spawnSync('npm', ['run', 'build', '--prefix', 'frontend'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
  if (build.status !== 0) broke('The frontend build failed.');
} else if (!existsSync(path.join(root, 'frontend/dist/index.html'))) {
  broke('There is no build in frontend/dist. Run without --no-build.');
} else {
  console.log('Library capture: measuring the build already in frontend/dist. It may not be this commit.');
}

// Measure into a folder of its own: a run that breaks must not take the last good results with it.
const work = `${out}.running`;
const broken = `${out}.broken`;
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });

const run = spawnSync('npx', ['playwright', 'test', '--config', 'tests/_infrastructure/config/playwright.library-capture.config.mjs'], {
  cwd: root, stdio: 'inherit',
  env: { ...process.env, LIBRARY_CAPTURE_OUT: work, LIBRARY_CAPTURE_COMMIT: commit, LIBRARY_CAPTURE_DIRTY: dirty ? '1' : '0' },
});

const read = (folder) => {
  const from = path.join(work, folder);
  if (!existsSync(from)) return [];
  return readdirSync(from).filter((name) => name.endsWith('.json')).sort().map((name) => JSON.parse(readFileSync(path.join(from, name), 'utf8')));
};
const order = CONDITION_SETS.map((set) => set.id);
const pages = PAGES.map((page) => page.id);
const rows = read('rows').sort((a, b) => order.indexOf(a.set) - order.indexOf(b.set) || pages.indexOf(a.page) - pages.indexOf(b.page) || b.width - a.width);
const sweeps = read('sweeps').sort((a, b) => order.indexOf(a.set) - order.indexOf(b.set));
// The run's first step checks the probes in a page; if that fails nothing is measured and this is non-zero.
const controls = read('controls');
const summary = summarise({ rows, sweeps, controls, expected: EXPECTED, runnerFailed: run.status !== 0 });
const results = { commit, dirty, build, takenAt: new Date().toISOString(), summary, controls, rows, sweeps };

writeFileSync(path.join(work, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);
writeFileSync(path.join(work, 'results.md'), renderMarkdown(results));
const kept = summary.harness === 'ok' ? out : broken;
rmSync(kept, { recursive: true, force: true });
renameSync(work, kept);
if (summary.harness === 'ok') rmSync(broken, { recursive: true, force: true });

const shown = path.relative(root, kept);
console.log(`\nLibrary capture, commit ${commit}${dirty ? ' (with uncommitted changes)' : ''}${build === 'fresh' ? '' : ' — BUILD NOT MADE BY THIS RUN, it may not match the commit'}`);
console.log(`  Results:     ${shown}/results.md (and results.json)`);
console.log(`  Screenshots: ${shown}/screenshots/`);
if (summary.harness === 'broke') {
  console.log(`  HARNESS BROKE: ${summary.problems.join(' ')}`);
} else {
  console.log(`  Layout shift under ${summary.layoutShift.limit}: ${summary.layoutShift.ok ? 'pass' : `FAIL, ${summary.layoutShift.over.length} of ${rows.length} loads over`}`);
  for (const over of summary.layoutShift.over) console.log(`    ${over.score.toFixed(3)}  ${over.page} at ${over.width} px, ${over.set}`);
  console.log(`  Done rule (Devices, Today, Catalog; signed in and out, both answer orders): ${summary.doneRule.layoutShift ? 'pass' : 'FAIL'}`);
  console.log(`  Ragged art: ${summary.raggedArt.ok ? 'pass' : `FAIL, ${summary.raggedArt.failures} failures on ${summary.raggedArt.rows.length} loads`}`);
  console.log(`  False "lost touch" warning: ${summary.lostTouch.ok ? 'pass' : `FAIL, drawn on ${summary.lostTouch.rows.length} loads whose connection was never lost`}`);
  console.log(`  Top bar ${EXPECTED.sweeps} sweeps: ${summary.topBar.ok ? 'pass' : `FAIL at ${summary.topBar.widths.length} widths`}`);
  console.log(`  Phone header, one row: ${summary.phoneHeader.ok ? `pass on ${summary.phoneHeader.measured} loads` : `FAIL, ${summary.phoneHeader.over.length} of ${summary.phoneHeader.measured} loads over`}`);
  console.log(`  Buttons and labels inside their right edge: ${summary.rightEdges.ok ? `pass on ${summary.rightEdges.measured} loads` : `FAIL, ${summary.rightEdges.over.length} of ${summary.rightEdges.measured} loads over`}`);
  console.log(`  Controls: ${summary.controls.tripped} of ${summary.controls.expected} tripped. Latest screenshot ${summary.latestShotMs} ms after its mark.`);
  console.log(summary.exitCode === EXIT.pass ? '  MEASURED: everything inside its limit.' : '  MEASURED: over a limit (exit 1). The harness itself ran.');
}
process.exit(summary.exitCode);
