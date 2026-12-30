import { uuid as randomUUID } from '#system/utils/id.mjs';
import { sha256Text } from '#system/utils/sha256.mjs';
import { planDay, reduce, rulesVerdict, topicOf } from '../domain/guidedLesson/engine.mjs';
import { judgeProfileIdFor, judgeProfileIdOf } from '../domain/guidedLesson/judgeProfile.mjs';
import { topicIn } from '../domain/guidedLesson/topics.mjs';
import { authorizeAction, recordCommitted, restrictions } from './guidedLesson/interaction.mjs';
import { askTutor, judge, playSegment } from './guidedLesson/tutor.mjs';
import { judgeAnswer, sentenceOf } from './guidedLesson/answerJudge.mjs';
import { project } from './guidedLesson/view.mjs';
import { copyFor } from './guidedLesson/copy.mjs';

function requireValid(ok, status = 409) {
  if (!ok) throw Object.assign(Error('Guided lesson request unavailable'), { status });
}
function persist({ course, ...progress }) {
  return progress;
}
function rotate(status) {
  status.revision = (status.revision ?? 0) + 1;
  status.target = randomUUID();
}
// Canonical JSON: object keys sorted at every depth, so the same policy written
// in another key order has the same digest.
const canonical = (value) =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((k) => [k, canonical(value[k])]),
        )
      : value;
const digest = (value) => sha256Text(JSON.stringify(canonical(value)));

export class GuidedLessonService {
  #pending = new Map();
  constructor({
    store,
    readCourse,
    listCourseIds = () => [],
    assignment,
    today,
    now = Date.now,
    media = () => [],
    track,
    ...providers
  }) {
    Object.assign(this, { store, readCourse, listCourseIds, assignment, today, now, media, track, providers });
    this.logger = providers.logger;
  }
  async scope({ learnerId, courseId }) {
    const entry = await this.assignment({ learnerId, courseId });
    requireValid(entry, 403);
    return { scope: { learnerId, courseId, day: this.today() }, policy: entry.policy ?? {} };
  }
  context({ safety }) {
    return { ...this.providers, safety, now: this.now };
  }
  view(record, course) {
    return project(record, course, this.context(record)).view;
  }
  // Inspect the same native sitting without starting a day, re-planning, or
  // exposing an answer, grant or restriction history to the observer.
  async instructionSitting(input, revision, key) {
    const { scope } = await this.scope(input);
    const course = this.readCourse(scope.courseId);
    const record = this.store.read(scope);
    const { status } = record;
    if (course.revision !== revision || status.progress?.contentRevision !== revision ||
        status.progress.day !== scope.day) return null;
    const view = this.view(record, course);
    return { view, applied: key && status.receipt?.id === digest([scope, key]) };
  }
  async open(input, get = false, authorize = () => true) {
    const { scope, policy } = await this.scope(input);
    const course = this.readCourse(scope.courseId);
    requireValid(authorize(course), 403);
    const record = this.store.read(scope);
    const { status } = record;
    const media = this.media(course);
    const prior = status.progress;
    requireValid(!get || prior);
    // A grown-up's change to the learner's policy (a raised time limit, say)
    // applies at the next open. A record saved before the digest existed
    // counts as changed once; a same-day re-plan keeps all progress.
    const policyDigest = digest(policy);
    if (
      prior &&
      (get || !status.closed) &&
      prior.day === scope.day &&
      prior.contentRevision === course.revision &&
      digest(media) === digest(prior.media) &&
      prior.policyDigest === policyDigest
    )
      return this.view(record, course);
    const updated = this.store.update(scope, ({ status }) => {
      if (!get) {
        status.closed = false;
        status.sittingId = randomUUID();
      }
      status.progress = {
        ...persist(planDay(course, prior, { ...policy, day: scope.day, media })),
        policyDigest,
      };
      status.last = this.now();
      rotate(status);
      delete status.receipt;
    });
    return this.view(updated, course);
  }
  async report({ learnerId, courseId }) {
    const day = this.today();
    const { status, safety } = this.store.read({ learnerId, courseId, day });
    const p = status.progress;
    let course;
    try {
      course = this.readCourse(courseId);
    } catch {
      return { day, done: false, issues: ['Course unavailable'], flags: safety.flags ?? [] };
    }
    // The plan takes the assignment's policy as it stands (the saved copy is
    // never merged in), so the report sees the same limits the learner does.
    let policy = {};
    try {
      policy = (await this.assignment({ learnerId, courseId }))?.policy ?? {};
    } catch {
      /* An unreadable assignment reports under the course defaults. */
    }
    const media = this.media(course);
    const planned = planDay(course, p, { ...policy, day, media });
    return {
      day,
      done: !planned.current,
      title: course.title,
      lessons: course.lessons.map((l) => ({ id: l.id, title: l.title })),
      next: planned.current?.targetId ?? null,
      issues: [],
      flags: safety.flags ?? [],
      activeMs: planned.activeMs,
      skills: planned.skills,
      evidence: planned.evidence,
      targets: course.journey.map((t) => {
        const { status = 'open', assisted, misses, star, credit } = planned.targets[t.id] ?? {};
        const active = planned.current?.targetId === t.id ? planned.current : null;
        return {
          id: t.id,
          lessonId: t.lessonId,
          location: t.location,
          mission: t.mission,
          status: active?.stage === 'transfer' ? 'transfer' : status,
          pendingMedia: status === 'pending' ? t.media : undefined,
          // Planned without its recording (policy.missingMedia: open).
          missingMedia: status !== 'pending' && t.media && !media.includes(t.media) ? t.media : undefined,
          assisted: assisted || active?.assisted || active?.hinted,
          misses,
          reported: planned.inventory[t.id]?.reported === true,
          // Proved a reported item right when offered (spotCheck: offer).
          ...(star && { star: true }),
          // Written after credit for trying, not on his own.
          ...(credit && { credit }),
        };
      }),
    };
  }
  async action(input, event, authorized = () => true) {
    const { scope } = await this.scope(input);
    const { key, type, sittingId, target, revision, value, audio } = event;
    requireValid(typeof key === 'string' && key.length && key.length <= 128, 400);
    const id = digest([scope, key]);
    const signature = digest([id, sittingId, target, revision, type, value, audio]);
    const slot = digest([scope, sittingId, revision]);
    const pending = this.#pending.get(slot);
    if (pending) {
      requireValid(pending.signature === signature);
      return pending.promise;
    }
    const promise = this.apply(scope, event, authorized, id, signature);
    this.#pending.set(slot, { promise, signature });
    try {
      return await promise;
    } finally {
      this.#pending.delete(slot);
    }
  }
  async apply(scope, event, authorized, id, signature) {
    // `enteredBy` is the account of an instructor working the learner's lesson. The learner's own screen sends none.
    const { type, sittingId, target, revision, audio, enteredBy } = event;
    let { value } = event;
    const course = this.readCourse(scope.courseId);
    const record = this.store.read(scope);
    const { status, safety } = record;
    const prior = status.progress;
    requireValid(
      prior?.day === scope.day &&
        prior.contentRevision === course.revision &&
        sittingId === status.sittingId,
    );
    const context = this.context(record);
    // The course's topic (with its words from config) for the misuse lists and
    // the voices, and its judge profiles for the tutor's questions.
    context.topic = topicIn(course, course.lessons.find((l) => l.adapter?.use)?.adapter?.use);
    context.judges = Object.fromEntries(
      ['rubric', 'explain', 'misuse'].map((kind) => [kind, course.judgeProfiles?.[judgeProfileIdOf(course, kind)]]),
    );
    const initial = project(record, course, context);
    if (status.receipt?.id === id) {
      requireValid(status.receipt.signature === signature);
      const blocked = restrictions(context);
      return {
        ...initial.view,
        ...(!blocked.free && !blocked.progression && status.receipt.generation === safety.generation
          ? status.receipt.extra
          : {}),
      };
    }
    requireValid(
      !status.closed &&
        target === status.target &&
        revision === status.revision &&
        !record.events.some((e) => e.id === id),
    );
    const generation = safety.generation;
    context.isCurrent = () => {
      const latest = this.store.read(scope);
      return (
        authorized() &&
        latest.safety.generation === generation &&
        latest.status.revision === revision &&
        scope.day === this.today()
      );
    };
    const { view, options, item, tutor, segments } = initial;
    if (!view.allowed.includes(type) && type !== 'close') {
      if (view.restrictions.progression || (view.restrictions.free && ['answer', 'ask'].includes(type))) {
        this.logAction(scope, { type, action: type, value, prior, candidate: prior, refused: true });
        return view;
      }
      requireValid(false);
    }
    if (type === 'inventory') {
      const group = prior.current.group;
      requireValid(
        Array.isArray(value) &&
          value.length <= group.length &&
          value.every((n) => Number.isInteger(n) && n >= 1 && n <= group.length),
        400,
      );
      value = value.map((n) => group[n - 1]);
    }
    if (type === 'answer' && options) {
      requireValid(options.includes(value), 400);
      context.structured = true;
    }
    let grant, clip, judgment;
    // The item's context, for the misuse model (so a real attempt is not taken for misuse).
    const about = item
      ? {
          instruction: item.ask ?? null,
          sentence: sentenceOf(item.prompt),
          answer: item.open ? null : (item.answer ?? null),
          examples: item.open ? [item.answer, ...(item.accept ?? [])].filter(Boolean) : [],
        }
      : {};
    // A typed answer's rules verdict comes first: right or close cannot be junk.
    const rules = type === 'answer' && item ? rulesVerdict({ ...prior, course }, value) : null;
    const settled = Boolean(rules?.correct || rules?.mistake === 'near');
    if (type === 'ask') {
      requireValid(
        audio === undefined ||
          (typeof audio === 'string' && audio.length <= 1500000 && /^[a-zA-Z0-9+/]+=*$/.test(audio)),
        400,
      );
      grant = await askTutor(
        context,
        { value, audio: audio ? Buffer.from(audio, 'base64') : undefined },
        tutor,
        about,
      );
    } else if (type === 'play') {
      const index = view.audio.findIndex((a) => a.handle === value);
      requireValid(index >= 0);
      grant = await authorizeAction(context, { type });
      if (grant.allowed && context.isCurrent()) {
        const { track } = segments[index];
        clip = track
          ? { audio: this.track(track), contentType: 'audio/mpeg' }
          : await playSegment(context, segments, index);
      }
    } else {
      grant = await authorizeAction(context, { type, value, settled, about });
      if (grant.allowed && type === 'answer' && context.isCurrent()) {
        // An open question keeps its own rubric; a typed answer the rules could
        // not settle goes to the typed-decision judge with the lesson's context.
        if (item.criteria) {
          if (rules?.mistake === 'form')
            judgment = await judge(context, {
              value,
              criteria: item.criteria,
              situation: tutor.situation,
            });
        } else if (!context.structured && rules?.provisional) {
          const c = prior.current;
          const step = course.steps.find((x) => x.id === c.skill);
          const target = course.journey.find((x) => x.id === c.targetId);
          // The judge profile (config) for this blank, and its topic adapter.
          // The Teach me this example is the step's own, not the target's.
          const own = c.stage === 'guided' ? null : target;
          const profile = course.judgeProfiles?.[judgeProfileIdFor(course, { item, step, target: own })];
          judgment = await judgeAnswer(
            context,
            { item, value, rules, step, target: own, profile, topic: topicIn(course, topicOf({ ...prior, course }, target ?? step).use) },
            {
              logger: this.logger,
              meta: { learnerId: scope.learnerId, courseId: scope.courseId, targetId: c.targetId ?? null, stage: c.stage },
            },
          );
        }
      }
    }
    // Providers never hold the learner transaction. Recheck grant, enrollment,
    // content and both course and learner revisions before releasing anything.
    requireValid((await this.assignment(scope)) && authorized(), 403);
    requireValid(
      this.today() === scope.day && this.readCourse(scope.courseId).revision === course.revision,
    );
    const latest = this.store.read(scope);
    if (latest.safety.generation !== generation) return this.view(latest, course);
    requireValid(latest.status.revision === revision);
    if (!grant.allowed) {
      this.logAction(scope, { type, action: type, value, prior, candidate: prior, refused: true, junk: grant.junk });
      if (safety.generation !== generation)
        this.store.update(scope, (r) => {
          // A different course can commit timing samples during a decision
          // without advancing the restriction generation. Keep those samples.
          r.safety.generation = safety.generation;
          r.safety.freeUntil = safety.freeUntil;
          (r.safety.flags ??= []).push(safety.flags.at(-1));
          // A burst starts the count again after its pause.
          if (grant.burst) r.safety.junk = [];
        });
      // One piece of junk: its time joins the learner's count (other courses'
      // too), and he stays where he was with a plain line. Nothing else moves.
      else if (grant.junk)
        this.store.update(scope, (r) => {
          r.safety.junk = [...new Set([...(r.safety.junk ?? []), grant.at])].filter((at) => grant.at - at < 3600000);
        });
      const shown = this.view(record, course);
      const plain = grant.junk && !grant.burst ? copyFor(course).feedback.junk : null;
      return {
        ...shown,
        ...(grant.structured ? { structured: true } : {}),
        ...(plain ? (type === 'ask' ? { reply: plain } : { feedback: plain }) : {}),
      };
    }
    if (type === 'play') {
      this.logAction(scope, { type, action: type, value: undefined, prior, candidate: prior, refused: false });
      return {
        ...view,
        ...(clip?.audio
          ? {
              clip: { audio: Buffer.from(clip.audio).toString('base64'), contentType: clip.contentType },
            }
          : {}),
      };
    }
    const now = this.now();
    const activeMs = Math.max(0, Math.min(60000, now - status.last));
    // A question to the tutor is help, but it never climbs the hint ladder.
    const action = ['example', 'explain'].includes(type)
      ? 'hint'
      : type === 'ask' && view.allowed.includes('hint')
        ? 'ask'
        : ['ask', 'close'].includes(type)
          ? 'tick'
          : type;
    const candidate = persist(reduce({ ...prior, course }, { type: action, value, judgment, activeMs, enteredBy, demonstrated: event.demonstrated }));
    const extra = {};
    let refused = false;
    const saved = this.store.update(
      scope,
      (r) => {
        const gate = recordCommitted(this.context(r), { type });
        refused = !gate.allowed;
        if (!gate.allowed) return;
        if (type === 'ask' && candidate.current) extra.reply = grant.text;
        Object.assign(r.status, {
          progress: candidate,
          closed: type === 'close',
          last: now,
          receipt: { id, signature, generation, extra },
        });
        rotate(r.status);
        r.events.push({
          id,
          type,
          time: now,
          revision,
          targetId: prior.current?.targetId,
          itemId: prior.current?.itemId,
          ...(enteredBy && { enteredBy }),
        });
      },
      latest.status.version,
    );
    // A refused commit saved nothing, so the log reports the state as it stands.
    this.logAction(scope, { type, action, value, prior, candidate: refused ? prior : candidate, refused });
    return { ...this.view(saved, course), ...extra };
  }
  // Every step he takes is legible in the log store: what he did, what he
  // typed or asked, and how it was judged. Only a verdict this action made is
  // reported, never the previous answer's.
  logAction(scope, entry) {
    try {
      this.#logAction(scope, entry);
    } catch {
      /* A logger fault never fails a committed action. */
    }
  }
  #logAction(scope, { type, action, value, prior, candidate, refused, junk }) {
    const pushed = (candidate.evidence?.length ?? 0) > (prior.evidence?.length ?? 0);
    const fresh = pushed ? candidate.evidence.at(-1) : null;
    // The item the action was taken on, and its hint count once the action applied.
    const now = candidate.current;
    const item = prior.current ?? now ?? fresh ?? {};
    const after = now && now.targetId === item.targetId && now.stage === item.stage ? now : (fresh ?? item);
    const judged = fresh && 'correct' in fresh;
    this.logger?.info?.('school.guided-lesson.action', {
      learnerId: scope.learnerId,
      courseId: scope.courseId,
      type,
      action,
      outcome: refused ? 'refused' : 'done',
      // A mash, taunt or swear word, kept so a grown-up can see it.
      ...(junk ? { junk: true } : {}),
      targetId: item.targetId ?? null,
      stage: item.stage ?? null,
      next: now?.stage ?? null,
      typed:
        ['answer', 'ask'].includes(type) && typeof value === 'string'
          ? value.trim().slice(0, 200)
          : undefined,
      correct: judged ? fresh.correct : null,
      mistake: judged ? (fresh.mistake ?? null) : null,
      hints: after.hints ?? 0,
      slip: judged ? (fresh.slip ?? null) : null,
      by: judged ? (fresh.by ?? 'rules') : null,
      confidence: judged ? (fresh.confidence ?? null) : null,
    });
  }
}
