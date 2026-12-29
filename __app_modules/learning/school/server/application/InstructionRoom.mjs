import { fingerprint } from '#system/utils/canonicalJson.mjs';

const unavailable = () => { throw Object.assign(Error('Lesson unavailable'), { status: 409 }); };
const roomId = (household, snapshot) => 'la_' + fingerprint([household, snapshot.sessionId, snapshot.slotId]).slice(0, 40);
const accepted = (id, revision) => ({ status: 'accepted', attemptId: id, resumeRef: id, revision });
const conflict = { status: 'conflict' };

export function instructionRoom({ householdId, rooms, evidence, load, exchange }) {
  function scope(snapshot, participantId, current = () => true) {
    const id = roomId(householdId, snapshot);
    const verify = async policy => {
      if (!current() || policy?.householdId !== householdId || policy.learnerId !== participantId ||
          policy.key !== snapshot.assignmentId || policy.slotId !== snapshot.slotId ||
          policy.stepKey !== snapshot.stepKey || policy.activityRevision !== snapshot.activityRevision ||
          policy.materialId !== snapshot.config.material.id || policy.materialRevision !== snapshot.config.material.revision) unavailable();
      if (policy.mappingVersion) await exchange.verify({ learnerId: participantId, courseId: policy.courseId });
      if (!current()) unavailable();
    };
    return { id, verify };
  }

  async function start(snapshot, participantId, current) {
    const material = snapshot.config.material;
    const resolved = await load(material, participantId);
    if (!resolved || fingerprint(resolved) !== snapshot.nativeRevision || !current()) return conflict;
    const { lesson, rules, mappingVersion } = resolved;
    const { id } = scope(snapshot, participantId);
    const policy = {
      householdId, key: snapshot.assignmentId, slotId: snapshot.slotId, stepKey: snapshot.stepKey,
      activityRevision: snapshot.activityRevision, materialId: material.id, materialRevision: material.revision,
      learnerId: participantId, learners: [participantId], lessonId: lesson.id, revision: lesson.revision,
      courseId: lesson.source?.courseId ?? lesson.id,
      instruction: true, rules, mappingVersion,
    };
    // Same fixed teacher input and named respondent as LessonAssignment.
    const roster = { bindings: { teacher: participantId },
      participants: [{ participant_id: participantId, identity: { kind: 'user', id: participantId }, display: { name: participantId } }] };
    const view = await rooms.start({ lesson, policy, roster, mode: 'named' }, id);
    return accepted(id, view.revision);
  }

  async function project(snapshot, participantId) {
    const { id, verify } = scope(snapshot, participantId);
    let rules;
    const { beat, poll, revision, canReveal, index, total } = await rooms.access(id, async policy => {
      await verify(policy);
      rules = policy.rules;
    });
    return { kind: 'room', beat, poll, revision, canReveal, index, total,
      graded: rules.some(rule => rule.beatId === beat.id), blocksNavigation: poll?.status === 'open' };
  }

  async function lookupOutcome({ receiptId: id }) {
    let policy;
    const found = await rooms.receipt(id, value => { policy = value; });
    if (!found?.ended || policy?.householdId !== householdId || !policy.rules.length) return null;
    const { key, slotId, stepKey, activityRevision, learnerId: participantId } = policy;
    const rows = await evidence.listEvidence({ learnerIds: [participantId] });
    // A slide change, an anonymous poll or an early finish is never evidence.
    const complete = policy.rules.every(({ beatId }) => rows.some(row =>
      row.learnerId === participantId && row.activity?.sessionId === id && row.activity.itemId === beatId &&
      row.activity.assessmentId === policy.lessonId + '@' + policy.revision && row.activity.graded &&
      row.verification === 'verified' && row.measures.responses === 1));
    return complete ? {
      provider: 'school.lesson', receiptId: id, attemptId: id, participantId, runId: key.split(':')[0],
      key, slotId, stepKey, activityRevision, eligible: true, source: 'participant', status: 'completed',
    } : null;
  }

  async function receipt(id, revision, ended) {
    const result = accepted(id, revision);
    if (ended && await lookupOutcome({ receiptId: id })) result.receiptId = id;
    return result;
  }

  async function dispatch(snapshot, participantId, command) {
    const { input, idempotencyKey: commandId, expectedRevision, current, leaving } = command;
    if (!snapshot.resumeRef) return leaving ? {} : start(snapshot, participantId, current);
    const { id, verify } = scope(snapshot, participantId, current);
    const view = await rooms.access(id, verify);
    if (view.revision !== expectedRevision) return conflict;
    if (!input && !leaving) return accepted(id, view.revision);
    if (leaving && view.poll?.status === 'open') return conflict;
    const type = leaving ? 'end' : input.type;
    if (!['open', 'close', 'vote', 'reveal', 'next', 'end'].includes(type)) return conflict;
    const after = await rooms.access(id, verify, {
      type, commandId, revision: expectedRevision, deviceId: 'teacher', pollId: view.poll?.id, choice: input?.choice,
    }, { beforeSave: () => { if (!current()) unavailable(); } });
    if (after.revision !== expectedRevision + 1) return conflict;
    return receipt(id, after.revision, after.ended);
  }

  async function reconcile(commandId, snapshot, participantId, current) {
    const { id, verify } = scope(snapshot, participantId, current);
    const prior = await rooms.receipt(id, verify, commandId);
    if (!prior || (snapshot.resumeRef && !prior.applied)) return { cancelled: true };
    return receipt(id, prior.revision, prior.ended);
  }
  return { dispatch, project, lookupOutcome, reconcile };
}
