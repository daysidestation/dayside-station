import { preparation } from './Preparation.mjs';
import { preparationStatus } from '../domain/Preparation.mjs';
import { missingCards } from '../../portable/packet.mjs';
import { validateLesson } from '../../portable/lesson.mjs';
import { approvedReference, resolveReference } from './ResolveReference.mjs';
import { LessonError, Forbidden, MissingLesson, RevisionConflict } from './ports/LessonPorts.mjs';
import { rolesAllow } from '#shared/contracts/rolePermissions.mjs';

export function canPublish(actor) {
  return (
    !!actor?.id &&
    Array.isArray(actor.roles) &&
    rolesAllow(actor.roles, 'lessons.publish')
  );
}

function checkRevision(state, expected) {
  if ((state.draft?.revision ?? 0) !== expected) throw new RevisionConflict('Stale draft');
}

/** @param {import('./ports/LessonPorts.mjs').LessonPorts} ports */
export function createLessonService(ports) {
  const read = async (id) => {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id))
      throw new LessonError('Invalid lesson ID');
    const state = await ports.repository.read(id);
    if (state.draft?.assignment) state.draft.status = preparationStatus(state.draft, state.publications);
    return state;
  };
  async function append(id, state, event) {
    if (!(await ports.repository.append(id, state, event))) throw new RevisionConflict('Stale draft');
  }
  const workflow = preparation({ read, append, ports });
  async function saveDraft(draft, expectedRevision, actor) {
    const copy = structuredClone(draft);
    const state = await read(copy?.id);
    checkRevision(state, expectedRevision);
    copy.revision = expectedRevision + 1;
    delete copy.publisher;
    delete copy.certification;
    delete copy.submission;
    delete copy.feedback;
    delete copy.status;
    if (state.draft?.assignment?.student && !copy.assignment)
      throw new LessonError('Remove the student assignment explicitly');
    if (copy.assignment) {
      const { student, shared, sources = [] } = copy.assignment;
      if (typeof shared !== 'undefined' && typeof shared !== 'boolean')
        throw new LessonError('Invalid sharing state');
      if (student) await workflow.member(student);
      if (shared && !copy.objective?.trim()) throw new LessonError('Set an objective before sharing');
      if (shared && (!Array.isArray(copy.beats) || copy.beats.some((b) => !b?.id || !b.use)))
        throw new LessonError('Repair slides before sharing');
      if (shared && (!student || copy.pendingCards?.length || missingCards(copy).length))
        throw new LessonError('Assign a student and finish capture first');
      if (
        !Array.isArray(sources) ||
        sources.length > 24 ||
        sources.some(
          (r) =>
            !['SC', 'PX', 'WP'].includes(r?.code) ||
            typeof r.query !== 'string' ||
            !r.query.trim() ||
            r.query.length > 256,
        )
      )
        throw new LessonError('Check allowed sources');
      if (student && state.draft?.assignment?.student === student) {
        copy.feedback = state.draft.feedback;
        if (shared && state.draft.status === 'waiting') copy.submission = state.draft.submission;
      }
      copy.assignment.preparer = state.draft?.assignment?.preparer ?? actor?.id;
      copy.status = preparationStatus(copy, []);
    }
    await append(copy.id, state, { draft: copy });
    return copy;
  }
  async function getDraft(id) {
    const { draft } = await read(id);
    if (!draft) throw new MissingLesson('Draft not found');
    return draft;
  }
  async function review(draft, publishing) {
    const errors = validateLesson(draft);
    const references = [];
    const ids = new Set();
    if (Array.isArray(draft.beats)) {
      for (const [index, beat] of draft.beats.entries()) {
        if (beat?.references === undefined) continue;
        const prefix = 'beats[' + index + '].references';
        if (!Array.isArray(beat.references)) {
          errors.push({ path: prefix, message: 'Expected references' });
          continue;
        }
        for (const [i, ref] of beat.references.entries()) {
          const path = prefix + '[' + i + ']';
          try {
            if (typeof ref?.id !== 'string' || !ref.id.trim() || ids.has(ref.id))
              throw new LessonError('Expected a unique reference ID');
            ids.add(ref.id);
            const result = await resolveReference(ref, ports);
            references.push({ ...result, path });
            const approved = approvedReference(ref, result, beat);
            if (publishing) beat.references[i] = approved;
          } catch (error) {
            if (!(error instanceof LessonError)) throw error;
            errors.push({ path, message: error.message });
          }
        }
      }
    }
    return { draft, errors, references };
  }
  async function publish(id, expectedRevision, actor, confirmed = false) {
    if (!canPublish(actor)) throw new Forbidden('Forbidden');
    const state = await read(id);
    checkRevision(state, expectedRevision);
    if (!state.draft) throw new MissingLesson('Draft not found');
    const existing = state.publications.find((item) => item.revision === expectedRevision);
    if (existing) {
      const published = await ports.repository.publication(id, existing);
      await ports.release?.(published);
      return published;
    }
    if (state.draft.assignment?.student && (!state.draft.submission || !confirmed))
      throw new Forbidden('Review a submitted revision before certification');
    if (state.draft.assignment?.student) await workflow.member(state.draft.assignment.student);
    if (missingCards(state.draft).length) throw new LessonError('Finish the packet first');
    const { draft, errors } = await review(state.draft, true);
    if (errors.length) throw new LessonError(errors[0].message, errors);
    const published = { ...draft, publisher: actor.id };
    if (draft.assignment?.student)
      published.certification = {
        reviewer: actor.id,
        at: Date.now(),
        revision: expectedRevision,
        student: draft.assignment.student,
        submitted: draft.submission,
      };
    for (const key of ['pendingCards', 'packet', 'assignment', 'feedback', 'submission', 'status'])
      delete published[key];
    await append(id, state, { published });
    await ports.release?.(published);
    return published;
  }
  async function getPublished(id, revision) {
    const { publications } = await read(id);
    const item =
      revision == null ? publications.at(-1) : publications.find((row) => row.revision === revision);
    if (!item) throw new MissingLesson('Publication not found');
    return ports.repository.publication(id, item);
  }
  async function openReference(id, revision, beatId, referenceId) {
    if (!Number.isSafeInteger(revision)) throw new LessonError('Missing publication revision');
    const lesson = await getPublished(id, revision);
    const beat = lesson.beats.find((item) => item.id === beatId);
    const ref = beat?.references?.find((item) => item.id === referenceId);
    if (!ref) throw new MissingLesson('Reference not found');
    if (ref.mode !== 'live') return ref;
    if (!ref.optional || !ref.sourceId) throw new LessonError('Invalid live reference');
    const { matches, reason } = await resolveReference(ref, ports, ref.sourceId);
    if (!matches.length) return { ...ref, mode: 'unavailable', reason };
    return matches[0].material ? { ...ref, material: matches[0].material } : ref;
  }
  return {
    workflow,
    list: () => ports.repository.list(),
    saveDraft,
    getDraft,
    publish,
    getPublished,
    openReference,
    preview: async (id) => review(await getDraft(id), false),
    history: async (id) =>
      (await read(id)).publications.map(({ revision, publisher, author, objective }) => ({
        revision,
        publisher,
        author,
        objective,
      })),
  };
}
