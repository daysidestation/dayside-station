// Turns the capture's rows into a verdict and a table. Pure: the runner reads
// and writes the files.
import { LAYOUT_SHIFT_LIMIT, PHONE_HEADER_LIMIT_PX } from './judgements.mjs';

/**
 * The runner's exit codes. A measurement over its limit and a harness that
 * could not measure are different answers and must never share a code.
 */
export const EXIT = Object.freeze({ pass: 0, overLimit: 1, harnessBroke: 2 });

/** The pages and condition sets the done rule names. */
const DONE_RULE_PAGES = new Set(['devices', 'today', 'catalog', 'catalog-shelf', 'history']);
const DONE_RULE_SETS = new Set(['signed-out', 'signed-in', 'signed-out-reversed', 'signed-in-reversed']);
/** The "lost touch with the house" warning drawn on a load whose connection was never lost. */
export const falseLostTouch = (row) => row.lostTouch?.seen === true && row.connectionLost !== true;
const inDoneRule = (row) => DONE_RULE_PAGES.has(row.page) && DONE_RULE_SETS.has(row.set);

/**
 * @param {{rows: object[], sweeps: object[], controls?: object[], expected: {rows: number, sweeps: number, controls?: string[]}, runnerFailed: boolean}} run
 */
export function summarise({ rows, sweeps, controls = [], expected, runnerFailed }) {
  const problems = [];
  if (runnerFailed) problems.push('The browser run ended with an error: see the output above the summary.');
  if (rows.length !== expected.rows) problems.push(`Measured ${rows.length} of ${expected.rows} page loads.`);
  if (sweeps.length !== expected.sweeps) problems.push(`Measured ${sweeps.length} of ${expected.sweeps} width sweeps.`);
  // A request the sample household could not answer means the page asked for something the fixture does not model.
  const unanswered = [...new Set([...rows, ...sweeps].flatMap((entry) => entry.unanswered ?? []))].sort();
  if (unanswered.length) problems.push(`The sample household had no answer for ${unanswered.join(', ')}.`);
  // A control is a load that must fail. One that passes, or never ran, means a check has stopped checking.
  for (const id of expected.controls ?? []) {
    const control = controls.find((entry) => entry.id === id);
    if (!control) problems.push(`Control ${id} did not run.`);
    else if (!control.tripped) problems.push(`Control ${id} did not trip: ${control.detail}.`);
  }
  // A row measured under other conditions than it names is not a measurement of anything.
  for (const row of rows) {
    const off = ['signedIn', 'firstUseCard', 'playing'].filter((name) => row[name] !== row.planned[name]);
    if (off.length) problems.push(`${row.pageName} at ${row.width} px, ${row.set}: planned ${off.map((name) => `${name}=${row.planned[name]}`).join(', ')} but the page had ${off.map((name) => `${name}=${row[name]}`).join(', ')}.`);
  }
  for (const sweep of sweeps) {
    if (sweep.signedIn !== sweep.planned.signedIn) problems.push(`Top bar sweep, ${sweep.set}: planned signedIn=${sweep.planned.signedIn} but the page had signedIn=${sweep.signedIn}.`);
  }
  const harness = problems.length ? 'broke' : 'ok';

  const over = rows.filter((row) => !(row.layoutShift.total < LAYOUT_SHIFT_LIMIT))
    .map((row) => ({ set: row.set, page: row.page, width: row.width, score: Math.round(row.layoutShift.total * 1000) / 1000 }));
  const ragged = rows.filter((row) => row.art.failures.length > 0);
  const artFailures = ragged.reduce((count, row) => count + row.art.failures.length, 0);
  const falseAlarms = rows.filter(falseLostTouch);
  const widths = [...new Set(sweeps.flatMap((sweep) => sweep.failures.map((failure) => failure.width)))].sort((a, b) => b - a);
  // Only a phone load has a header row to judge.
  const headers = rows.filter((row) => row.header);
  const headersOver = headers.filter((row) => !row.header.ok);
  // Only a long-names load has its buttons and labels held to their edges.
  const edged = rows.filter((row) => row.edges);
  const edgesOver = edged.filter((row) => !row.edges.ok);
  const measuredOk = edgesOver.length === 0 && headersOver.length === 0 && over.length === 0 && artFailures === 0 && widths.length === 0 && falseAlarms.length === 0;
  const ruled = rows.filter(inDoneRule);

  return {
    harness,
    problems,
    layoutShift: { ok: over.length === 0, limit: LAYOUT_SHIFT_LIMIT, over },
    raggedArt: { ok: artFailures === 0, failures: artFailures, rows: ragged.map((row) => ({ set: row.set, page: row.page, width: row.width, failures: row.art.failures.length })) },
    lostTouch: { ok: falseAlarms.length === 0, rows: falseAlarms.map((row) => ({ set: row.set, page: row.page, width: row.width, shownMs: row.lostTouch.shownMs })) },
    topBar: { ok: widths.length === 0, widths },
    phoneHeader: {
      ok: headersOver.length === 0,
      measured: headers.length,
      over: headersOver.map((row) => ({
        set: row.set, page: row.page, width: row.width, height: row.header.height,
        codes: row.header.failures.map((failure) => [failure.code, failure.name].filter(Boolean).join(' ')),
      })),
    },
    rightEdges: { ok: edgesOver.length === 0, measured: edged.length, over: edgesOver.map((row) => ({ set: row.set, page: row.page, width: row.width, failures: row.edges.failures })) },
    doneRule: {
      layoutShift: ruled.every((row) => row.layoutShift.total < LAYOUT_SHIFT_LIMIT),
      raggedArt: artFailures === 0,
      lostTouch: !ruled.some(falseLostTouch),
    },
    controls: { expected: (expected.controls ?? []).length, tripped: controls.filter((entry) => entry.tripped).length },
    // Screenshots are asked for at fixed times; this is how far behind the worst one was.
    latestShotMs: Math.max(0, ...rows.flatMap((row) => row.shots.map((shot) => shot.takenAt - shot.at))),
    exitCode: harness === 'broke' ? EXIT.harnessBroke : measuredOk ? EXIT.pass : EXIT.overLimit,
  };
}

const yesNo = (value) => (value ? 'yes' : 'no');
const passFail = (value) => (value ? 'pass' : 'FAIL');
const line = (cells) => `| ${cells.join(' | ')} |`;

function ranges(widths) {
  const sorted = [...widths].sort((a, b) => b - a);
  const out = [];
  for (const width of sorted) {
    const last = out.at(-1);
    if (last && last.low - width === 10) last.low = width;
    else out.push({ high: width, low: width });
  }
  return out.map((range) => (range.high === range.low ? `${range.high}` : `${range.high} to ${range.low}`)).join(', ');
}

/** The results as a table a person can read, conditions beside every number. */
export function renderMarkdown({ commit, dirty, build, takenAt, rows, sweeps, summary }) {
  const out = [];
  out.push('# Library capture');
  out.push('');
  out.push(`Commit ${commit}${dirty ? ' (with uncommitted changes)' : ''}, taken ${takenAt}, against the sample household (no station, no real data).`);
  if (build !== 'fresh') {
    out.push('');
    out.push('**The frontend build was not made by this run and may not match the commit.** These numbers are for whatever was in `frontend/dist`.');
  }
  out.push('');
  out.push(`- Harness: ${summary.harness}${summary.problems.length ? `. ${summary.problems.join(' ')}` : ''}`);
  if (summary.harness === 'broke') {
    // A run that could not measure has no verdicts: an empty table would read as a pass.
    out.push('- Layout shift: not judged');
    out.push('- Layout shift, done rule: not judged');
    out.push('- Ragged art: not judged');
    out.push('- False "lost touch" warning: not judged');
    out.push('- Top bar: not judged');
    out.push('- Phone header: not judged');
    out.push('- Buttons and labels inside their right edge: not judged');
    out.push('');
    return out.join('\n');
  }
  out.push(`- Layout shift under ${summary.layoutShift.limit} on every page measured: ${passFail(summary.layoutShift.ok)} (${summary.layoutShift.over.length} of ${rows.length} loads over)`);
  out.push(`- Layout shift, done rule (Devices, Today and Catalog; signed in and signed out, both answer orders): ${passFail(summary.doneRule.layoutShift)}`);
  out.push(`- Ragged art: ${passFail(summary.raggedArt.ok)} (${summary.raggedArt.failures} failures)`);
  out.push(`- False "lost touch" warning: ${passFail(summary.lostTouch.ok)} (${summary.lostTouch.rows.length} of ${rows.length} loads)`);
  out.push(`- Top bar, 1500 down to 340 px: ${passFail(summary.topBar.ok)}${summary.topBar.widths.length ? ` (past its edge at ${ranges(summary.topBar.widths)} px)` : ''}`);
  out.push(`- Phone header, one row of ${PHONE_HEADER_LIMIT_PX} px or less: ${passFail(summary.phoneHeader.ok)} (${summary.phoneHeader.over.length} of ${summary.phoneHeader.measured} phone loads over)`);
  out.push(`- Buttons and labels inside their right edge, long names: ${passFail(summary.rightEdges.ok)} (${summary.rightEdges.over.length} of ${summary.rightEdges.measured} loads over)`);
  for (const over of summary.rightEdges.over) {
    out.push(`  - ${over.page} at ${over.width} px: ${over.failures.map((failure) => `${failure.name} passes ${failure.within} by ${failure.by} px`).join('; ')}`);
  }
  out.push(`- Controls (loads that must fail): ${summary.controls.tripped} of ${summary.controls.expected} tripped`);
  out.push(`- Latest screenshot: ${summary.latestShotMs} ms after its mark`);
  out.push('');
  out.push('Layout shift is every shift in the 16 s load added up. "Worst burst" is the browser\'s own figure, shown beside it; it drops on a slow machine, so it is not judged.');
  out.push('');
  out.push('## Layout shift and art, by page');
  out.push('');
  out.push(line(['Commit', 'Page', 'Width', 'Signed in', 'First-use card', 'Something playing', 'Answer order', 'Lost-touch warning', 'Layout shift', 'Worst burst', 'Shifts', 'Collections', 'Backdrops', 'Art failures', 'Header px', 'Verdict']));
  out.push(line(Array(16).fill('---')));
  for (const row of rows) {
    const faults = [
      row.layoutShift.total < LAYOUT_SHIFT_LIMIT ? null : 'shift',
      row.art.failures.length ? 'art' : null,
      falseLostTouch(row) ? 'lost touch' : null,
      row.header && !row.header.ok ? 'header' : null,
      row.edges && !row.edges.ok ? 'right edge' : null,
    ].filter(Boolean);
    out.push(line([
      row.commit, row.pageName, row.width, yesNo(row.signedIn),
      row.firstUseCard ? 'showing' : 'not showing',
      yesNo(row.playing),
      row.answerOrder ?? 'planned',
      row.lostTouch?.seen ? `shown ${row.lostTouch.shownMs} ms${row.lostTouch.showing ? ' (still showing)' : ''}${row.connectionLost ? '' : ', connection never lost'}` : 'no',
      row.layoutShift.total.toFixed(3), row.layoutShift.score.toFixed(3), row.layoutShift.shifts, row.art.collections.length,
      row.art.collections.reduce((count, collection) => count + (collection.backdrops ?? 0), 0), row.art.failures.length,
      row.header?.height ?? '',
      faults.length ? `FAIL (${faults.join(', ')})` : 'pass',
    ]));
  }
  const moved = rows.filter((row) => !(row.layoutShift.total < LAYOUT_SHIFT_LIMIT) && row.layoutShift.worst.length);
  if (moved.length) {
    out.push('');
    out.push('## What moved, on the loads over the limit');
    out.push('');
    for (const row of moved) {
      out.push(`- ${row.pageName}, ${row.width} px, ${row.set}: ${row.layoutShift.worst.map((shift) => `${shift.value.toFixed(3)} at ${shift.time} ms (${shift.sources.join(', ') || 'no source named'})`).join('; ')}`);
    }
  }
  const ragged = rows.filter((row) => row.art.failures.length);
  if (ragged.length) {
    out.push('');
    out.push('## Ragged art');
    out.push('');
    out.push(line(['Page', 'Width', 'Conditions', 'Collection', 'Declared', 'Failure', 'Detail']));
    out.push(line(Array(7).fill('---')));
    for (const row of ragged) {
      for (const failure of row.art.failures) {
        out.push(line([row.pageName, row.width, row.set, failure.container, failure.mix, failure.code, failure.detail ?? '']));
      }
    }
  }
  out.push('');
  out.push('## Top bar width sweep');
  out.push('');
  out.push(line(['Commit', 'Signed in', 'Widths', 'Verdict', 'Past its parent’s right edge']));
  out.push(line(Array(5).fill('---')));
  for (const sweep of sweeps) {
    const byChild = new Map();
    for (const failure of sweep.failures) {
      const key = `${failure.name} in ${failure.parent}`;
      if (!byChild.has(key)) byChild.set(key, { widths: [], worst: 0 });
      const entry = byChild.get(key);
      entry.widths.push(failure.width);
      entry.worst = Math.max(entry.worst, failure.by ?? 0);
    }
    const detail = [...byChild.entries()].map(([name, entry]) => `${name}: ${ranges(entry.widths)} px, by up to ${entry.worst} px`).join('; ');
    out.push(line([sweep.commit, yesNo(sweep.signedIn), `${sweep.from} to ${sweep.to}, every ${sweep.step}`, passFail(sweep.failures.length === 0), detail || 'none']));
  }
  const unanswered = [...new Set(rows.flatMap((row) => row.unanswered))].sort();
  if (unanswered.length) {
    out.push('');
    out.push('## Reads the sample household has no answer for');
    out.push('');
    out.push('Each got an empty answer. Add a case to the fixture if the page draws from it.');
    out.push('');
    for (const path of unanswered) out.push(`- ${path}`);
  }
  out.push('');
  return out.join('\n');
}
