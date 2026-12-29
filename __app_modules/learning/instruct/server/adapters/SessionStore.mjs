import { dirname } from 'node:path';
import * as FileIO from '#system/utils/FileIO.mjs';
import { acquireExclusiveFileLock } from '#system/utils/exclusiveFileLock.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { canonical } from '#system/utils/canonicalJson.mjs';
import { ISessionStore } from '../application/ports/ISessionStore.mjs';
import { checkId, validateDefinition } from '../domain/Program.mjs';
import { transition } from '../domain/ControlLease.mjs';
import { invariant } from '../domain/Occurrence.mjs';
import { modes } from '../../portable/activity.mjs';

function validate(row) {
  checkId(row.sessionId);
  validateDefinition({ ...row.plan, prerequisites: [] }, row.plan.revision);
  let state = 'ready', cursor = { activity: 0, cue: 0 };
  const ids = new Set();
  for (const event of row.decisions) {
    checkId(event.id);
    if (ids.has(event.id) || event.revision !== ids.size + 2 || !event.actorId || !event.fingerprint) throw new Error('Invalid decision');
    ids.add(event.id);
    ({ state, cursor } = transition({ plan: row.plan, state, cursor }, event.action));
  }
  if (row.pending !== null) {
    checkId(row.pending?.id);
    if (row.pending.key !== row.sessionId + ':' + row.pending.id || ids.has(row.pending.id)
      || !row.pending.actorId || !row.pending.fingerprint || !transition(row, row.pending.action)) throw new Error('Invalid pending command');
  }
  if (!row.ownerId || !row.householdId || !row.participantId || !Object.hasOwn(modes, row.mode)
      || row.revision !== ids.size + 1 || row.state !== state || canonical(row.cursor) !== canonical(cursor)
      || !Array.isArray(row.attempts) || !Array.isArray(row.evidence) || !Array.isArray(row.runs)
      || row.runs.length !== row.plan.activities.length || row.runs.some((run, i) => run.slotId !== row.plan.activities[i].slotId)) {
    throw new Error('Invalid session');
  }
}

export class SessionStore extends ISessionStore {
  constructor({ path, io = FileIO, lock = acquireExclusiveFileLock }) {
    super();
    Object.assign(this, { path, io, lock });
  }

  async list() {
    if (!this.path) throw new InfrastructureError('Session storage unavailable');
    let raw;
    try {
      raw = this.io.readTextFromPath(this.path);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw new InfrastructureError('Session read failed', { cause: error });
    }
    try {
      const sessions = JSON.parse(raw);
      // Live reads this on every frame: the same bytes are checked once.
      if (raw !== this.checked) {
        sessions.forEach(validate);
        if (new Set(sessions.map(item => item.sessionId)).size !== sessions.length) throw new Error('Duplicate session');
        this.checked = raw;
      }
      return sessions;
    } catch (error) {
      throw new InfrastructureError('Session history corrupted', { cause: error });
    }
  }

  async read(id) {
    return (await this.list()).find(item => item.sessionId === id);
  }

  async save(next, previous = null, permitted) {
    let held;
    try {
      this.io.ensureDir(dirname(this.path));
      held = await this.lock(this.path + '.lock');
      const sessions = await this.list();
      const index = sessions.findIndex(item => item.sessionId === next.sessionId);
      invariant(canonical(sessions[index] ?? null) === canonical(previous), 'Lesson changed. Reconnect.');
      if (!previous && next.assignmentId) invariant(!sessions.some(item =>
        item.assignmentId === next.assignmentId && item.state !== 'completed'), 'Resume the existing lesson in Live.');
      validate(next);
      sessions[index < 0 ? sessions.length : index] = next;
      if (permitted && !await permitted()) return false;
      this.io.writeFileAtomic(this.path, JSON.stringify(sessions), { preserveMode: true });
    } catch (error) {
      if (error.code === 'enrollment_conflict' || error instanceof InfrastructureError) throw error;
      throw new InfrastructureError('Session write failed', { cause: error });
    } finally {
      await held?.release();
    }
  }
}
