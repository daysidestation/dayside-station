import { it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readSeedJudgeProfile, readJudgeProfile, readTopicText } from '../../../cli/guidedLesson.mjs';
import {
  validateJudgeProfile,
  decide,
  valuesOf,
  judgeProfileIdFor,
  judgeProfileIds,
  withJudgeConfig,
  validateTopicText,
  DEFAULT_JUDGE,
} from './judgeProfile.mjs';
import { korean as koreanCode } from './korean.mjs';
import { seedConfig } from '../../../cli/guidedLesson.mjs';

const korean = { ...koreanCode, ...validateTopicText(seedConfig.topic('korean'), 'korean@1') };

const open = () => structuredClone(readSeedJudgeProfile('language-open'));
const closed = () => structuredClone(readSeedJudgeProfile('language-closed'));

it('ships seed profiles that validate', () => {
  for (const id of Object.values(DEFAULT_JUDGE)) expect(validateJudgeProfile(readSeedJudgeProfile(id), id).id).toBe(id);
});

it('changes a verdict when the profile changes, with no code change', () => {
  const answers = {
    answers: { probability: 0.5 },
    pattern: { probability: 0.9 },
    grammar: { probability: 0.9 },
    effort: { probability: 0.9 },
  };
  const seed = validateJudgeProfile(open(), 'language-open');
  expect(decide(seed, valuesOf(seed, answers, korean), korean).outcome).toBe('close');
  // A gentler threshold for "answers the question".
  const gentler = open();
  gentler.verdict.rules[2].when.answers.atLeast = 0.4;
  const profile = validateJudgeProfile(gentler, 'language-open');
  expect(decide(profile, valuesOf(profile, answers, korean), korean).outcome).toBe('right');
  // The closed profile's confidence floor is config too.
  const stricter = closed();
  stricter.verdict.rules[1].when.any[0]['correct.confidence'].below = 0.95;
  const p2 = validateJudgeProfile(stricter, 'language-closed');
  const reply = { correct: { score: 3, confidence: 0.9 }, slip: { choice: 'none', confidence: 0.9 } };
  expect(decide(p2, valuesOf(p2, reply, korean), korean)).toMatchObject({ outcome: 'unsure', reason: 'low-confidence' });
  const p3 = validateJudgeProfile(closed(), 'language-closed');
  expect(decide(p3, valuesOf(p3, reply, korean), korean)).toMatchObject({ outcome: 'right', confidence: 0.9 });
  // The topic's own slip kinds count where the profile says $topicSlips.
  const batchim = { correct: { score: 2, confidence: 0.9 }, slip: { choice: 'batchim', confidence: 0.9 } };
  expect(decide(p3, valuesOf(p3, batchim, korean), korean)).toMatchObject({ outcome: 'right', slip: 'batchim' });
});

it.each([
  ['an unknown field', (p) => (p.extra = 1), /unknown field/],
  ['an unknown fact', (p) => p.facts.push('secret'), /facts/],
  ['an id that is not the file name', (p) => (p.id = 'other'), /id must match/],
  ['a question type', (p) => (p.questions[0].type = 'essay'), /type/],
  ['an unknown question field', (p) => (p.questions[0].weight = 2), /unknown field/],
  ['a question the verdict never uses', (p) => p.questions.push({ id: 'spare', type: 'yesNo', instructions: 'Is it?' }), /not used/],
  ['a probability out of 0..1', (p) => (p.verdict.rules[0].when.effort.below = 30), /out of range/],
  ['an unknown name', (p) => (p.verdict.rules[0].when = { efort: { below: 0.3 } }), /unknown name/],
  ['an unknown outcome', (p) => (p.verdict.rules[0].then.outcome = 'pass'), /outcome/],
  ['no catch-all last rule', (p) => p.verdict.rules.pop(), /last rule/],
  ['a catch-all before the end', (p) => delete p.verdict.rules[0].when, /only the last rule/],
  ['an unknown check', (p) => (p.verdict.rules[0].when.effort = { under: 0.3 }), /check/],
])('rejects a profile with %s', (_, edit, message) => {
  const p = open();
  edit(p);
  expect(() => validateJudgeProfile(p, 'language-open')).toThrow(message);
});
it('rejects a closed profile whose choice or score conditions are wrong', () => {
  const badOption = closed();
  badOption.verdict.rules[2].when.slip.in.push('typo');
  expect(() => validateJudgeProfile(badOption, 'language-closed')).toThrow(/in must list its options/);
  const badLevel = closed();
  badLevel.verdict.rules[0].when.correct.below = 9;
  expect(() => validateJudgeProfile(badLevel, 'language-closed')).toThrow(/out of range/);
  const confidenceOfYesNo = open();
  confidenceOfYesNo.verdict.rules[0].when = { 'effort.confidence': { below: 0.3 } };
  expect(() => validateJudgeProfile(confidenceOfYesNo, 'language-open')).toThrow(/unknown name/);
});

it('loads the profiles a course uses and fails a course that names a missing or mismatched one', () => {
  const course = {
    lessons: [{ adapter: { use: 'korean@1' } }],
    steps: [{ id: 's', judge: 'step-profile' }],
    journey: [{ id: 't', judge: 'language-open' }],
    policy: { judge: { closed: 'language-closed' } },
  };
  expect(judgeProfileIds(course).sort()).toEqual([
    'language-closed',
    'language-open',
    'step-profile',
    'tutor-explain',
    'tutor-misuse',
    'tutor-rubric',
  ]);
  const stepProfile = { ...closed(), id: 'step-profile' };
  const read = (id) => (id === 'step-profile' ? stepProfile : readSeedJudgeProfile(id));
  expect(Object.keys(withJudgeConfig(course, { profile: read }).judgeProfiles).sort()).toEqual(judgeProfileIds(course).sort());
  expect(() => withJudgeConfig(course, { profile: readSeedJudgeProfile })).toThrow(/judge profile step-profile not found/);
  const forMath = (id) => ({ ...read(id), adapter: 'math@1' });
  expect(() => withJudgeConfig(course, { profile: forMath })).toThrow(/is for math@1, not korean@1/);
  // Which profile an item uses: its own, else the course's for open or closed blanks.
  expect(judgeProfileIdFor(course, { item: { open: true } })).toBe('language-open');
  expect(judgeProfileIdFor(course, { item: {} })).toBe('language-closed');
  expect(judgeProfileIdFor(course, { item: {}, step: course.steps[0] })).toBe('step-profile');
  expect(judgeProfileIdFor({}, { item: { open: true } })).toBe(DEFAULT_JUDGE.open);
});

it("reads a content tree's own profile before the shipped seed", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'judge-'));
  t.onTestFinished(() => rmSync(root, { recursive: true }));
  const dir = path.join(root, 'content/school/learning-catalog/judge-profiles');
  mkdirSync(dir, { recursive: true });
  expect(readJudgeProfile(root, 'language-open').id).toBe('language-open');
  writeFileSync(path.join(dir, 'language-open.yml'), 'schema: school.judge-profile/v1\nid: language-open\nadapter: own\n');
  expect(readJudgeProfile(root, 'language-open').adapter).toBe('own');
  expect(readJudgeProfile(root, 'nope')).toBeNull();
});

it("keeps a topic's words in config: the adapter code has none, and bad words are rejected", (t) => {
  for (const key of ['notes', 'slipKinds', 'copy']) expect(koreanCode).not.toHaveProperty(key);
  const raw = seedConfig.topic('korean');
  expect(validateTopicText(raw, 'korean@1').slipKinds).toHaveProperty('batchim');
  expect(() => validateTopicText({ ...raw, extra: 1 }, 'korean@1')).toThrow(/unknown field/);
  expect(() => validateTopicText(raw, 'korean@2')).toThrow(/use must be korean@2/);
  expect(() => validateTopicText({ ...raw, copy: { feedback: { nope: 'x' } } }, 'korean@1')).toThrow(/copy/);
  // A content tree's own topic words win over the seed.
  const root = mkdtempSync(path.join(tmpdir(), 'topic-'));
  t.onTestFinished(() => rmSync(root, { recursive: true }));
  const dir = path.join(root, 'content/school/learning-catalog/guided-topics');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'korean.yml'), 'schema: school.guided-topic/v1\nuse: korean@1\nnotes: Own notes.\n');
  const course = { lessons: [{ adapter: { use: 'korean@1' } }], steps: [], journey: [] };
  const read = { profile: readSeedJudgeProfile, topic: (name) => readTopicText(root, name) };
  expect(withJudgeConfig(course, read).topicText['korean@1'].notes).toBe('Own notes.');
});
