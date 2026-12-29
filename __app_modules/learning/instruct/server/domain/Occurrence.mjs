import { DomainInvariantError, ValidationError } from '#domains/core/errors/index.mjs';
import { candidate, choices, forecast } from '../../portable/term.mjs';
import { addDays } from '../../../../../__capabilities/series-planning/portable/planner.mjs';
import { checkId, fields, plansOf, resolvePlan, validateDefinition } from './Program.mjs';

function check(condition, message = 'Invalid enrollment') {
  if (!condition) throw new ValidationError(message, { code: 'invalid_enrollment' });
}

export function invariant(condition, message) {
  if (!condition) throw new DomainInvariantError(message, { code: 'enrollment_conflict' });
}

export function expectRevision(run, expected) {
  check(Number.isSafeInteger(expected) && expected >= 0);
  invariant((run?.revision ?? 0) === expected, 'Schedule changed. Reload and review your changes.');
}

function calendar(program, term, runId, now) {
  try {
    return forecast(plansOf(program), term, { runId, now });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    check(false, error.message);
  }
}

export function createRun({ runId, participantId, program, term, now }) {
  checkId(runId);
  checkId(participantId);
  const { today } = calendar(program, term, 'preview', now);
  const pinnedTerm = structuredClone(term);
  if (term.calendar.kind === 'weekly') pinnedTerm.range.from ??= today;
  pinnedTerm.exceptions = (term.exceptions ?? []).map(edit => ({ ...structuredClone(edit), key: edit.key.replace(/^preview:/, runId + ':') }));
  const run = {
    runId, participantId, program: structuredClone(program), term: pinnedTerm, createdAt: now, revision: 1,
    cursors: {}, completedPlans: [], completedKeys: [], early: {}, missed: {}, frozen: {}, adjustments: [],
  };
  for (const item of calendar(program, pinnedTerm, runId, now).occurrences) {
    if (item.absent && !item.skipped && item.planId) {
      const plan = plansOf(program).find(value => value.id === item.planId);
      run.missed[item.key] = { rows: resolveRows(run, item, plan), at: now, effectiveDate: item.effectiveDate };
    }
  }
  return run;
}

function prerequisites(run, plan) {
  return (plan.prerequisites ?? []).every(id => run.completedPlans.includes(id));
}

function stepFor(cursorKey, activity, key, revision) {
  const separate = ['calendar', 'attendance'].includes(activity.progression);
  return cursorKey + ':' + (separate ? key : revision);
}

function unresolved(row, activity) {
  return row?.selection === null && activity?.selection === 'pick' && ['request', 'hold'].includes(row.reason)
    && row.reason === (activity.fallback ?? 'request');
}

function resolveRows(run, item, plan) {
  const exception = run.term.exceptions.find(value => value.key === item.key);
  return plan.activities.map(activity => {
    const { slotId } = activity;
    const cursorKey = plan.id + ':' + slotId;
    const cursor = run.cursors[cursorKey] ?? { revision: 0 };
    const cell = exception?.cells?.find(value => value.slotId === slotId);
    const elapsed = item.rows.find(value => value.slotId === slotId)?.reason === 'elapsed';
    // The forecast assumes successful participation. Never consume its selected
    // indices or proposed cursor values when resolving a real assignment.
    const selected = elapsed ? { reason: 'elapsed' } : candidate(activity, cursor, cell);
    const selection = selected.selection ?? null;
    const stepKey = stepFor(cursorKey, activity, item.key, cursor.revision);
    return { slotId, selection, reason: selected.reason, cursorKey, stepKey, cursorRevision: cursor.revision,
      config: selection === null ? null : structuredClone(choices(activity)[selection]) };
  });
}

// Only a late mastery decision on another launch may unlock the next
// published item. A missed lesson remains linked to its original step.
function successor(run, snapshot, row, activity) {
  if (snapshot.makeup || row.reason !== 'next' || activity.progression !== 'mastery' ||
      activity.selection !== 'next' || !row.config || run.completedKeys.includes(snapshot.key)) return;
  const cursor = run.cursors[row.cursorKey];
  if (cursor?.revision !== row.cursorRevision + 1 || !run.decisions?.some(item =>
    item.action === 'advance' && item.stepKey === row.stepKey && item.key !== snapshot.key &&
    item.revision > snapshot.launchRevision) || run.decisions.some(item =>
    item.key === snapshot.key && item.slotId === row.slotId && item.satisfied)) return;
  return candidate(activity, cursor).selection;
}

export function activeRow(run, key, row) {
  const adjustment = run.adjustments.find(item => item.key === key && item.slotId === row.slotId);
  if (!adjustment) return row;
  const { config, input: selection, stepKey, cursorRevision, revision, nativeRevision } = adjustment;
  const active = { ...row, selection, config, reason: 'adjusted' };
  if (nativeRevision !== undefined) active.nativeRevision = nativeRevision;
  else delete active.nativeRevision;
  return { ...active,
    ...(stepKey && { stepKey, cursorRevision, adjustmentRevision: revision }) };
}

function project(run, item, today, previous) {
  const { key, position, originalDate, effectiveDate, planId } = item;
  const plan = plansOf(run.program).find(row => row.id === planId);
  const base = { key, position, originalDate, effectiveDate, planId, title: plan?.title ?? '', rows: [],
    makeup: Boolean(run.missed[key] && !item.absent) };
  const waiting = reason => ({ ...base, state: 'waiting', reason });
  const frozen = run.frozen[key];
  if (frozen) {
    const rows = frozen.rows.map((row, index) => {
      const active = activeRow(run, key, row);
      if (active !== row) return active;
      const input = successor(run, frozen, row, plan.activities[index]);
      return input === undefined ? row : { ...row, successor: input };
    });
    return { ...base, rows, assignmentId: key, state: run.completedKeys.includes(key) ? 'completed' : 'launched' };
  }
  if (item.skipped) return waiting('skipped');
  if (!plan) return waiting('end');
  if (item.collision) return waiting('collision');
  if (item.absent) return waiting('absent');
  if (!prerequisites(run, plan)) return waiting('prerequisite');
  if (!effectiveDate && previous) return waiting('previous');
  if (effectiveDate > today && !run.early[key]) return waiting('window');
  // A make-up keeps the original requirements, excluding calendar
  // opportunities that have already elapsed without attendance.
  const rows = run.missed[key]?.rows.map(row => run.decisions?.some(value =>
    value.key === key && value.slotId === row.slotId && value.satisfied && value.policy === 'calendar')
    ? { ...row, selection: null, config: null, reason: 'elapsed' } : row) ?? resolveRows(run, item, plan);
  if (rows.some(row => row.reason === 'elapsed') && rows.every(row => ['elapsed', 'omit', 'exhausted'].includes(row.reason))) {
    return { ...waiting('elapsed'), rows };
  }
  if (!rows.some(row => row.config)) return { ...waiting('choice'), rows };
  return { ...base, rows, assignmentId: key, state: 'ready' };
}

export function schedule(run, now) {
  const { occurrences, today } = calendar(run.program, run.term, run.runId, now);
  let previous = false;
  return occurrences.map(item => {
    const entry = project(run, item, today, previous);
    if (!item.skipped && !run.completedKeys.includes(item.key)) previous = true;
    return entry;
  });
}

// These lessons have no opportunity. Keep them out of the release pipeline
// and native work lists until a date or step is available.
export function unallocatedLessons(run, entries) {
  const allocated = new Set([...run.completedPlans, ...entries.map(item => item.planId)]);
  return plansOf(run.program)
    .filter(plan => (!run.term.planId || run.term.planId === plan.id) && !allocated.has(plan.id))
    .map(({ id, title }) => ({ planId: id, title }));
}

export function entryFor(run, key, now) {
  const entry = schedule(run, now).find(item => item.key === key);
  check(entry, 'Unknown opportunity');
  return entry;
}

export function releaseEarly(run, key, actorId, now) {
  invariant(entryFor(run, key, now).reason === 'window', 'Only future eligible assignments can be released early.');
  const next = { ...run, early: { ...run.early, [key]: { actorId, at: now } } };
  invariant(entryFor(next, key, now).state === 'ready', 'Resolve the missing choices before release.');
  return next;
}

export function selectedPlan(run, entry) {
  const plan = resolvePlan(run.program, { planId: entry.planId });
  plan.activities = plan.activities.flatMap(({ alternatives, fallback, ...activity }, index) => {
    const { config } = entry.rows[index];
    return config ? [{ ...activity, config }] : [];
  });
  return plan;
}

export function freeze(run, key, actorId, now, versions = new Map()) {
  const entry = entryFor(run, key, now);
  invariant(entry.state === 'ready', 'Assignment is not ready to launch.');
  const plan = selectedPlan(run, entry);
  const snapshot = structuredClone({ ...entry, state: 'launched', runId: run.runId, participantId: run.participantId,
    revision: run.program.revision, plan, actorId, launchedAt: now, launchRevision: run.revision + 1,
    exception: run.term.exceptions.find(item => item.key === key) ?? null });
  for (const row of snapshot.rows) {
    if (versions.has(row.slotId)) row.nativeRevision = versions.get(row.slotId);
  }
  return { ...run, frozen: { ...run.frozen, [key]: snapshot } };
}

export function adjust(run, { key, slotId, input }, actorId, now) {
  const entry = entryFor(run, key, now);
  const plan = plansOf(run.program).find(value => value.id === entry.planId);
  const row = entry.rows.find(value => value.slotId === slotId);
  const activity = plan?.activities.find(value => value.slotId === slotId);
  const switchStep = Number.isInteger(row?.successor) && input === row.successor;
  invariant(entry.state === 'launched' && prerequisites(run, plan) && (unresolved(row, activity) || switchStep),
    'Choose a missing item or the next confirmed step.');
  check(Number.isInteger(input) && choices(activity)[input], 'Choose a published item');
  const config = structuredClone(choices(activity)[input]);
  const adjustment = { key, slotId, input, config, actorId, at: now };
  if (switchStep) {
    const cursorRevision = run.cursors[row.cursorKey].revision;
    Object.assign(adjustment, { cursorRevision, stepKey: stepFor(row.cursorKey, activity, key, cursorRevision),
      revision: run.revision + 1 });
  }
  return { ...run, adjustments: [...run.adjustments, adjustment] };
}

function sameChoices(original = [], proposed = []) {
  if (!Array.isArray(proposed) || proposed.length !== original.length) return false;
  const bySlot = new Map(proposed.map(cell => [cell?.slotId, cell]));
  return original.every(({ planId, slotId, kind, input }) => {
    const cell = bySlot.get(slotId);
    return cell?.planId === planId && cell.kind === kind && cell.input === input;
  });
}

// A missed lesson keeps the requirement that was current when absence was
// recorded. A make-up changes its window without allocating another assignment.
export function editRun(run, { key, scope, edit }, now) {
  fields(edit, ['key', 'move', 'absent', 'skipped', 'cells']);
  check(edit.key === key && ['one', 'future', 'makeup'].includes(scope));
  const { occurrences, today } = calendar(run.program, run.term, run.runId, now);
  const index = occurrences.findIndex(item => item.key === key);
  const item = occurrences[index];
  check(item, 'Unknown opportunity');
  invariant(!run.frozen[key], 'Launched lessons are fixed.');
  const next = structuredClone(run);
  const exceptions = new Map(next.term.exceptions.map(value => [value.key, value]));
  const original = exceptions.get(key) ?? { key };
  if (scope === 'makeup') {
    fields(edit, ['key', 'move']);
    invariant(item.absent && edit.move && item.originalDate, 'Choose a new date for a missed lesson.');
    if (next.missed[key]) next.missed[key].effectiveDate ??= item.effectiveDate;
    exceptions.set(key, { ...original, absent: false, move: edit.move });
  } else if (scope === 'future') {
    fields(edit, ['key', 'move']);
    check(item.effectiveDate && typeof edit.move === 'string');
    const delta = (Date.parse(edit.move) - Date.parse(item.effectiveDate)) / 86400000;
    check(Number.isInteger(delta) && addDays(item.effectiveDate, delta) === edit.move);
    for (const target of occurrences.slice(index)) {
      invariant(!run.frozen[target.key] && !run.missed[target.key], 'Resolve dates that cross existing history.');
      exceptions.set(target.key, { ...exceptions.get(target.key), key: target.key, move: addDays(target.effectiveDate, delta) });
    }
  } else {
    if (run.missed[key]) {
      invariant(edit.move === original.move && !edit.absent && !edit.skipped, 'Keep the original make-up date.');
      if (item.absent) {
        // Restore is a distinct operation. It cannot also change a choice.
        invariant(sameChoices(original.cells, edit.cells), 'Restore the missed lesson first.');
        invariant(!run.decisions?.some(value => value.key === key), 'Schedule a make-up to preserve calendar progress.');
        delete next.missed[key];
      }
    }
    exceptions.set(key, edit);
  }
  next.term.exceptions = [...exceptions.values()];
  const after = calendar(run.program, next.term, run.runId, now).occurrences;
  for (const [i, before] of occurrences.entries()) {
    const changed = after.find(value => value.key === before.key);
    if (run.frozen[before.key] || run.missed[before.key]) {
      invariant(changed.planId === before.planId && !changed.collision
        && (!run.frozen[before.key] || (after[i].key === before.key &&
          after.slice(0, i).every(value => occurrences.slice(0, i).some(old => old.key === value.key)))),
      'Resolve changes that cross fixed lessons.');
    }
    if (before.effectiveDate !== changed.effectiveDate || changed.skipped || changed.absent) delete next.early[before.key];
  }
  const changed = after.find(value => value.key === key);
  if (next.missed[key] && !item.absent && scope === 'one') {
    const plan = plansOf(run.program).find(value => value.id === item.planId);
    for (const row of next.missed[key].rows) {
      const choice = edit.cells?.find(value => value.slotId === row.slotId);
      const prior = original.cells?.find(value => value.slotId === row.slotId);
      if (choice?.kind === prior?.kind && choice?.input === prior?.input) continue;
      const activity = plan.activities.find(value => value.slotId === row.slotId);
      invariant(choice?.kind === 'once' && unresolved(row, activity) && prerequisites(run, plan),
        'Only an unresolved make-up choice can be filled.');
      row.selection = choice.input;
      row.config = structuredClone(choices(activity)[choice.input]);
      row.reason = 'once';
    }
  }
  if (changed.absent && !changed.skipped && changed.planId && !next.missed[key]) {
    invariant(!changed.effectiveDate || changed.effectiveDate <= today, 'Only past or current work can be marked missed.');
    const plan = plansOf(run.program).find(value => value.id === changed.planId);
    next.missed[key] = { rows: resolveRows(next, changed, plan), at: now, effectiveDate: changed.effectiveDate };
  }
  return next;
}

export function validateRun(run) {
  checkId(run.runId);
  checkId(run.participantId);
  check(Number.isSafeInteger(run.revision) && run.revision > 0 && Number.isFinite(run.createdAt));
  check(Number.isSafeInteger(run.program.revision) && run.program.revision > 0);
  validateDefinition(run.program, run.program.revision);
  for (const map of [run.cursors, run.frozen, run.early, run.missed]) check(map && typeof map === 'object' && !Array.isArray(map));
  const plans = new Map(plansOf(run.program).map(plan => [plan.id, plan]));
  for (const [key, cursor] of Object.entries(run.cursors)) {
    const [planId, slotId] = key.split(':');
    const activity = plans.get(planId)?.activities.find(value => value.slotId === slotId);
    check(activity && key === planId + ':' + slotId && Number.isSafeInteger(cursor.revision) && cursor.revision >= 0);
    for (const value of [cursor.last, cursor.carried]) check(value === undefined || (Number.isInteger(value) && choices(activity)[value]));
  }
  check(Array.isArray(run.completedPlans) && Array.isArray(run.completedKeys) && Array.isArray(run.adjustments));
  check(run.decisions === undefined || Array.isArray(run.decisions));
  if (!run.decisions?.length) {
    check(!run.completedPlans.length && !run.completedKeys.length && Object.values(run.cursors).every(cursor =>
      cursor.revision === 0 && cursor.last === undefined && cursor.carried === undefined && cursor.position === undefined));
  }
  const { occurrences } = calendar(run.program, run.term, run.runId, run.createdAt);
  const keys = new Set(occurrences.map(value => value.key));
  for (const map of [run.frozen, run.early, run.missed]) check(Object.keys(map).every(key => keys.has(key)));
  check(run.completedPlans.every(id => plans.has(id)) && run.completedKeys.every(key => keys.has(key)));
  for (const value of Object.values(run.early)) check(value.actorId && Number.isFinite(value.at));
  function checkRows(key, rows) {
    const { planId } = occurrences.find(item => item.key === key);
    const plan = plans.get(planId);
    check(Array.isArray(rows) && rows.length === plan.activities.length);
    rows.forEach((row, index) => {
      const activity = plan.activities[index];
      check(row.nativeRevision === undefined || (row.config && typeof row.nativeRevision === 'string' && row.nativeRevision.length));
      check(row.slotId === activity.slotId && row.cursorKey === planId + ':' + activity.slotId
        && Number.isSafeInteger(row.cursorRevision) && row.cursorRevision >= 0
        && row.cursorRevision <= (run.cursors[row.cursorKey]?.revision ?? 0)
        && row.stepKey === stepFor(row.cursorKey, activity, key, row.cursorRevision)
        && (row.selection === null ? row.config === null : Number.isInteger(row.selection)
          && !!row.config && JSON.stringify(row.config) === JSON.stringify(choices(activity)[row.selection])));
    });
  }
  for (const [key, record] of Object.entries(run.missed)) {
    check(Number.isFinite(record.at));
    const item = occurrences.find(value => value.key === key);
    if (record.effectiveDate !== undefined && item.absent) check(record.effectiveDate === item.effectiveDate);
    checkRows(key, record.rows);
  }
  for (const [key, snapshot] of Object.entries(run.frozen)) {
    check(snapshot.key === key && snapshot.runId === run.runId && snapshot.participantId === run.participantId
      && snapshot.revision === run.program.revision && snapshot.plan.id === snapshot.planId && snapshot.rows.length > 0);
    checkRows(key, snapshot.rows);
    check(snapshot.actorId && Number.isFinite(snapshot.launchedAt) && Number.isInteger(snapshot.launchRevision));
    // A later lesson may require earlier plans. Validate it within the
    // pinned program rather than treating it as a standalone definition.
    check(snapshot.planId === occurrences.find(item => item.key === key).planId
      && JSON.stringify(snapshot.plan) === JSON.stringify(selectedPlan(run, snapshot)));
  }
  const adjusted = new Set();
  for (const { key, slotId, input, actorId, at, config, stepKey, cursorRevision, revision, nativeRevision } of run.adjustments) {
    check(nativeRevision === undefined || (typeof nativeRevision === 'string' && nativeRevision.length));
    const snapshot = run.frozen[key];
    const row = snapshot?.rows.find(value => value.slotId === slotId);
    const activity = plans.get(snapshot?.planId)?.activities.find(value => value.slotId === slotId);
    if (stepKey !== undefined) {
      check(row && activity && Number.isSafeInteger(revision) && revision <= run.revision && revision > snapshot.launchRevision
        && cursorRevision === row.cursorRevision + 1 && stepKey === stepFor(row.cursorKey, activity, key, cursorRevision));
      check(run.decisions?.length && cursorRevision <= run.cursors[row.cursorKey]?.revision);
    } else check(unresolved(row, activity) && cursorRevision === undefined && revision === undefined);
    check(!snapshot.exception?.cells?.some(cell => cell.slotId === slotId && cell.kind === 'omit')
      && !adjusted.has(key + ':' + slotId) && actorId && Number.isFinite(at) && at >= snapshot.launchedAt
      && Number.isInteger(input) && config && JSON.stringify(config) === JSON.stringify(choices(activity)[input]));
    adjusted.add(key + ':' + slotId);
  }
}
