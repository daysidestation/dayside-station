import { validateLesson } from '../../portable/lesson.mjs';
import { approvedReference, resolveReference } from './ResolveReference.mjs';
import { LessonError, Forbidden, MissingLesson, RevisionConflict } from './ports/LessonPorts.mjs';

export function canPublish(actor) {
  return !!actor?.id && Array.isArray(actor.roles) &&
    actor.roles.some(role => ['owner','parent','admin','sysadmin'].includes(role));
}

function checkRevision(state, expected) {
  if ((state.draft?.revision ?? 0) !== expected) throw new RevisionConflict('Stale draft');
}

/** @param {import('./ports/LessonPorts.mjs').LessonPorts} ports */
export function createLessonService(ports) {
  const read = id => {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new LessonError('Invalid lesson ID');
    return ports.repository.read(id);
  };
  async function append(id, state, event) {
    if (!await ports.repository.append(id, state, event)) throw new RevisionConflict('Stale draft');
  }
  async function saveDraft(draft, expectedRevision) {
    const copy = structuredClone(draft);
    const state = await read(copy?.id);
    checkRevision(state, expectedRevision);
    copy.revision = expectedRevision + 1;
    delete copy.publisher;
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
            if (typeof ref?.id !== 'string' || !ref.id.trim() || ids.has(ref.id)) throw new LessonError('Expected a unique reference ID');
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
  async function publish(id, expectedRevision, actor) {
    if (!canPublish(actor)) throw new Forbidden('Forbidden');
    const state = await read(id);
    checkRevision(state, expectedRevision);
    if (!state.draft) throw new MissingLesson('Draft not found');
    const existing = state.publications.find(item => item.revision === expectedRevision);
    if (existing) return ports.repository.publication(id, existing);
    const { draft, errors } = await review(state.draft, true);
    if (errors.length) throw new LessonError(errors[0].message, errors);
    const published = { ...draft, publisher: actor.id };
    delete published.pendingCards;
    await append(id, state, { published });
    return published;
  }
  async function getPublished(id, revision) {
    const { publications } = await read(id);
    const item = revision == null ? publications.at(-1) : publications.find(row => row.revision === revision);
    if (!item) throw new MissingLesson('Publication not found');
    return ports.repository.publication(id, item);
  }
  async function openReference(id, revision, beatId, referenceId) {
    if (!Number.isSafeInteger(revision)) throw new LessonError('Missing publication revision');
    const lesson = await getPublished(id, revision);
    const beat = lesson.beats.find(item => item.id === beatId);
    const ref = beat?.references?.find(item => item.id === referenceId);
    if (!ref) throw new MissingLesson('Reference not found');
    if (ref.mode !== 'live') return ref;
    if (!ref.optional || !ref.sourceId) throw new LessonError('Invalid live reference');
    const { matches, reason } = await resolveReference(ref, ports, ref.sourceId);
    if (!matches.length) return { ...ref, mode: 'unavailable', reason };
    return matches[0].material ? { ...ref, material: matches[0].material } : ref;
  }
  return { list: () => ports.repository.list(), saveDraft, getDraft, publish, getPublished, openReference, preview: async id => review(await getDraft(id), false),
    history: async id => (await read(id)).publications.map(({ revision, publisher, author, objective }) =>
      ({ revision, publisher, author, objective })) };
}
