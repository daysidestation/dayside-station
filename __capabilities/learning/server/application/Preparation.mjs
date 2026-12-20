import { Forbidden, LessonError, RevisionConflict } from './ports/LessonPorts.mjs';
import { preparedBeats } from '../domain/Preparation.mjs';
import { validateLesson } from '../../portable/lesson.mjs';
import { missingCards } from '../../portable/packet.mjs';
import { resolveReference } from './ResolveReference.mjs';

export function preparation({ read, append, ports }) {
  const people = async () =>
    ((await ports.people?.()) ?? [])
      .filter((p) => p.active && p.person.kind !== 'guest')
      .map((p) => ({ id: p.person.id, name: p.display.name }));
  async function member(id) {
    if (!(await people()).some((p) => p.id === id)) throw new Forbidden('Student unavailable');
  }
  async function assigned(id, actor, expected) {
    const state = await read(id);
    const d = state.draft;
    if (
      !actor?.id ||
      !d?.assignment?.student ||
      d.assignment.student !== actor.id ||
      d.pendingCards?.length ||
      missingCards(d).length ||
      !d.assignment.shared
    )
      throw new Forbidden('Lesson unavailable');
    await member(actor.id);
    if (expected !== undefined && d.revision !== expected) throw new RevisionConflict('Draft changed');
    return state;
  }
  const project = ({ draft: d }) => ({
    id: d.id,
    objective: d.objective,
    revision: d.revision,
    beats: d.beats,
    feedback: d.feedback,
    assignment: d.assignment,
    status: d.status,
  });
  function media(d) {
    return [
      ...(d.assignment.media ?? []),
      ...d.beats
        .flatMap((b) => [
          { use: b.use, src: b.with?.src },
          { use: 'voice', src: b.narration },
        ])
        .filter((a) => a.src),
    ];
  }
  async function commit(state, patch) {
    const draft = { ...state.draft, ...patch, revision: state.draft.revision + 1 };
    await append(draft.id, state, { draft });
    return project({ draft });
  }
  return {
    people,
    member,
    async canReadAsset(id, actor, use, src) {
      try {
        const { draft } = await assigned(id, actor);
        return (
          media(draft).some((a) => a.use === use && a.src === src) ||
          (await ports.owns(id, actor.id, use, src))
        );
      } catch {
        return false;
      }
    },
    async mine(actor) {
      await member(actor.id);
      const rows = await ports.repository.list();
      return rows
        .filter((r) => r.student === actor.id && r.shared)
        .map(({ certified, ...summary }) => summary);
    },
    async open(id, actor) {
      return project(await assigned(id, actor));
    },
    async edit(id, actor, { draft, expectedRevision }) {
      const state = await assigned(id, actor, expectedRevision);
      const d = state.draft;
      if (draft?.id !== id || !Number.isInteger(expectedRevision)) throw new Forbidden('Invalid draft');
      if (
        !Array.isArray(draft.beats) ||
        draft.beats.length > 200 ||
        draft.beats.some((b) => b?.references?.length > 32)
      )
        throw new LessonError('Check slide and reference counts');
      const assets = media(d);
      for (const b of Array.isArray(draft.beats) ? draft.beats : []) {
        for (const [use, src] of [
          [b?.use, b?.with?.src],
          ['voice', b?.narration],
        ]) {
          if (
            src &&
            !assets.some((a) => a.src === src && a.use === use) &&
            (await ports.owns?.(id, actor.id, use, src))
          )
            assets.push({ use, src });
        }
      }
      const beats = preparedBeats(d.beats, draft.beats, assets, d.assignment.sources ?? []);
      if (!beats) throw new Forbidden('Use only assigned materials');
      for (const beat of beats) {
        for (const ref of beat.references) {
          if (!ref.requestedSource || d.beats.some((b) => b.references?.includes(ref))) continue;
          if (!(await resolveReference(ref, ports)).matches.length)
            throw new LessonError('Source no longer available. Remove it and search again.');
        }
      }
      return commit(state, {
        beats,
        submission: null,
        status: d.feedback ? 'changes requested' : 'preparing',
      });
    },
    async submit(id, actor, revision) {
      const state = await assigned(id, actor, revision);
      const d = state.draft;
      if (!Number.isInteger(revision) || ['waiting', 'approved'].includes(d.status))
        throw new RevisionConflict('Already submitted');
      const errors = validateLesson(d);
      if (errors.length) throw new LessonError(errors[0].message, errors);
      return commit(state, {
        submission: { by: actor.id, at: Date.now(), revision },
        status: 'waiting',
        feedback: null,
      });
    },
    async sendBack(id, actor, { expectedRevision, message, beatId }) {
      const state = await read(id);
      if (state.draft?.revision !== expectedRevision || state.draft?.status !== 'waiting')
        throw new RevisionConflict('Submission changed');
      if (
        typeof message !== 'string' ||
        !message.trim() ||
        (beatId && !state.draft.beats.some((b) => b.id === beatId))
      )
        throw new LessonError('Provide feedback');
      return commit(state, {
        submission: null,
        status: 'changes requested',
        feedback: { by: actor.id, message, beatId },
      });
    },
    async upload(id, actor, revision, use, create) {
      if (!Number.isInteger(revision)) throw new RevisionConflict('Missing revision');
      await assigned(id, actor, revision);
      const src = await create();
      await ports.grant(id, actor.id, use, src);
      return { src };
    },
    async search(id, actor, revision, term) {
      if (!Number.isInteger(revision)) throw new RevisionConflict('Missing revision');
      const { draft: d } = await assigned(id, actor, revision);
      const q = String(term).trim().toLowerCase();
      const results = [];
      for (const ref of d.assignment.sources ?? []) {
        const result = await resolveReference(ref, ports, undefined, true);
        for (const m of result.matches) {
          const text = m.material?.text ?? '';
          if ([ref.query, m.title, text].join(' ').toLowerCase().includes(q))
            results.push({ code: ref.code, query: ref.query, title: m.title, text, sourceId: m.id });
        }
      }
      return results;
    },
  };
}
