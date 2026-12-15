import path from "node:path";
import { randomBytes, createHash } from "node:crypto";
import yaml from "js-yaml";
import { readDirectory, readTextFromPath, saveYamlToPathAtomic } from "#system/utils/FileIO.mjs";
import { canonicalJson } from "../../../../../__capabilities/content-catalog/portable/participant-launch.mjs";
import { sha256Text } from "#system/utils/sha256.mjs";
const hashValue = (value) => sha256Text(canonicalJson(value));
import { AgendaWriteLanes } from "./AgendaWriteLanes.mjs";
import { AgendaContentId, OccurrenceId } from "../domain/ids.mjs";
const activityLanes = new AgendaWriteLanes();
const fail = (code, message) => {
  throw Object.assign(new Error(message), { code });
};
const clone = (value) => structuredClone(value);
const token = (value) => createHash("sha256").update(value).digest("hex");
function scope(value) {
  let v;
  try {
    v = JSON.parse(value);
  } catch {
    fail("invalid_scope", "Invalid scope");
  }
  if (!Array.isArray(v) || v.length !== 5 || v.some((x) => typeof x !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(x)) || !["open", "play", "queue", "display"].includes(v[4]) || JSON.stringify(v) !== value) fail("invalid_scope", "Invalid scope");
  return v;
}
const RETURN_TARGET_KEYS = ["kind", "content_id", "item_uid"];
/** The list a scope launches from: a written list's occurrence, or a weekly plan's own id. */
function scopeList(seriesId, scopedPlanId) {
  const occurrence = OccurrenceId.tryParse(scopedPlanId, { seriesId });
  return occurrence ? AgendaContentId.forOccurrence(occurrence) : AgendaContentId.forPlan(seriesId, scopedPlanId);
}
/**
 * A launch's return target must name the scope's own list and item. Throws
 * `invalid_document` (field `return_to`, with the scope id) otherwise.
 */
function assertReturnTarget(scopeKey, target) {
  if (target === undefined || target === null) return;
  const [, seriesId, scopedPlanId, itemUid] = scope(scopeKey);
  const refuse = () => {
    throw Object.assign(new Error("Invalid return target"), { code: "invalid_document", field: "return_to", provider: "agenda", scopeId: scopedPlanId });
  };
  if (typeof target !== "object" || target.kind !== "content" || target.item_uid !== itemUid || Object.keys(target).some((k) => !RETURN_TARGET_KEYS.includes(k))) refuse();
  const named = AgendaContentId.tryParse(target.content_id);
  let expected;
  try {
    expected = scopeList(seriesId, scopedPlanId);
  } catch {
    refuse();
  }
  if (!named || !named.equals(expected)) refuse();
}
function receipt(record) {
  const { snapshot, result } = record;
  return { launch_id: snapshot.launch_id, consumer: clone(snapshot.consumer), setup_hash: snapshot.setup_hash, snapshot_hash: snapshot.snapshot_hash, ...result ? { result: clone(result), ...result.runtime_ref ? { runtime_ref: clone(result.runtime_ref) } : {} } : {} };
}
function orderedReceipts(document) {
  const records = Object.values(document.launches);
  const preferred = document.preferred_launch_id;
  if (preferred && !Object.hasOwn(document.launches, preferred)) fail("invalid_document", "Preferred launch is missing");
  records.sort((a, b) => Number(b.snapshot.launch_id === preferred) - Number(a.snapshot.launch_id === preferred));
  return records.map(receipt);
}
function verify(record, action) {
  const { snapshot, executionKey } = record ?? {};
  if (!snapshot || typeof executionKey !== "string" || snapshot.action !== action) fail("invalid_document", "Invalid launch record");
  const { snapshot_hash, ...value } = snapshot;
  if (hashValue(value) !== snapshot_hash) fail("invalid_document", "Launch snapshot corrupted");
  if (record.result && (record.result.launch_id !== snapshot.launch_id || record.result.snapshot_hash !== snapshot_hash || record.result.kind !== "ready" || hashValue(record.result.consumer) !== hashValue(snapshot.consumer) || hashValue(record.result.participant_context) !== hashValue(snapshot.participant_context))) fail("invalid_document", "Invalid launch result");
}
/** Atomic activity ledger for the single installed server authority. */
class YamlAgendaLaunchLedger {
  /**
   * A `repository` argument is still accepted from older callers and ignored:
   * the ledger no longer shares the series lane (Phase 9 drops the argument).
   */
  /**
   * `onReady({householdId, occurrenceId})` is told, once per launch, when a
   * launch of an occurrence's item comes back ready (until Phase 9 publishes
   * `ItemLaunched`). It is not awaited: a launch never waits on the agenda.
   */
  constructor({ pathForHousehold, save = saveYamlToPathAtomic, onReady = null, logger = console }) {
    if (typeof pathForHousehold !== "function") throw Error("Household path required");
    Object.assign(this, { pathForHousehold, save, onReady, logger });
  }
  /** Whether a launch admitted under a scope id (a list's ledger folder) has no result yet. */
  startedIn({ householdId, scopeId }) {
    const folder = path.join(this.pathForHousehold(householdId), "agendas", "runtime", scopeId);
    let names;
    try {
      names = readDirectory(folder).filter((name) => name.endsWith(".yml"));
    } catch (error) {
      if (error.code === "ENOENT") return false;
      throw error;
    }
    for (const name of names) {
      let doc;
      try {
        doc = yaml.load(readTextFromPath(path.join(folder, name)));
      } catch {
        continue;
      }
      if (doc?.launches && typeof doc.launches === "object" && Object.values(doc.launches).some((record) => record && !record.result)) return true;
    }
    return false;
  }
  /** Tell `onReady` about a launch that has just come back ready. */
  reportReady(scopeKey) {
    if (typeof this.onReady !== "function") return;
    const [householdId, seriesId, scopedPlanId] = scope(scopeKey);
    const occurrenceId = OccurrenceId.tryParse(scopedPlanId, { seriesId });
    if (!occurrenceId) return;
    Promise.resolve()
      .then(() => this.onReady({ householdId, occurrenceId }))
      .catch((error) => this.logger.warn?.("agenda.occurrence.mark_launched_failed", { occurrenceId: occurrenceId.toString(), code: error.code ?? null, message: error.message }));
  }
  file(key) {
    const [householdId, , planId, itemUid, action] = scope(key);
    return path.join(this.pathForHousehold(householdId), "agendas", "runtime", planId, `${token(JSON.stringify([itemUid, action]))}.yml`);
  }
  read(key) {
    const [, , , , action] = scope(key);
    let doc;
    try {
      doc = yaml.load(readTextFromPath(this.file(key)));
    } catch (e) {
      if (e.code === "ENOENT") return { schema: "agenda-launch-ledger/v1", scope_key: key, requests: {}, launches: {} };
      throw e;
    }
    if (!doc || doc.schema !== "agenda-launch-ledger/v1" || doc.scope_key !== key || !doc.requests || !doc.launches) fail("invalid_document", "Invalid launch ledger");
    for (const [id, record] of Object.entries(doc.launches)) {
      verify(record, action);
      if (record.snapshot.launch_id !== id) fail("invalid_document", "Invalid launch identity");
    }
    return doc;
  }
  write(key, doc) {
    this.save(this.file(key), doc, { durable: true });
  }
  /**
   * Launches take only the activity lane of their own scope (one item and
   * action of one list), so a launch never queues behind a planner edit, and
   * two devices opening the same item at once are still admitted one at a time.
   */
  async locked(key, fn) {
    scope(key);
    return activityLanes.withSeriesLane(key, fn);
  }
  async inspect(key, build) {
    return this.locked(key, async () => {
      const d = this.read(key);
      return build(orderedReceipts(d));
    });
  }
  async reserve({ scopeKey, requestId, requestDigest }, build) {
    if (typeof requestId !== "string" || !requestId.trim() || typeof requestDigest !== "string" || !requestDigest) fail("invalid_request", "Request identity required");
    return this.locked(scopeKey, async () => {
      const d = this.read(scopeKey);
      const k = token(requestId);
      // Admitted requests are checked before any live policy or preparation callback.
      const existing = d.requests[k];
      if (existing) {
        if (existing.digest !== requestDigest) fail("idempotency_conflict", "Request reused");
        const record2 = d.launches[existing.launch_id];
        if (!record2) fail("invalid_document", "Missing admitted launch");
        return { kind: "reserved", reused: true, snapshot: clone(record2.snapshot), executionKey: record2.executionKey, ...record2.result ? { result: clone(record2.result) } : {} };
      }
      const built = await build(orderedReceipts(d));
      if (built?.kind === "resume_available" || built?.kind === "passthrough") return built;
      let record;
      if (built?.reuse_launch_id) {
        record = Object.hasOwn(d.launches, built.reuse_launch_id) ? d.launches[built.reuse_launch_id] : null;
        if (!record || record.result || record.snapshot.setup_hash !== built.setup_hash) fail("invalid_reservation", "Pending launch unavailable");
      } else {
        const launchId = `al_${randomBytes(20).toString("hex")}`;
        const value = { ...clone(built.snapshot), launch_id: launchId };
        if (value.action !== scope(scopeKey)[4]) fail("invalid_reservation", "Wrong action");
        const snapshot = { ...value, snapshot_hash: hashValue(value) };
        record = { snapshot, executionKey: randomBytes(32).toString("hex"), provenance: clone(built.provenance) };
        d.launches[launchId] = record;
        d.preferred_launch_id = launchId;
      }
      // A launch that could never be read back is refused before anything is written (F1b).
      assertReturnTarget(scopeKey, record.provenance?.return_to);
      // One durable replacement admits the snapshot, key, and request mapping together.
      d.requests[k] = { digest: requestDigest, launch_id: record.snapshot.launch_id };
      this.write(scopeKey, d);
      return { kind: "reserved", reused: !!built.reuse_launch_id, snapshot: clone(record.snapshot), executionKey: record.executionKey };
    });
  }
  async complete({ scopeKey, launchId, executionKey, snapshotHash, result }) {
    let first = false;
    const completed = await this.locked(scopeKey, async () => {
      const d = this.read(scopeKey), record = Object.hasOwn(d.launches, launchId) ? d.launches[launchId] : null;
      if (!record || record.executionKey !== executionKey || record.snapshot.snapshot_hash !== snapshotHash) fail("invalid_reservation", "Reservation mismatch");
      const proposed = { ...record, result: clone(result) };
      verify(proposed, scope(scopeKey)[4]);
      if (record.result && hashValue(record.result) !== hashValue(result)) fail("idempotency_conflict", "Result changed");
      if (!record.result) {
        record.result = clone(result);
        this.write(scopeKey, d);
        first = true;
      }
      return clone(record.result);
    });
    if (first && completed.kind === "ready") this.reportReady(scopeKey);
    return completed;
  }
  async readRetained({ scopeKey, launchId }) {
    try {
      return await this.readRetainedLocked({ scopeKey, launchId });
    } catch (error) {
      // The scope names which list a failure is about in the HTTP error log.
      if (error && typeof error === "object" && error.code && error.scopeId === void 0) {
        let scopeId;
        try {
          scopeId = scope(scopeKey)[2];
        } catch {
          scopeId = void 0;
        }
        if (scopeId) Object.assign(error, { provider: error.provider ?? "agenda", scopeId });
      }
      throw error;
    }
  }
  async readRetainedLocked({ scopeKey, launchId }) {
    return this.locked(scopeKey, async () => {
      const d = this.read(scopeKey), record = Object.hasOwn(d.launches, launchId) ? d.launches[launchId] : null;
      if (!record) return null;
      const target = record.provenance?.return_to;
      assertReturnTarget(scopeKey, target);
      return { snapshot: clone(record.snapshot), receipt: receipt(record), ...target ? { return_to: clone(target) } : {}, ...record.provenance?.execution_metadata ? {execution_metadata: clone(record.provenance.execution_metadata)} : {} };
    });
  }
}
export {
  YamlAgendaLaunchLedger,
  assertReturnTarget
};
