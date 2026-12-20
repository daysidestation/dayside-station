import { answerFilter, reservedAnswers } from '../domain/guidedLesson/engine.mjs';
// Only these fields can cross into a draft. Keep judge configuration, hints,
// release gates and personal state within Guided Lesson.
export function workbookPresentation(course) {
  const entries = new Map(),
    issues = [];
  const text = (id, prompt) =>
    entries.set(id, { id, use: 'text@1', with: { text: prompt }, response: 'none' });
  const permitted = answerFilter(reservedAnswers({ course, targets: {} }));
  for (const step of course.steps) {
    const base = step.lessonId + '/' + step.id;
    if (Array.isArray(step.examples))
      step.examples.forEach((example, index) => {
        const ref = base + '/example/' + index;
        if (
          [example?.ko, example?.gloss].every((v) => typeof v === 'string' && v.trim() && permitted(v)) &&
          permitted(example.ko + ' · ' + example.gloss)
        )
          text(ref, example.ko + ' · ' + example.gloss);
        else issues.push(ref);
      });
    if (!step.items?.length || step.figure || step.generate) {
      issues.push(base);
      continue;
    }
    for (const item of [...step.items, ...(step.checkpoint ? [step.checkpoint] : [])]) {
      const id = base + '/' + (item === step.checkpoint ? 'checkpoint/0' : item.id);
      if (item.figure || !permitted(item.prompt, true)) {
        issues.push(id);
        continue;
      }
      if (!item.decoys?.length) {
        text(id, item.prompt);
        continue;
      }
      const options = [item.answer, ...item.decoys].sort();
      if (
        new Set(options).size !== options.length ||
        !options.every((value) => typeof value === 'string' && permitted(value))
      ) {
        issues.push(id);
        continue;
      }
      entries.set(id, {
        id,
        use: 'choice@1',
        with: { prompt: item.prompt, options },
        answerKey: options.indexOf(item.answer),
        response: 'each',
        graded: true,
      });
    }
  }
  for (const target of course.journey) {
    const id = target.lessonId + '/' + target.id;
    if (target.media || target.context) {
      issues.push(id);
      continue;
    }
    const prompt = target.prompt.map((token) => (typeof token === 'string' ? token : '____')).join('');
    if (prompt.trim() && permitted(prompt, true)) text(id, prompt);
    else issues.push(id);
  }
  return {
    issues,
    revision: course.revision,
    items: Array.from(entries, ([id, b]) => ({ id, prompt: b.with.text ?? b.with.prompt })),
    select(id, sequence, revision) {
      if (
        revision !== course.revision ||
        !Array.isArray(sequence) ||
        !sequence.length ||
        new Set(sequence).size !== sequence.length ||
        sequence.some((ref) => !entries.has(ref))
      )
        throw Object.assign(Error('Review workbook selection'), { status: 409 });
      return {
        id,
        objective: course.title && permitted(course.title) ? course.title : 'Workbook',
        source: { courseId: course.id, revision, sequence },
        beats: sequence.map((ref) => entries.get(ref)),
      };
    },
  };
}
