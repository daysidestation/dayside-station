/**
 * The question check for one course package. `catalog validate` resolves
 * courses, lessons and the bank each lesson names, but it never opens a bank's
 * questions; a lesson whose quiz has two options, or a multi-select with one
 * answer, passes it and fails only when a learner opens it. This walks one
 * course folder and runs every question bank in it through the same
 * `validateQuestionBank` the server uses, plus the lesson-to-bank seams a
 * hand-written compact lesson can get wrong.
 *
 * Read-only. Used by `school.mjs catalog banks <subject/course>` and by the
 * course-authoring agent skill (.agents/skills/course-authoring).
 */
import { fileExists, readDirectory, readTextFromPath } from '../../../../__backend/src/0_system/utils/FileIO.mjs';
import path from 'node:path';
import yaml from 'js-yaml';
import { validateQuestionBank } from '../server/domain/questionBankValidation.mjs';
import { SUBJECT_IDS } from '../server/domain/curriculum/unitValidation.mjs';

const BANK_SCHEMAS = new Set(['school.question-bank/v1', 'school.question-bank/v2']);

function yamlFiles(dir) {
  const out = [];
  for (const entry of readDirectory(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...yamlFiles(file));
    else if (entry.isFile() && /\.ya?ml$/u.test(entry.name)) out.push(file);
  }
  return out.sort();
}

/**
 * @param {string} courseDir  <data>/content/school/<subject>/<course>
 * @param {{subject: string, course: string}} ids
 * @returns {{banks: number, invalid: number, questions: number, errors: string[]}}
 */
export function checkCourseBanks(courseDir, { subject, course }) {
  const errors = [];
  let banks = 0;
  let invalid = 0;
  let questions = 0;
  // A shelf outside the nine is not an error to the catalog: the course just never shows up.
  if (!SUBJECT_IDS.includes(subject)) errors.push(`"${subject}" is not a subject shelf; use one of: ${SUBJECT_IDS.join(' ')}`);
  if (!fileExists(courseDir)) return { banks, invalid, questions, errors: [...errors, `no course folder at ${courseDir}`] };
  const bankIds = new Map();
  for (const file of yamlFiles(courseDir)) {
    const rel = path.relative(courseDir, file);
    let raw;
    try { raw = yaml.load(readTextFromPath(file)); } catch (err) {
      errors.push(`${rel}: not valid YAML (${err.reason || err.message})`);
      continue;
    }
    if (!raw || typeof raw !== 'object' || !BANK_SCHEMAS.has(raw.schema)) continue;
    banks += 1;
    const result = validateQuestionBank(raw);
    if (!result.ok) { invalid += 1; result.errors.forEach((e) => errors.push(`${rel}: ${e}`)); }
    else questions += result.bank.items.length;
    if (typeof raw.id === 'string') {
      if (!raw.id.startsWith(`${subject}/${course}/`)) errors.push(`${rel}: id "${raw.id}" should start with ${subject}/${course}/`);
      if (bankIds.has(raw.id)) errors.push(`${rel}: id "${raw.id}" is also used by ${bankIds.get(raw.id)}`);
      else bankIds.set(raw.id, rel);
    }
    const lesson = raw.lesson;
    if (lesson && typeof lesson === 'object') {
      if (lesson.bank !== raw.id) errors.push(`${rel}: lesson.bank "${lesson.bank}" must equal the bank id "${raw.id}"`);
      if (lesson.subject !== subject) errors.push(`${rel}: lesson.subject "${lesson.subject}" must be the shelf "${subject}"`);
      if (lesson.courseId !== course) errors.push(`${rel}: lesson.courseId "${lesson.courseId}" must be the course folder "${course}"`);
      if (typeof lesson.unitId !== 'string' || !lesson.unitId || lesson.unitId.includes('/')) errors.push(`${rel}: lesson.unitId must be a name with no slashes`);
      const state = lesson.provenance?.reviewState;
      // Only `approved` reaches a learner; a missing state hides the lesson without saying why.
      if (typeof state !== 'string' || !state) errors.push(`${rel}: lesson.provenance.reviewState is missing (draft until approved)`);
    }
  }
  if (!banks) errors.push('no question banks found in the course folder');
  return { banks, invalid, questions, errors };
}
