import { createParticipantContext } from '../../../household-identity/portable/participants.mjs';
import {
  createSessionRoster,
  applyRosterCommand,
} from '../../../household-identity/portable/sessionRoster.mjs';
import { RunRoom } from './RunRoom.mjs';
import { createRoom, project } from '../domain/Room.mjs';

const consumer = { id: 'lesson', version: 1 };
const fail = (code) => {
  throw Object.assign(Error('Lesson unavailable'), { code });
};
const requireAccess = (allowed) => {
  if (!allowed) fail('authorization_denied');
};
const resolve = (path) => {
  if (
    typeof path !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,128}(?:\.r[1-9]\d{0,14})?(\/[a-zA-Z0-9_.:-]{1,128})*$/.test(path)
  )
    fail('invalid_target');
  const [key, presenter, ...helpers] = path.split('/');
  const [lessonId, pin] = key.split('.r');
  return { lessonId, presenter, helpers, pin: pin ? Number(pin) : undefined };
};
function ready({ launch_id, snapshot_hash, participant_context }) {
  return {
    schema: 'participant-launch-result/v1',
    kind: 'ready',
    launch_id,
    snapshot_hash,
    participant_context,
    consumer,
    runtime_ref: { provider: 'learning', id: launch_id },
    output: { schema: 'lesson/v1', data: { roomId: launch_id } },
  };
}

function seed(snapshot, lesson, source, owner, inviteKey) {
  const { presenter, helpers } = resolve(snapshot.target.path);
  let roster = createSessionRoster(snapshot.participant_context.participants);
  for (const { participant_id: participantId } of roster.participants) {
    const role =
      presenter === participantId ? 'presenter' : helpers.includes(participantId) ? 'helper' : null;
    if (role) roster = applyRosterCommand(roster, { type: 'assign', role, participantId });
  }
  return {
    ...createRoom({ id: snapshot.launch_id, lesson, roster }),
    owner,
    source,
    pinned: !!resolve(snapshot.target.path).pin,
    inviteKey,
    helpers,
    phones: [],
    lastControl: 0,
    voters: [],
  };
}

export function createLessonLaunch({
  lessons,
  storage,
  householdId,
  directory,
  substitute,
  complete,
  log,
  digest,
  secret,
  now,
  outcome,
  evidence,
}) {
  function target({ path, viewer }) {
    requireAccess(viewer?.participant_id && viewer.householdId === householdId);
    resolve(path);
    return { kind: 'app', appId: 'lesson', path, participantConsumer: consumer };
  }
  const authorizeDirectAccess = async (input, { viewer }) => {
    target({ path: input.path, viewer });
    if (input.definitionId != null) fail('invalid_target');
    return { scope_key: JSON.stringify(['lesson', householdId, viewer.participant_id, input.path]) };
  };
  const registration = {
    authorizeDirectAccess,
    consumer: {
      ...consumer,
      targets: [{ kind: 'app', appId: 'lesson', action: 'open' }],
      describe: () => ({
        participantRequirement: 'optional',
        minParticipants: 0,
        maxParticipants: 256,
        selectorSupport: ['all', 'explicit'],
        editorKey: 'lesson',
        settingsSchema: 'lesson/v1',
        resumable: true,
      }),
      async resolveDefaultContext({ path }) {
        const people = await directory.list({ householdId, query: '', includeArchived: false });
        const participants = people
          .filter((p) => p.active)
          .map(({ person, display }) => {
            const kind = person.kind === 'guest' ? 'guest' : 'user';
            const key = kind + ':' + person.id;
            return {
              key,
              participant_id: kind === 'guest' ? key : person.id,
              identity: { kind, id: person.id },
              display: { name: display.name, avatar: display.avatar ?? null },
            };
          });
        return createParticipantContext({
          scope: { provider: 'learning', id: path.split('/')[0], revision: 0 },
          participants,
        });
      },
      async prepareSetup({ target, participantContext }) {
        const { lessonId, presenter, helpers, pin } = resolve(target.path);
        if (helpers.some((id) => !participantContext.participants.some((p) => p.participant_id === id)))
          fail('participant_context_required');
        if (presenter && !participantContext.participants.some((p) => p.participant_id === presenter))
          fail('participant_context_required');
        const { revision, certification } = await lessons.getPublished(lessonId, pin);
        if (pin && certification?.revision !== pin) fail('invalid_target');
        const setup = { schema: 'lesson/v1', data: { lessonId, revision } };
        return {
          schema: 'participant-prepared-setup/v1',
          consumer,
          setup,
          preview: setup,
          artifacts: [],
          confirmation: 'none',
        };
      },
      async begin({ snapshot, executionMetadata, viewer }) {
        const { lessonId, revision } = snapshot.prepared.setup.data;
        await storage.update(
          snapshot.launch_id,
          async (current) =>
            current ??
            seed(
              snapshot,
              await lessons.getPublished(lessonId, revision),
              executionMetadata?.source_ref ?? null,
              viewer.participant_id,
              secret(),
            ),
        );
        if (executionMetadata?.source_ref)
          log?.('learning.agenda.launch', { room: snapshot.launch_id, revision });
        return ready(snapshot);
      },
      async findResumable({ receipts, viewer }) {
        const choices = [];
        for (const { launch_id, runtime_ref } of receipts) {
          if (!runtime_ref) continue;
          const room = await storage.load(launch_id);
          if (room && !room.ended && room.owner === viewer.participant_id)
            choices.push({ launch_id, runtime_ref, label: room.lesson.id });
        }
        return choices;
      },
      async resume({ snapshot, viewer }) {
        const room = await storage.load(snapshot.launch_id);
        requireAccess(room && !room.ended && room.owner === viewer.participant_id);
        return ready(snapshot);
      },
    },
  };

  function access(room, actor) {
    if (!room) fail('not_found');
    const hash = actor.token && digest(actor.token);
    const phone = hash && room.phones.find((p) => p.hash === hash && p.approved);
    const tv = !actor.token && actor.id === room.owner;
    requireAccess(tv || phone || actor.host);
    return { tv, phone };
  }

  async function view(room, actor) {
    const { tv, phone } = access(room, actor);
    const state = project(room, 'presenter');
    const beat = room.lesson.beats[state.index];
    state.references = (beat.references ?? []).map(({ id, title, code, reason }) => ({
      id,
      title,
      code,
      reason,
    }));
    if (state.referenceId)
      state.reference = await lessons.openReference(
        room.lesson.id,
        room.lesson.revision,
        beat.id,
        state.referenceId,
      );
    state.roster = room.roster;
    state.agenda = !!room.source;
    state.canTakeOver = !!actor.host || (tv && !room.source);
    state.canHelp = !!actor.host || tv;
    if (phone) state.deviceId = 'phone:' + phone.id;
    if (tv && !room.ended) {
      state.invite = invitation(room, Math.floor(now() / 60000));
      state.requests = room.phones.filter((p) => !p.approved && p.expires > now()).map((p) => p.id);
    }
    return state;
  }

  // A QR is valid for this minute and the next. It only grants the
  // ability to request approval. The phone bearer is never sent to the TV.
  const invitation = (room, minute) => digest(JSON.stringify([room.inviteKey, minute]));
  async function pair(id, actor, { invite } = {}) {
    const token = secret();
    const pairId = secret().slice(0, 10);
    await storage.update(id, (room) => {
      requireAccess(room && !room.ended);
      const minute = Math.floor(now() / 60000);
      requireAccess([minute, minute - 1].some((n) => invitation(room, n) === invite));
      const phones = room.phones.filter((p) => p.approved || p.expires > now());
      if (phones.length >= 32) fail('invalid_pair');
      return { ...room, phones: [...phones, { id: pairId, hash: digest(token), expires: now() + 120000 }] };
    });
    return { token, pairId };
  }

  // Revocation is idempotent even after a lost response. It must also work
  // before approval, during a reference, and while Agenda is unavailable.
  async function disconnect(id, actor) {
    requireAccess(actor.token);
    const hash = digest(actor.token);
    await storage.update(id, (room) => {
      const phone = room?.phones.find((p) => p.hash === hash);
      if (!phone) return room;
      const phones = room.phones.filter((p) => p !== phone);
      const release = { type: 'release', deviceId: 'phone:' + phone.id };
      const roster = applyRosterCommand(room.roster, release);
      if (roster === room.roster) return { ...room, phones };
      const revision = room.revision + 1;
      const next = { ...room, phones, roster, revision, lastControl: revision, voters: [] };
      // Preserve poll slot ownership and any previous ballot. A pending
      // substitution changes only roles and must not restore a revoked binding.
      if (room.pendingSubstitution) {
        const { input } = room.pendingSubstitution;
        next.pendingSubstitution = {
          ...room.pendingSubstitution,
          input: { ...input, revision, roster: applyRosterCommand(input.roster, release) },
        };
      }
      return next;
    });
    return { disconnected: true };
  }

  // The intent and original authority are persisted before calling Agenda.
  // If the acknowledgement is lost, replay the same op before any following
  // control can change the room revision. Only a definitive refusal clears it.
  async function acknowledge(transaction, pending, next) {
    try {
      await substitute(pending.operation);
    } catch (error) {
      if (error.code === 'occurrence_closed' || error.name === 'ValidationError') {
        const { pendingSubstitution, ...original } = await transaction.load();
        await transaction.save(original, original.revision);
        fail('revision_conflict');
      }
      fail('service_unavailable');
    }
    delete next.pendingSubstitution;
    next.lastControl = next.revision;
    next.voters = [];
  }

  async function apply(transaction, actor, command) {
    let room = await transaction.load();
    const { tv, phone } = access(room, actor);
    if (!command || typeof command !== 'object') fail('invalid_request');
    const { type, participantId, commandId, revision, deviceId } = command;
    if (
      typeof commandId !== 'string' ||
      !/^[\w.:-]{1,128}$/.test(commandId) ||
      !Number.isSafeInteger(revision)
    )
      fail('invalid_request');
    const runner = new RunRoom({ clock: now, storage: transaction, outcome, evidence });
    const pending = room.pendingSubstitution;
    if (pending) {
      await runner.execute(room.id, pending.input, 'presenter', {
        beforeSave: (next) => acknowledge(transaction, pending, next),
      });
      room = await transaction.load();
      if (room.pendingSubstitution) fail('service_unavailable');
    }
    if (room.commandIds.includes(commandId)) return runner.deliver(room);
    if (room.ended) fail('revision_conflict');
    const controls = ['open', 'close', 'reveal', 'next', 'end', 'reference', 'return'];
    if (type === 'takeover') requireAccess(actor.host || (tv && !room.source));
    else if (type === 'help') requireAccess(actor.host || tv);
    else if (type === 'vote')
      requireAccess(
        tv || (phone && deviceId === 'phone:' + phone.id && Object.hasOwn(room.roster.bindings, deviceId)),
      );
    else if (controls.includes(type)) {
      requireAccess(tv || phone || actor.host);
      if (tv && deviceId && Object.values(room.roster.roles).some((roles) => roles.includes('presenter'))) {
        const roles = room.roster.roles[room.roster.bindings[deviceId]];
        requireAccess(roles?.includes('presenter') || roles?.includes('helper'));
      }
    } else
      requireAccess(
        tv && ['mode', 'approve', 'claim', 'guest', 'release', 'transfer', 'pair', 'handoff'].includes(type),
      );
    if (tv && typeof deviceId === 'string' && deviceId.startsWith('phone:')) fail('authorization_denied');
    const voter = Object.hasOwn(room.roster.bindings, deviceId) ? room.roster.bindings[deviceId] : null;
    // Only independent votes can cross revisions, never a control or a later
    // change by the same slot (including its companion).
    if (
      revision !== room.revision &&
      !(
        type === 'vote' &&
        revision >= room.lastControl &&
        revision < room.revision &&
        room.poll?.status === 'open' &&
        room.poll.id === command.pollId &&
        !room.voters.some(
          (v) => v.revision > revision && (v.deviceId === deviceId || (voter && v.voter === voter)),
        )
      )
    )
      fail('revision_conflict');
    if (type === 'reference' && room.references.length) fail('revision_conflict');
    if (
      type === 'reference' &&
      !room.lesson.beats[room.index].references?.some((r) => r.id === command.referenceId)
    )
      fail('invalid_reference');
    if (
      ['claim', 'transfer', 'pair', 'release', 'guest'].includes(type) &&
      (typeof deviceId !== 'string' || !deviceId.trim() || deviceId !== deviceId.trim())
    )
      fail('invalid_request');
    if (
      type === 'guest' &&
      (typeof command.nickname !== 'string' ||
        !command.nickname.trim() ||
        command.nickname.trim().length > 32)
    )
      fail('invalid_request');
    if (
      (['claim', 'transfer', 'pair', 'takeover', 'help'].includes(type) ||
        (type === 'approve' && participantId != null)) &&
      !room.roster.participants.some((p) => p.participant_id === participantId)
    )
      fail('invalid_request');
    let roster = room.roster;
    let phones = room.phones;
    if (type === 'approve') {
      const pending = phones.find((p) => p.id === command.pairId && !p.approved && p.expires > now());
      requireAccess(pending);
      phones = phones.map((p) => (p === pending ? { ...p, approved: true } : p));
      // An anonymous control-only companion gets no additional ballot.
      roster =
        participantId == null
          ? { ...roster }
          : applyRosterCommand(roster, { type: 'pair', deviceId: 'phone:' + pending.id, participantId });
    } else if (type === 'takeover' || type === 'help') {
      if (type === 'takeover') {
        for (const [id, roles] of Object.entries(roster.roles)) {
          if (roles.includes('presenter'))
            roster = applyRosterCommand(roster, { type: 'unassign', participantId: id, role: 'presenter' });
        }
      }
      roster = applyRosterCommand(roster, {
        type: 'assign',
        participantId,
        role: type === 'help' ? 'helper' : 'presenter',
      });
    } else if (['claim', 'guest', 'release', 'transfer', 'pair'].includes(type)) {
      requireAccess(type !== 'guest' || !room.source);
      roster = applyRosterCommand(roster, command);
      if (type === 'transfer')
        phones = phones.filter((p) => !p.approved || room.roster.bindings['phone:' + p.id] !== participantId);
    }
    const input =
      roster !== room.roster
        ? { type: 'roster', roster, commandId, revision }
        : { ...command, revision: room.revision };
    await runner.execute(room.id, input, 'presenter', {
      beforeSave: async (next) => {
        if (type === 'takeover' && room.source) {
          const opId = 'lesson-' + digest(JSON.stringify([room.id, commandId, participantId]));
          const helpers = room.helpers.filter((id) => id !== participantId);
          const value = [
            'app:lesson',
            room.lesson.id + (room.pinned ? '.r' + room.lesson.revision : ''),
            participantId,
            ...helpers,
          ].join('/');
          const pendingSubstitution = {
            input,
            operation: { source: room.source, opId, viewer: actor.viewer, value },
          };
          const original = await transaction.load();
          if (!(await transaction.save({ ...original, pendingSubstitution }, original.revision)))
            fail('revision_conflict');
          await acknowledge(transaction, pendingSubstitution, next);
        }
        if (
          type === 'end' &&
          room.source?.provider === 'agenda' &&
          room.index === room.lesson.beats.length - 1 &&
          !room.references.length &&
          room.poll?.status !== 'open'
        ) {
          const presenter = Object.entries(room.roster.roles).find(([, roles]) =>
            roles.includes('presenter'),
          )?.[0];
          if (presenter)
            next.completion = {
              source: room.source,
              session: room.id,
              lesson: room.lesson.id,
              revision: room.lesson.revision,
              presenter,
              at: next.updatedAt,
            };
        }
        next.phones = phones;
        next.lastControl = type === 'vote' ? room.lastControl : next.revision;
        next.voters = type === 'vote' ? [...room.voters, { voter, deviceId, revision: next.revision }] : [];
      },
    });
    const result = await transaction.load();
    if (result.revision === room.revision) fail('revision_conflict');
    return result;
  }
  async function deliverCompletion(room) {
    if (room?.completion && complete && !room.fulfilled) {
      await complete(room.completion);
      await storage.update(room.id, (current) => ({ ...current, fulfilled: true }));
      log?.('learning.room.completed', { room: room.id, revision: room.lesson.revision });
    }
    return room;
  }
  return {
    target,
    registration,
    pair,
    disconnect,
    read: async (id, actor) => {
      const room = await storage.load(id);
      access(room, actor);
      return view(await deliverCompletion(room), actor);
    },
    execute: async (id, actor, command) =>
      view(await deliverCompletion(await storage.serialized(id, (tx) => apply(tx, actor, command))), actor),
  };
}
