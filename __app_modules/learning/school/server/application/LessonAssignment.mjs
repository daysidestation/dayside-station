import { workbookPresentation } from './WorkbookPresentation.mjs';

function requireValid(ok, status = 409) {
  if (!ok) throw Object.assign(Error('Lesson assignment unavailable'), { status });
}
const questions = (lesson) => lesson?.beats.filter((b) => b.use === 'choice@1') ?? [];
const eligible = (b) =>
  b.use === 'choice@1' && b.attributed !== false && ['one', 'each'].includes(b.response) && Number.isInteger(b.answerKey);

export function lessonAssignment({ learning, assignment, store, evidence, readCourse }) {
  const rooms = learning.assignedRooms(evidence);
  const verify = async (scope) => requireValid(await assignment(scope), 403);
  async function review(input) {
    await verify(input);
    const { lessonId } = input;
    const latest = await learning.lessons.getPublished(lessonId);
    const saved = store.read(input);
    const prior = saved && (await learning.lessons.getPublished(lessonId, saved.revision));
    const old = questions(prior),
      current = questions(latest);
    const removed = old.filter((b) => !current.some((q) => q.id === b.id)).map((b) => b.id);
    const changed = current
      .filter((b) => old.some((q) => q.id === b.id && JSON.stringify(q) !== JSON.stringify(b)))
      .map((b) => b.id);
    const issues = [];
    const source = latest.source;
    if (source?.courseId === input.courseId && Array.isArray(source.sequence)) {
      try {
        const book = workbookPresentation(readCourse(input.courseId));
        const available = new Set(book.items.map((item) => item.id));
        for (const ref of source.sequence)
          if (typeof ref === 'string' && !available.has(ref)) issues.push('Unavailable step · ' + ref);
        if (book.revision !== source.revision)
          issues.push('Workbook changed since selection. This publication retains the original slides.');
      } catch {
        issues.push('Workbook unavailable for comparison.');
      }
    }
    return {
      revision: latest.revision,
      saved,
      removed,
      changed,
      issues,
      questions: current.map((b) => ({
        id: b.id,
        prompt: b.with.prompt,
        options: b.with.options,
        answerKey: b.answerKey,
        eligible: eligible(b),
      })),
    };
  }
  async function adopt(input, { revision, rules }) {
    const result = await review(input);
    requireValid(
      revision === result.revision &&
        Array.isArray(rules) &&
        new Set(rules.map((r) => r?.beatId)).size === rules.length,
    );
    const mapped = rules.map((r) => {
      requireValid(
        result.questions.some((q) => q.id === r?.beatId && q.eligible) &&
          typeof r.skill === 'string' &&
          r.skill.trim(),
      );
      return { beatId: r.beatId, skill: r.skill.trim() };
    });
    const mappingVersion = (store.read(input)?.mappingVersion ?? 0) + 1;
    const saved = { ...input, revision, mappingVersion, rules: mapped };
    store.write(input, saved);
    return { ...result, saved };
  }
  function mapped(input, published, policy, mappingVersion) {
    const { revision } = published;
    requireValid(
      policy &&
        policy.revision === revision &&
        Number.isSafeInteger(mappingVersion) &&
        policy.mappingVersion === mappingVersion &&
        policy.learnerId === input.learnerId &&
        policy.courseId === input.courseId &&
        policy.lessonId === input.lessonId,
    );

    const ids = new Set(policy.rules.map(rule => rule.beatId));
    const beats = published.beats.map(beat => ({ ...beat, graded: ids.has(beat.id) }));
    requireValid(beats.filter(b => b.graded && eligible(b)).length === ids.size);
    return { ...published, beats };
  }
  // A family publication's author cannot declare a School grade. Only an
  // adopted mapping for this learner, course and revision enables evidence.
  async function instructionLesson(input, published) {
    const policy = store.read(input);
    if (!policy) return null;
    await verify(input);
    const lesson = mapped(input, published, policy, policy.mappingVersion);
    requireValid(store.read(input)?.mappingVersion === policy.mappingVersion);
    return { lesson, rules: policy.rules, mappingVersion: policy.mappingVersion };
  }
  async function start(input, revision, bindings, mappingVersion) {
    await verify(input);
    const policy = store.read(input);
    requireValid(policy && policy.revision === revision && policy.mappingVersion === mappingVersion);
    if (bindings !== undefined) {
      requireValid(
        bindings &&
          typeof bindings === 'object' &&
          !Array.isArray(bindings) &&
          Object.keys(bindings).length <= 32 &&
          Object.keys(bindings).every((key) => /^gamepad:\d+:.{1,512}$/.test(key)),
        400,
      );
    }
    const devices = bindings ?? { teacher: input.learnerId };
    const learners = [...new Set(Object.values(devices))];
    requireValid(learners.includes(input.learnerId), 403);
    for (const learnerId of learners) {
      requireValid(typeof learnerId === 'string' && /^[a-z0-9][a-z0-9_-]{0,127}$/i.test(learnerId), 400);
      if (learnerId !== input.learnerId) await verify({ learnerId, courseId: input.courseId });
    }
    const published = await learning.lessons.getPublished(input.lessonId, revision);
    const lesson = mapped(input, published, policy, mappingVersion);
    const participants = learners.map((id) => ({
      participant_id: id,
      identity: { kind: 'user', id },
      display: { name: id },
    }));
    // Enrollment and publication reads may have overlapped another adoption.
    requireValid(store.read(input)?.mappingVersion === mappingVersion);
    return rooms.start({
      lesson,
      policy: { ...policy, learners },
      mode: 'named',
      roster: { participants, bindings: devices },
    });
  }
  function authorize(scope) {
    return async (policy, roster) => {
      requireValid(!policy?.instruction && policy?.learnerId === scope.learnerId && policy.courseId === scope.courseId, 403);
      for (const learnerId of policy.learners) await verify({ learnerId, courseId: scope.courseId });
    };
  }
  function read(scope, id) {
    return rooms.access(id, authorize(scope));
  }
  async function command(scope, id, command) {
    const {
      type,
      commandId,
      revision,
      pollId,
      referenceId,
      choice,
      deviceId = 'teacher',
    } = command ?? {};
    requireValid(
      ['open', 'close', 'vote', 'reveal', 'next', 'end', 'reference', 'return'].includes(type),
      400,
    );
    return rooms.access(
      id,
      async (policy, roster) => {
        await authorize(scope)(policy, roster);
        if (type === 'vote')
          requireValid(typeof deviceId === 'string' && Object.hasOwn(roster.bindings, deviceId), 403);
      },
      { type, commandId, revision, pollId, referenceId, choice, deviceId },
    );
  }
  async function workbook(scope) {
    await verify(scope);
    return workbookPresentation(readCourse(scope.courseId));
  }
  async function draft(input, { sequence, revision }, teacher) {
    const provider = await workbook(input);
    const doc = provider.select(input.lessonId, sequence, revision);
    return learning.lessons.saveDraft({ ...doc, author: 'teacher', authorId: teacher }, 0);
  }
  return { review, adopt, start, read, command, workbook, draft, instructionLesson, verify };
}
