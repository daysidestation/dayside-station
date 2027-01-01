/**
 * YAML persistence for play sessions.
 *
 * Layout under the household `gaming/arcade-game-sessions/` tree:
 *   current/{deviceId}.yml     — the latest session for a device (open or ended)
 *   history/{YYYY-MM-DD}.yml   — append-only list of ended sessions
 *   history/{YYYY-MM-DD}.recovery.yml — closes recorded while a day file is damaged
 *
 * `current/` holds one file per device so "what is this device playing?" is a
 * single read. Nothing is ever deleted: an ended session stays in `current/` as
 * the device's last-known state, which is what startup reconciliation reads to
 * decide whether an overlay was left armed. `findOpenForDevice` simply declines
 * to return a session that has ended.
 *
 * History is append-only because played time is money and an overwritten record
 * is an unauditable one. Re-saving the same session replaces its own row rather
 * than appending a second, so a retried write cannot double-bill.
 *
 * Dumb storage: no time arithmetic, no policy. The domain owns both.
 */
import path from 'path';
import { isDeepStrictEqual } from 'node:util';
import { loadYamlForUpdate, saveYaml, ensureDir, listEntries } from '#system/utils/FileIO.mjs';
import { preserveArcadeOriginal, readArcadeYaml } from './readArcadeYaml.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { IArcadeGameSessionRepository } from "../../application/ports/IArcadeGameSessionRepository.mjs";
import { ArcadeGameSession } from "../../domain/entities/ArcadeGameSession.mjs";

function restore(row) {
  if (!row) return null;
  try {
    const session = ArcadeGameSession.fromSnapshot(row);
    if (!Number.isFinite(session.playedMs) || session.playedMs < 0) return null;
    if (session.lastObservedAt != null && !Number.isFinite(Date.parse(session.lastObservedAt))) return null;
    return session;
  } catch { return null; }
}

function conflict() {
  return new InfrastructureError('Reconcile conflicting Arcade session records before retrying', { code: 'ARCADE_SESSION_CONFLICT' });
}

function assertSameSession(previous, snapshot) {
  if (!previous || previous.deviceId !== snapshot.deviceId || previous.surface !== snapshot.surface
      || previous.playedMs > snapshot.playedMs || (previous.userId && previous.userId !== snapshot.userId)
      || (previous.loadId && previous.loadId !== snapshot.loadId)
      || !isDeepStrictEqual(previous.grantRef, snapshot.grantRef)
      || (previous.content?.contentId && previous.content.contentId !== snapshot.content?.contentId)
      || (previous.startedAt && Date.parse(previous.startedAt) !== Date.parse(snapshot.startedAt))
      || (previous.endedAt && Date.parse(previous.endedAt) !== Date.parse(snapshot.endedAt))) throw conflict();
}

export class YamlArcadeGameSessionDatastore extends IArcadeGameSessionRepository {
  #configService; #logger;

  constructor({ configService, logger = console } = {}) {
    super();
    if (!configService) {
      throw new InfrastructureError('YamlArcadeGameSessionDatastore requires configService', {
        code: 'MISSING_DEPENDENCY', dependency: 'configService',
      });
    }
    this.#configService = configService;
    this.#logger = logger;
  }

  #root(householdId) { return this.#configService.getHouseholdPath('gaming/arcade-game-sessions', householdId); }
  #currentPath(deviceId, householdId) { return path.join(this.#root(householdId), 'current', String(deviceId)); }
  #historyPath(isoDate, householdId) { return path.join(this.#root(householdId), 'history', String(isoDate).slice(0, 10)); }
  #evidencePath(deviceId, householdId) { return path.join(this.#root(householdId), 'reconciliation', String(deviceId)); }

  #current(deviceId, householdId) {
    const entry = readArcadeYaml(this.#currentPath(deviceId, householdId),
      file => loadYamlForUpdate(file, row => row?.deviceId === deviceId));
    const session = restore(entry.value);
    if (session?.deviceId === deviceId) return { ...entry, session };
    if (entry.found) this.#logger.warn?.('arcade.session.current_unreadable', { deviceId });
    return { ...entry, session: null };
  }

  // Never restart a damaged daily ledger at zero. Keep the original intact,
  // including any valid rows, and put new closes in a separate daily list.
  #history(day, householdId) {
    const base = this.#historyPath(day, householdId);
    return [base, base + '.recovery'].map(file => {
      const entry = readArcadeYaml(file, path => loadYamlForUpdate(path, Array.isArray));
      const rows = Array.isArray(entry.value) ? entry.value : [];
      const sessions = rows.map(restore);
      const damaged = entry.found && (!Array.isArray(entry.value) || sessions.some(session => !session?.isEnded()));
      if (damaged) this.#logger.warn?.('arcade.session.history_unreadable', { day });
      return { file: entry.file, rows, sessions, damaged };
    });
  }

  #endedSessions(day, householdId) {
    const sessions = new Map();
    for (const document of this.#history(day, householdId)) {
      for (const session of document.sessions) {
        if (!session?.isEnded()) continue;
        const earlier = sessions.get(session.id);
        if (earlier && !isDeepStrictEqual(earlier.toSnapshot(), session.toSnapshot())) throw conflict();
        sessions.set(session.id, session);
      }
    }
    return sessions;
  }

  #saveEnded(snapshot, householdId) {
    const day = new Date(snapshot.endedAt).toISOString().slice(0, 10);
    const [primary, recovery] = this.#history(day, householdId);
    const matches = [primary, recovery].flatMap(document =>
      document.rows.filter(row => row?.id === snapshot.id).map(row => ({ document, row })));
    if (matches.length > 1) throw conflict();
    const target = matches[0]?.document ?? (primary.damaged ? recovery : primary);
    const previous = matches[0]?.row;
    if (previous) {
      const restored = restore(previous);
      if (!restored?.isEnded()) throw conflict();
      assertSameSession(restored, snapshot);
      if (isDeepStrictEqual(restored.toSnapshot(), snapshot)) return;
    }
    if (target.damaged) throw conflict();
    if (previous) target.rows[target.rows.indexOf(previous)] = { ...previous, ...snapshot };
    else target.rows.push(snapshot);
    saveYaml(target.file, target.rows, { noRefs: true, durable: true, newFileMode: target === recovery ? 0o600 : undefined });
  }

  async save(session, { householdId = null } = {}) {
    const snapshot = session.toSnapshot();
    const current = this.#current(snapshot.deviceId, householdId);
    const sameId = current.value?.id === snapshot.id;
    if (sameId) assertSameSession(current.session, snapshot);
    if (current.found && !current.session) preserveArcadeOriginal(current.file);
    if (session.isEnded()) {
      // Durably publish the end first. A retry reuses the same row even
      // after the primary history has been repaired.
      this.#saveEnded(snapshot, householdId);
      if (current.session && !sameId) return session;
    }
    const next = sameId ? { ...current.value, ...snapshot } : snapshot;
    if (!isDeepStrictEqual(current.value, next)) {
      saveYaml(current.file, next, { noRefs: true });
    }
    return session;
  }

  async findOpenForDevice(deviceId, { householdId = null } = {}) {
    const session = await this.findCurrentForDevice(deviceId, { householdId });
    return session && !session.isEnded() ? session : null;
  }

  async listOpen({ householdId = null } = {}) {
    const open = [];
    for (const deviceId of await this.listTrackedDeviceIds({ householdId })) {
      const session = await this.findOpenForDevice(deviceId, { householdId });
      if (session) open.push(session);
    }
    return open.sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
  }

  /** Latest session for a device, open or ended. Input to reconciliation. */
  async findCurrentForDevice(deviceId, { householdId = null } = {}) {
    return this.#current(deviceId, householdId).session;
  }

  async findById(sessionId, { householdId = null, on = null } = {}) {
    const day = (on || new Date().toISOString()).slice(0, 10);
    return this.#endedSessions(day, householdId).get(sessionId) ?? null;
  }

  /**
   * Sessions on a device that started at or after `sinceIso`, ended ones from
   * the dated history plus the current one if it qualifies. Walks only the day
   * files the window actually spans.
   */
  async listForDeviceSince(deviceId, sinceIso, { householdId = null } = {}) {
    const since = Date.parse(sinceIso);
    if (!Number.isFinite(since)) return [];
    const out = [];
    const seen = new Set();

    const day = 24 * 60 * 60 * 1000;
    for (let t = since; t <= Date.now() + day; t += day) {
      const iso = new Date(t).toISOString().slice(0, 10);
      for (const session of this.#endedSessions(iso, householdId).values()) {
        if (session.deviceId !== deviceId || seen.has(session.id)) continue;
        if (Date.parse(session.startedAt || session.endedAt || 0) < since) continue;
        seen.add(session.id);
        out.push(session);
      }
    }

    const current = await this.findCurrentForDevice(deviceId, { householdId });
    if (current && !seen.has(current.id) && Date.parse(current.startedAt || 0) >= since) out.push(current);

    return out.sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
  }

  /**
   * Every recorded session in a window, across all devices — the usage ledger.
   *
   * Reads only the day files the window spans, so a month-wide question costs
   * thirty small reads rather than a scan. Sessions still open are included:
   * "what happened today" that silently omits the game running right now would
   * be a strange kind of record.
   */
  async listSince(sinceIso, untilIso = null, { householdId = null } = {}) {
    const since = Date.parse(sinceIso);
    if (!Number.isFinite(since)) return [];
    const until = Number.isFinite(Date.parse(untilIso)) ? Date.parse(untilIso) : Date.now();

    const out = [];
    const seen = new Set();
    const day = 24 * 60 * 60 * 1000;
    for (let t = since; t <= until + day; t += day) {
      const iso = new Date(t).toISOString().slice(0, 10);
      for (const session of this.#endedSessions(iso, householdId).values()) {
        if (seen.has(session.id)) continue;
        const at = Date.parse(session.startedAt || session.endedAt || 0);
        if (!Number.isFinite(at) || at < since || at > until) continue;
        seen.add(session.id);
        out.push(session);
      }
    }

    // Include anything still open, so today's record is not missing the game
    // currently on screen.
    for (const deviceId of await this.listTrackedDeviceIds({ householdId })) {
      const current = await this.findCurrentForDevice(deviceId, { householdId });
      if (!current || seen.has(current.id)) continue;
      const at = Date.parse(current.startedAt || 0);
      if (Number.isFinite(at) && at >= since && at <= until) out.push(current);
    }

    return out.sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
  }

  /** Every device we have ever tracked — the input to startup reconciliation. */
  async listTrackedDeviceIds({ householdId = null } = {}) {
    const entries = listEntries(path.join(this.#root(householdId), 'current')) || [];
    return [...new Set(entries
      .map((entry) => (typeof entry === 'string' ? entry : entry?.name))
      .filter((name) => typeof name === 'string' && /\.ya?ml$/.test(name))
      .map((name) => name.replace(/\.ya?ml$/, '')))];
  }

  #evidence(file) {
    return loadYamlForUpdate(file, list => Array.isArray(list)
      && list.every(row => typeof row?.evidenceId === 'string' && row.evidenceId));
  }

  async hasReconciliationEvidence(deviceId, evidenceId, { householdId = null } = {}) {
    if (!evidenceId) return false;
    const rows = this.#evidence(this.#evidencePath(deviceId, householdId)).value ?? [];
    return Array.isArray(rows) && rows.some((row) => row?.evidenceId === evidenceId);
  }

  async markReconciliationEvidence(deviceId, evidence, { householdId = null } = {}) {
    if (!evidence?.evidenceId) return false;
    const file = this.#evidencePath(deviceId, householdId);
    ensureDir(path.dirname(file));
    const { file: resolved, value: rows = [] } = this.#evidence(file);
    if (rows.some((row) => row?.evidenceId === evidence.evidenceId)) return false;
    rows.push({
      evidenceId: evidence.evidenceId,
      startedAt: evidence.startedAt ?? null,
      contentPath: evidence.contentPath ?? null,
      firstReportedAt: evidence.firstReportedAt ?? new Date().toISOString(),
    });
    saveYaml(resolved ?? file, rows, { noRefs: true });
    return true;
  }
}

export default YamlArcadeGameSessionDatastore;
