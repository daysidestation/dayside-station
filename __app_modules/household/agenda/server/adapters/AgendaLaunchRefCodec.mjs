import { OccurrenceId } from "../domain/ids.mjs";
import { LAUNCH_ACTIONS } from "../../../../../__capabilities/content-catalog/portable/participant-launch.mjs";

/**
 * The agenda's launch reference: an opaque handle naming one item of one
 * occurrence and the action it launches, `(occurrence, item, action)` and
 * nothing else (F2). No file revision or target digest rides on it, so a menu
 * opened before a background write still launches; staleness is semantic, in
 * ResolveLaunchSource (the item must still be on the occurrence with the same action).
 *
 *   v2  ["agenda-launch-ref/v2", householdId, occurrenceId, itemId, action]
 *   v1  ["agenda-launch-ref/v1", householdId, planId, itemUid, revision, action, targetDigest]
 *
 * v1 is read only (menus open on screens at deploy time): its plan id (the
 * legacy launch scope id, `<series>.occ-<date>`) becomes the occurrence, and its
 * revision and digest are dropped.
 */
const V2 = "agenda-launch-ref/v2";
const V1 = "agenda-launch-ref/v1";
const PREFIX = "agl_";
const MAX_LENGTH = 2048;

const invalid = () => {
  throw Object.assign(new Error("Invalid Agenda launch reference"), { code: "invalid_participant_launch_ref" });
};
const safe = (value) => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value);
const pack = (values) => `${PREFIX}${Buffer.from(JSON.stringify(values)).toString("base64url")}`;

/** The canonical occurrence id of any series-qualified spelling, or a refusal. */
function occurrenceOf(value) {
  const occurrence = value instanceof OccurrenceId ? value : (typeof value === "string" ? OccurrenceId.tryParse(value) : null);
  return occurrence ? occurrence.toString() : invalid();
}

function unpack(ref) {
  if (typeof ref !== "string" || !/^agl_[A-Za-z0-9_-]+$/.test(ref) || ref.length > MAX_LENGTH) return invalid();
  try {
    const values = JSON.parse(Buffer.from(ref.slice(PREFIX.length), "base64url").toString("utf8"));
    return Array.isArray(values) ? values : invalid();
  } catch {
    return invalid();
  }
}

class AgendaLaunchRefCodec {
  /** `actions`: the actions the registered item types launch (the consumer registry's); by default every launch action (content-catalog's LAUNCH_ACTIONS). */
  constructor({ actions = () => LAUNCH_ACTIONS } = {}) {
    this.actions = actions;
  }

  encode(tuple) {
    const { householdId, occurrenceId, itemId, action, ...rest } = tuple ?? {};
    if (Object.keys(rest).length || ![householdId, itemId].every(safe) || !this.actions().includes(action)) return invalid();
    return pack([V2, householdId, occurrenceOf(occurrenceId), itemId, action]);
  }

  /** `{householdId, occurrenceId, itemId, action}`; `occurrenceId` in its canonical spelling. */
  decode(ref) {
    const values = unpack(ref);
    if (values[0] === V2 && values.length === 5) {
      const [, householdId, occurrenceId, itemId, action] = values;
      const tuple = { householdId, occurrenceId, itemId, action };
      // Canonical only: one tuple, one ref.
      if (this.encode(tuple) !== ref) return invalid();
      return tuple;
    }
    if (values[0] === V1 && values.length === 7) return this.#decodeV1(ref, values);
    return invalid();
  }

  #decodeV1(ref, values) {
    const [, householdId, planId, itemUid, revision, action, targetDigest] = values;
    const wellFormed = [householdId, planId, itemUid].every(safe) && Number.isSafeInteger(revision) && revision >= 0
      && this.actions().includes(action) && typeof targetDigest === "string" && /^[a-f0-9]{64}$/.test(targetDigest);
    if (!wellFormed || pack(values) !== ref) return invalid();
    return { householdId, occurrenceId: occurrenceOf(planId), itemId: itemUid, action };
  }
}
export {
  AgendaLaunchRefCodec
};
