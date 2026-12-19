/**
 * Topic adapters by `adapter.use`. A topic grades a typed answer and carries
 * the profile of its subject (for a language: name, script, the effort gate,
 * a speller, extra slip kinds, notes for the judge and learner-facing copy).
 * The engine, judge and view read only this contract, so another language
 * or a non-language topic plugs in here. The contract is in
 * __docs/reference/school/guided-lesson.md, "Topic adapters".
 */
import { korean } from './korean.mjs';

const topics = new Map([[korean.use, korean]]);
/** The topic a lesson with no adapter uses (older fixtures and courses). */
export const DEFAULT_TOPIC = korean.use;

export function topicFor(use = DEFAULT_TOPIC) {
  const topic = topics.get(use ?? DEFAULT_TOPIC);
  if (!topic) throw Error('Unsupported topic');
  return topic;
}

/** Add a topic adapter. Every topic needs `use`, `grade`, `normalize`, `compact` and `closest`. */
export function registerTopic(topic) {
  for (const key of ['grade', 'normalize', 'compact', 'closest'])
    if (typeof topic?.[key] !== 'function') throw Error('Invalid topic: ' + key);
  if (typeof topic.use !== 'string') throw Error('Invalid topic: use');
  topics.set(topic.use, topic);
  return topic;
}

/**
 * A topic adapter with its words from config (guided-topics/<name>.yml, read
 * with the course as `course.topicText`): notes for the judge, slip kinds
 * and learner copy. The code adapter has none of its own.
 */
export function topicIn(course, use) {
  const topic = topicFor(use);
  return { ...topic, ...course?.topicText?.[topic.use] };
}
