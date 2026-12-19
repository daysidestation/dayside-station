import { it, expect } from 'vitest';
import { DEFAULT_COPY, copyFor } from './copy.mjs';
import { COPY_SECTIONS, isValidCopy } from '../../domain/guidedLesson/copySchema.mjs';
import { validateTopicText } from '../../domain/guidedLesson/judgeProfile.mjs';
import { seedConfig } from '../../../cli/guidedLesson.mjs';

const korean = validateTopicText(seedConfig.topic('korean'), 'korean@1');

it('has an English default for every key a course may change, and no others', () => {
  expect(Object.keys(DEFAULT_COPY).sort()).toEqual(Object.keys(COPY_SECTIONS).sort());
  for (const [section, keys] of Object.entries(COPY_SECTIONS))
    if (keys !== '*') expect(Object.keys(DEFAULT_COPY[section]).sort(), section).toEqual([...keys].sort());
  expect(isValidCopy(DEFAULT_COPY)).toBe(true);
  // A topic's own lines are valid copy too.
  expect(isValidCopy(korean.copy)).toBe(true);
});

it('layers the defaults, the topic and the course, later winning', () => {
  const course = {
    lessons: [{ adapter: { use: 'korean@1' } }],
    topicText: { 'korean@1': korean },
    copy: { feedback: { effort: 'Try in Korean!' } },
  };
  const copy = copyFor(course);
  expect(copy.feedback.effort).toBe('Try in Korean!');
  expect(copy.feedback.personal).toBe(korean.copy.feedback.personal);
  expect(copy.nearSlip.batchim).toBe(korean.copy.nearSlip.batchim);
  expect(copy.correction.right).toBe(DEFAULT_COPY.correction.right);
});
