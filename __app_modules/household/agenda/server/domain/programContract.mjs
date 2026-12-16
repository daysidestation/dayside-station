/**
 * The contract of the program shape (computed from the stored series on every
 * read), and the action an item of a list performs. The validator returns
 * { valid, errors: [{ field, message }] }.
 */
import { WEEKDAYS } from '../../portable/occurrences.mjs';
import { itemActions } from '../../portable/planEdits.mjs';

const RULE_KINDS = ['repeat', 'rotate', 'next', 'pick'];
const WHEN_EMPTY = ['hold', 'off'];
const PERSON_KINDS = ['user', 'guest'];
const CELL_FLAGS = ['once', 'carry'];

// The series' picture, as the Lists image picker gives it: a media path or a web address.
const SERIES_IMAGE = /^(\/media\/|https?:\/\/)\S{1,2040}$/;

/** Whether `value` can be a series picture. */
export function isSeriesImage(value) {
  return typeof value === 'string' && SERIES_IMAGE.test(value);
}
const PROGRAM_FIELDS = [
  'schema', 'household_id', 'series_id', 'revision', 'metadata', 'people', 'sections', 'rows', 'occurrences',
  'applied_ops', 'meeting_day', 'created_at', 'updated_at',
];
const PERSON_FIELDS = ['id', 'person', 'anonymous', 'name', 'on', 'away'];
const SECTION_FIELDS = ['uid', 'title', 'rows'];
const ROW_FIELDS = ['title', 'label', 'item', 'rule', 'span', 'off_from', 'on', 'off', 'cells', 'setup'];
const OCCURRENCE_FIELDS = ['skipped', 'held_on', 'note'];
const SETUP_FIELDS = ['schema', 'action', 'participants', 'consumer', 'settings'];

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.valueOf())) {
    return false;
  }
  return parsed.toISOString().slice(0, 10) === value; // literal: the date part of an ISO timestamp
}

function isDateList(value) {
  return Array.isArray(value) && value.every(isDate);
}

/** Collects errors; one instance per validation run. */
class Errors {
  list = [];

  add(field, message = 'Invalid or missing value') {
    this.list.push({ field, message });
  }

  need(condition, field, message) {
    if (!condition) {
      this.add(field, message);
    }
  }

  /** True when `value` is an object holding only `allowed` keys (unknown keys are reported). */
  fields(value, allowed, path) {
    if (!isObject(value)) {
      this.add(path, 'Object required');
      return false;
    }
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) {
        this.add(`${path}.${key}`, 'Unknown field');
      }
    }
    return true;
  }

  result() {
    return { valid: this.list.length === 0, errors: this.list };
  }
}

function checkIdentity(document, errors) {
  for (const key of ['household_id', 'series_id']) {
    errors.need(isText(document[key]), key);
  }
  errors.need(Number.isInteger(document.revision) && document.revision >= 0, 'revision');
}

/** The shared activity-setup document, minus its binding to an item and roster. */
function checkSetup(setup, path, errors) {
  if (!errors.fields(setup, SETUP_FIELDS, path)) {
    return;
  }
  errors.need(setup.schema === 'agenda-activity-setup/v1', `${path}.schema`);
  errors.need(isText(setup.action), `${path}.action`);
  if (errors.fields(setup.participants, ['mode', 'ids'], `${path}.participants`)) {
    const mode = setup.participants.mode;
    errors.need(['plan', 'explicit'].includes(mode), `${path}.participants.mode`);
    if (mode === 'explicit') {
      const ids = setup.participants.ids;
      errors.need(Array.isArray(ids) && new Set(ids).size === ids.length, `${path}.participants.ids`);
    }
  }
  if (errors.fields(setup.consumer, ['id', 'version'], `${path}.consumer`)) {
    const consumer = setup.consumer;
    const versionOk = Number.isInteger(consumer.version) && consumer.version > 0;
    errors.need(isText(consumer.id) && versionOk, `${path}.consumer`);
  }
  errors.need(isObject(setup.settings), `${path}.settings`);
}

/* ---------- program ---------- */

function checkPeople(people, errors) {
  if (!Array.isArray(people)) {
    errors.add('people');
    return new Set();
  }
  const ids = new Set();
  const identities = new Set();
  people.forEach((entry, index) => {
    const path = `people.${index}`;
    if (!errors.fields(entry, PERSON_FIELDS, path)) {
      return;
    }
    errors.need(isText(entry.id) && !ids.has(entry.id), `${path}.id`);
    ids.add(entry.id);
    if (entry.person) {
      if (errors.fields(entry.person, ['kind', 'id'], `${path}.person`)) {
        const key = `${entry.person.kind}:${entry.person.id}`;
        const kindOk = PERSON_KINDS.includes(entry.person.kind);
        const valid = kindOk && isText(entry.person.id) && !identities.has(key) && !entry.anonymous;
        errors.need(valid, `${path}.person`);
        identities.add(key);
      }
    } else {
      errors.need(entry.anonymous === true, `${path}.anonymous`);
    }
    if (entry.name !== undefined) {
      errors.need(isText(entry.name), `${path}.name`);
    }
    if (entry.on !== undefined) {
      errors.need(isDateList(entry.on), `${path}.on`);
    }
    if (entry.away !== undefined) {
      errors.need(isDateList(entry.away) && entry.on === undefined, `${path}.away`, 'Only someone always here is away');
    }
  });
  return ids;
}

function checkRule(rule, path, errors) {
  if (!isObject(rule) || !RULE_KINDS.includes(rule.kind)) {
    errors.add(`${path}.kind`, 'Unknown rule kind');
    return;
  }
  if (rule.kind === 'rotate') {
    const hasValues = Array.isArray(rule.values) && rule.values.length > 0 && rule.values.every(isText);
    const overPeople = rule.over === 'people' && isText(rule.value);
    errors.need(hasValues || overPeople, path, 'A rotation needs values, or people and a value');
  }
  if (rule.kind === 'next') {
    errors.need(isText(rule.within), `${path}.within`);
  }
  if (rule.kind === 'pick') {
    errors.need(WHEN_EMPTY.includes(rule.when_empty), `${path}.when_empty`);
  }
  if (rule.recent !== undefined) {
    errors.need(Number.isInteger(rule.recent) && rule.recent > 0, `${path}.recent`);
  }
}

function checkSpan(span, path, errors) {
  if (!errors.fields(span, ['from', 'until'], path)) {
    return;
  }
  errors.need(isDate(span.from), `${path}.from`);
  const untilOk = span.until === null || span.until === undefined || isDate(span.until);
  errors.need(untilOk, `${path}.until`);
  if (isDate(span.from) && isDate(span.until)) {
    errors.need(span.until >= span.from, `${path}.until`, 'A row cannot end before it starts');
  }
}

function checkCells(cells, path, errors) {
  if (!isObject(cells)) {
    errors.add(path, 'Object required');
    return;
  }
  for (const [date, cell] of Object.entries(cells)) {
    const cellPath = `${path}.${date}`;
    errors.need(isDate(date), cellPath, 'Cells are keyed by meeting date');
    if (!isObject(cell)) {
      errors.add(cellPath, 'Object required');
      continue;
    }
    errors.need(!Object.hasOwn(cell, 'uid'), `${cellPath}.uid`, 'A cell cannot change the row identity');
    for (const flag of CELL_FLAGS) {
      if (cell[flag] !== undefined) {
        errors.need(typeof cell[flag] === 'boolean', `${cellPath}.${flag}`);
      }
    }
  }
}

function checkRow(row, path, errors) {
  if (!errors.fields(row, ROW_FIELDS, path)) {
    return;
  }
  errors.need(isText(row.title), `${path}.title`);
  if (row.label !== undefined) {
    errors.need(typeof row.label === 'string', `${path}.label`);
  }
  errors.need(isObject(row.item) && !Object.hasOwn(row.item, 'uid'), `${path}.item`);
  checkRule(row.rule, `${path}.rule`, errors);
  if (row.span !== undefined) {
    checkSpan(row.span, `${path}.span`, errors);
  }
  for (const key of ['on', 'off']) {
    if (row[key] !== undefined) {
      errors.need(isDateList(row[key]), `${path}.${key}`);
    }
  }
  errors.need(row.span !== undefined || Array.isArray(row.on), path, 'A row needs a span or a date');
  if (row.off_from !== undefined) {
    errors.need(isDate(row.off_from), `${path}.off_from`);
  }
  if (row.cells !== undefined) {
    checkCells(row.cells, `${path}.cells`, errors);
  }
  if (row.setup !== undefined) {
    checkSetup(row.setup, `${path}.setup`, errors);
  }
}

function checkSections(sections, rows, errors) {
  if (!Array.isArray(sections)) {
    errors.add('sections');
    return;
  }
  const uids = new Set();
  const placed = new Set();
  sections.forEach((section, index) => {
    const path = `sections.${index}`;
    if (!errors.fields(section, SECTION_FIELDS, path)) {
      return;
    }
    errors.need(isText(section.uid) && !uids.has(section.uid), `${path}.uid`);
    uids.add(section.uid);
    if (!Array.isArray(section.rows)) {
      errors.add(`${path}.rows`);
      return;
    }
    section.rows.forEach((rowId, position) => {
      const rowPath = `${path}.rows.${position}`;
      if (!isObject(rows) || !Object.hasOwn(rows, rowId)) {
        errors.add(rowPath, 'Row is not defined');
        return;
      }
      errors.need(!placed.has(rowId), rowPath, 'Row is placed twice');
      placed.add(rowId);
    });
  });
  if (!isObject(rows)) {
    return;
  }
  for (const rowId of Object.keys(rows)) {
    errors.need(placed.has(rowId), `rows.${rowId}`, 'Row is in no section');
  }
}

function checkOccurrences(occurrences, errors) {
  if (!isObject(occurrences)) {
    errors.add('occurrences', 'Object required');
    return;
  }
  for (const [date, entry] of Object.entries(occurrences)) {
    const path = `occurrences.${date}`;
    errors.need(isDate(date), path, 'Occurrences are keyed by meeting date');
    if (!errors.fields(entry, OCCURRENCE_FIELDS, path)) {
      continue;
    }
    if (entry.skipped !== undefined) {
      errors.need(typeof entry.skipped === 'boolean', `${path}.skipped`);
    }
    if (entry.held_on !== undefined && entry.held_on !== null) {
      errors.need(isDate(entry.held_on), `${path}.held_on`);
    }
    if (entry.note !== undefined) {
      errors.need(typeof entry.note === 'string', `${path}.note`);
    }
  }
}

/** applied_ops: op id -> { at, revision }, the op ids saved with the program. */
function checkAppliedOps(appliedOps, errors) {
  if (appliedOps === undefined) {
    return;
  }
  if (!isObject(appliedOps)) {
    errors.add('applied_ops', 'Object required');
    return;
  }
  for (const [opId, entry] of Object.entries(appliedOps)) {
    const valid = isObject(entry) && isText(entry.at) && Number.isInteger(entry.revision);
    errors.need(valid, `applied_ops.${opId}`, 'An applied op needs its time and revision');
  }
}

export function validateProgram(program) {
  const errors = new Errors();
  if (!errors.fields(program, PROGRAM_FIELDS, 'program')) {
    return errors.result();
  }
  errors.need(program.schema === 'agenda-program/v1', 'schema');
  checkIdentity(program, errors);
  checkSections(program.sections, program.rows, errors);
  checkPeople(program.people, errors);
  if (isObject(program.rows)) {
    for (const [rowId, row] of Object.entries(program.rows)) {
      checkRow(row, `rows.${rowId}`, errors);
    }
  } else {
    errors.add('rows', 'Object required');
  }
  checkOccurrences(program.occurrences, errors);
  if (program.metadata !== undefined) {
    errors.need(isObject(program.metadata), 'metadata', 'List metadata is an object');
  }
  checkAppliedOps(program.applied_ops, errors);
  // Set by a change of meeting day, in the same write as the moved dates.
  if (program.meeting_day !== undefined && errors.fields(program.meeting_day, ['day', 'since'], 'meeting_day')) {
    errors.need(WEEKDAYS.includes(program.meeting_day.day), 'meeting_day.day');
    errors.need(isDate(program.meeting_day.since), 'meeting_day.since');
  }
  return errors.result();
}

/* ---------- an item's action ---------- */

/**
 * The action an item performs, in either encoding: a list-style `action`
 * field ('Open') or a legacy action key (`open: …`). Null when none or ambiguous.
 */
export function writtenItemAction(item) {
  const actions = itemActions(item);
  if (isText(item?.action)) {
    actions.push(item.action.toLowerCase());
  }
  const distinct = [...new Set(actions)];
  if (distinct.length === 1) {
    return distinct[0];
  }
  return null;
}
