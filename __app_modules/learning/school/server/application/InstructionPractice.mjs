import { fingerprint } from '#system/utils/canonicalJson.mjs';

const conflict = { status: 'conflict' };
const cancelled = { cancelled: true };
const receipt = (id, revision) => ({ status: 'accepted', attemptId: id, resumeRef: id, revision });
const scopeKey = ({ sessionId, slotId }) => fingerprint([sessionId, slotId]);
const face = value => ({ blocks: value.blocks.map(({ type, text, assetId, alt, transcript, posterAssetId }) =>
  ({ type, text, assetId, alt, transcript, posterAssetId })) });

// No conversion of self-ratings to grades. The Study service selects and
// schedules cards and owns every rating, including a repeated "again".
export function instructionCards(study) {
  const deckId = ref => ref.id.slice(6);
  const matches = (deck, ref) => deck.id === deckId(ref) && String(deck.revision ?? 1) === ref.revision;
  const pinned = (deck, source) => matches(deck, source.config.material) && fingerprint(deck) === source.nativeRevision;
  const read = (source, userId) => study.instructionSession(userId, scopeKey(source));
  const cardAt = (deck, session) => deck.cards.find(card => card.cardId === session.cardIds[session.reviews]);
  const reverse = card => card.directions && !card.directions.includes('front_to_back');
  return {
    async materials() {
      return (await study.listDecks()).map(({ id, title, revision }) =>
        ({ unitId: 'cards:' + id, title: 'Flashcards · ' + title, revision: String(revision ?? 1) }));
    },
    async available(ref) {
      const deck = await study.getDeck(deckId(ref));
      return matches(deck, ref) && { nativeRevision: fingerprint(deck) };
    },
    async dispatch(source, userId, { input, idempotencyKey, expectedRevision, current, leaving }) {
      const ref = source.config.material;
      if (leaving) return {};
      const instruction = { key: scopeKey(source), revision: expectedRevision, commandId: idempotencyKey };
      let session = read(source, userId);
      if (!session && !source.resumeRef) {
        const opened = await study.open({ userId, deckId: deckId(ref) },
          { ...instruction, authorized: deck => current() && pinned(deck, source) });
        session = opened.session;
      }
      if (!session || session.deckId !== deckId(ref)) return conflict;
      if (input) {
        const deck = await study.getDeck(session.deckId);
        const card = cardAt(deck, session);
        if (!current() || !pinned(deck, source) || input.type !== 'rate' || input.cardId !== card?.cardId) return conflict;
        session = study.review({ userId, sessionId: session.sessionId, cardId: card.cardId, rating: input.rating,
          direction: reverse(card) ? 'back_to_front' : 'front_to_back' }, instruction).session;
      }
      return receipt(session.sessionId, session.reviews);
    },
    async project(source, userId) {
      const session = read(source, userId);
      if (!session || session.sessionId !== source.resumeRef) return null;
      const deck = await study.getDeck(session.deckId);
      if (!pinned(deck, source)) return null;
      const card = cardAt(deck, session);
      const front = card && !reverse(card);
      return { kind: 'cards', index: session.reviews, total: session.cardIds.length,
        card: card && { id: card.cardId, front: face(front ? card.front : card.back), back: face(front ? card.back : card.front) } };
    },
    reconcile(key, source, userId) {
      const session = read(source, userId);
      return session?.lastCommand === key ? receipt(session.sessionId, session.reviews) : cancelled;
    },
  };
}

const guidedScope = (ref, learnerId) => ({ courseId: ref.id.slice(7), learnerId });
const guidedReceipt = view => receipt(view.sittingId, view.revision);
const permitted = type => !['ask', 'play', 'close'].includes(type);

export function instructionGuided(service) {
  const read = (source, learnerId, key) => service.instructionSitting(
    guidedScope(source.config.material, learnerId), source.config.material.revision, key);
  return {
    materials() {
      return service.listCourseIds().map(id => {
        const course = service.readCourse(id);
        return { unitId: 'guided:' + id, title: 'Guided lesson · ' + course.title, revision: course.revision };
      });
    },
    async available(ref, learnerId) {
      const scope = guidedScope(ref, learnerId);
      return Boolean(await service.assignment(scope)) && service.readCourse(scope.courseId).revision === ref.revision;
    },
    async project(source, learnerId) {
      const { view } = await read(source, learnerId) ?? {};
      if (!view || view.sittingId !== source.resumeRef) return null;
      // Native public view only. No audio capture, tutor calls or action tokens.
      const { target, sittingId, ...sitting } = view;
      return { kind: 'guided', sitting: { ...sitting, audio: [], allowed: sitting.allowed.filter(permitted) } };
    },
    async dispatch(source, learnerId, { input, idempotencyKey, expectedRevision, current, leaving, enteredBy, demonstrated }) {
      const ref = source.config.material;
      const scope = guidedScope(ref, learnerId);
      if (!source.resumeRef) return leaving ? {} : guidedReceipt(await service.open(scope, false,
        course => current() && course.revision === ref.revision));
      const { view } = await read(source, learnerId) ?? {};
      if (!view || view.sittingId !== source.resumeRef || !current()) return leaving ? {} : conflict;
      if (!leaving && !input) return guidedReceipt(view);
      if (view.revision !== expectedRevision || (input && (input.type !== 'guided' ||
          !permitted(input.operation) || !view.allowed.includes(input.operation)))) return conflict;
      if (view.stage === 'closed') return leaving ? {} : conflict;
      const { sittingId, revision, target } = view;
      return guidedReceipt(await service.action(scope, { sittingId, revision, target, key: idempotencyKey,
        type: leaving ? 'close' : input.operation, value: input?.value,
        ...(demonstrated && { demonstrated: true }), ...(enteredBy && { enteredBy }) }, current));
    },
    async reconcile(key, source, learnerId) {
      const prior = await read(source, learnerId, key);
      return prior?.applied ? guidedReceipt(prior.view) : cancelled;
    },
  };
}
