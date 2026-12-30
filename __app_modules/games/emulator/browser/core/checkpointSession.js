import { faultOf as failure, ownCheckpointBytes, sameProvenance } from './checkpointClient.js';
import { checkpointGameKey } from './checkpointJournal.js';
import { isOneCapture, resumeChoices, resumeSource, saveFirstChoices } from './resumeSource.js';

// Reopening in the same page must wait for an old console's asynchronous exit.
const inPageWrites = new Map();
// If IndexedDB fails before teardown, retain the owned bytes in-page for retry.
const volatileCopies = new Map();
// The games open in this page: each sends its own captures.
const open = new Map();
// The last capture the server took from this page for each game, and the revision it became.
const taken = new Map();
export const isOpenHere = key => open.has(checkpointGameKey(key));
export const revisionAfter = (key, captureId) => {
  const last = taken.get(checkpointGameKey(key));
  return last && last.captureId === captureId ? last.revision : null;
};
const issue = (message, code) => Object.assign(new Error(message), { code });
/** What the emulator loads. A moment brings the in-game save of its capture along: the state of some cores leaves it out. */
const resumeOf = ({ kind, artifact }, record) => ({ kind, data: ownCheckpointBytes(record[artifact]),
  ...(kind === 'state' && isOneCapture(record) && record.battery ? { battery: ownCheckpointBytes(record.battery) } : {}) });
// The save server was briefly unreachable (a restart's 502 page, a timeout, a
// 5xx). The capture stays in the journal and uploads on the next save; it is
// not a fault, so play goes on. The same while the phone's sign-in is being
// renewed (`signed_out`). Any other 4xx (conflict, invalid) is a real fault.
const TRANSIENT_CODES = new Set(['ECHECKPOINTUNAVAILABLE', 'ECHECKPOINTTIMEOUT']);
export function isTransientSaveFailure(result) {
  if (!result || result.status !== 'error') return false;
  const http = result.httpStatus ?? null;
  return result.code === 'signed_out' || TRANSIENT_CODES.has(result.code) && (http === null || http >= 500);
}
function track(gameKey, promise) {
  const pending = inPageWrites.get(gameKey) ?? new Set();
  pending.add(promise); inPageWrites.set(gameKey, pending);
  const remove = () => { pending.delete(promise); if (!pending.size) inPageWrites.delete(gameKey); };
  promise.then(remove, remove);
  return promise;
}
/** Writes a game's captures after every write already under way for it here; opening the game waits for this one. */
export function afterWritesHere(key, work) {
  const gameKey = checkpointGameKey(key);
  const before = [...(inPageWrites.get(gameKey) ?? [])];
  return track(gameKey, Promise.allSettled(before).then(work));
}
function forgetVolatile(gameKey, captureId) {
  const copies = volatileCopies.get(gameKey);
  copies?.delete(captureId);
  if (copies && !copies.size) volatileCopies.delete(gameKey);
}
function matchesCapture(record, head) {
  return head && record.captureId === head.captureId && record.sessionId === head.sessionId
    && record.sequence === head.sequence && sameProvenance(record.provenance, head.provenance)
    && ['snapshot', 'battery'].every(name => record.artifacts[name]?.hash === head.artifacts[name]?.hash
      && record.artifacts[name]?.bytes === head.artifacts[name]?.bytes);
}

/**
 * Ordered progress lifecycle. Engine restoration must be acknowledged before writes.
 * `sendId` is the send this sitting was opened by, on a screen a game was sent to; every write names it.
 */
export function createCheckpointSession({ key, saveMode, client, journal, sendId = null, startCard = null,
  makeId = () => globalThis.crypto.randomUUID(), now = () => Date.now(), onStateChange } = {}) {
  const gameKey = checkpointGameKey(key);
  const choicesOf = record => (startCard === 'save-first' ? saveFirstChoices : resumeChoices)(saveMode, record);
  key = { system: key.system, gameId: key.gameId, user: key.user.toLowerCase() };
  const sessionId = makeId();
  open.set(gameKey, (open.get(gameKey) ?? 0) + 1);
  const writer = () => ({ sessionId, sequence: ++sequence, ...(sendId ? { sendId } : {}) });
  let sequence = 0, phase = 'idle', head = null, description = null, fault = null;
  let restored = false, disposed = false, retrying = false, lastCaptureId = null;
  // Set while uploads are failing transiently: when the first one failed.
  let behindSince = null;
  let pendingRecovery = [], recoveryReason = null, recoveryInspection = null, selection = null, recoveryReset = null;
  let localTail = Promise.resolve(), uploadTail = Promise.resolve({ status: 'ok' });
  const entries = [];
  function getState() {
    const canSave = restored && !selection && !disposed && !fault && !retrying && ['ready', 'saving'].includes(phase);
    return { phase, canSave, canPlay: canSave, revision: head?.revision ?? null,
      savedAt: head?.createdAt ?? null, pendingCount: entries.length + pendingRecovery.length,
      error: fault, recoveryReason, behindSince };
  }
  const publish = () => { if (!disposed) onStateChange?.(getState()); };
  function markFailure(reason) {
    fault = failure(reason); phase = fault.code === 'ECHECKPOINTCONFLICT' ? 'conflict' : 'error';
    publish(); return fault;
  }
  const recover = (reason, pending) => {
    phase = 'recovery'; recoveryReason = reason; pendingRecovery = pending; publish();
    return { status: 'recovery', reason, description, pending };
  };
  // The player's pick on the launch card. With no card asked (a Restart), a battery game starts from its in-game save.
  let resumeChoice = 'continue';
  function chosenSource(record) {
    const picked = resumeChoice !== 'continue' && choicesOf(record).find(choice => choice.id === resumeChoice);
    return picked ? { kind: picked.kind, artifact: picked.artifact } : resumeSource(saveMode, record);
  }
  function resumePoint() {
    const source = chosenSource(head);
    if (source.kind === 'fresh') return { kind: 'fresh', data: null, intentionalReset: head?.kind === 'reset' };
    return resumeOf(source, head);
  }
  const restoredHash = record => {
    const { artifact } = chosenSource(record);
    return artifact ? record.artifacts[artifact].hash : null;
  };
  async function prepare({ variant = 'wasm' } = {}) {
    if (disposed) return { status: 'skipped' };
    if (entries.length) return markFailure(issue('Finish the pending save before loading again', 'ECHECKPOINTCONFLICT'));
    restored = false; selection = null; fault = null; resumeChoice = 'continue'; phase = 'loading'; publish();
    try {
      await Promise.allSettled([...(inPageWrites.get(gameKey) ?? [])]);
      // Durable-store failure in a previous in-page console cannot erase its RAM copy.
      for (const input of [...(volatileCopies.get(gameKey)?.values() ?? [])]) {
        await journal.put(input); forgetVolatile(gameKey, input.captureId);
      }
      const [remote, records] = await Promise.all([client.getCheckpoint(key, { variant }), journal.list(key)]);
      pendingRecovery = records;
      if (remote.status !== 'ok') return markFailure(remote);
      description = remote.data; head = description.head;
      if (description.saveMode !== saveMode) return markFailure(issue('The save configuration changed; reload the arcade', 'ECHECKPOINTCOMPAT'));
      if (!description.compatible) return recover('compatibility', records);
      const remaining = [];
      for (const record of records) {
        if (record.captureId === head?.captureId) {
          if (!matchesCapture(record, head)) return recover('conflict', records);
          await journal.acknowledge(key, record.captureId, record.fingerprint);
        } else remaining.push(record);
      }
      // Only a unique recorded successor chain may advance this exact head.
      // A different writer/branch is never silently rebased or chosen by date.
      const chain = [];
      let predecessor = head?.captureId ?? null;
      const unvisited = new Map(remaining.map(record => [record.captureId, record]));
      while (unvisited.size) {
        const candidates = [...unvisited.values()].filter(record => record.previousCaptureId === predecessor
          && (predecessor !== null || record.expectedRevision === (head?.revision ?? null)));
        if (candidates.length !== 1) return recover('conflict', remaining);
        const record = candidates[0];
        if (record.requiresRestoreVerification) return recover('verification', remaining);
        if (record.saveMode !== saveMode || !sameProvenance(record.provenance, description.provenance)) return recover('compatibility', remaining);
        chain.push(record); unvisited.delete(record.captureId); predecessor = record.captureId;
      }
      for (const record of chain) {
        const result = await client.putCheckpoint(key, { ...record, expectedRevision: head?.revision ?? null });
        if (result.status !== 'ok') return markFailure(result);
        head = result.data.head;
        await journal.acknowledge(key, record.captureId, record.fingerprint);
      }
      if (chain.length) {
        // Where it was played and the way back moved with these saves. The card can do without; the game must open.
        const again = await client.getCheckpoint(key, { variant });
        const { lastDevice = null, restorePoint = null, lastPlayedAt = head.capturedAt ?? null } = again.status === 'ok' ? again.data : {};
        description = { ...description, lastDevice, restorePoint, lastPlayedAt };
      }
      pendingRecovery = []; description = { ...description, head };
      lastCaptureId = head?.captureId ?? null; phase = 'restoring'; publish();
      const resume = resumePoint();
      const artifactHash = restoredHash(head);
      const { lastPlayedAt = null, lastDevice = null, restorePoint = null } = description;
      return { status: 'ready', head, provenance: description.provenance, saveMode, resume, artifactHash, choices: choicesOf(head),
        lastPlayedAt, lastDevice, restorePoint };
    } catch (reason) { return markFailure(reason); }
  }
  /**
   * Puts the player at the beginning, and answers as `prepare`. What they had stays in the history, with what the
   * last sitting kept on this device, which goes out first. `captureId` names this new game: when a reset by that
   * name already leads, the answer to it was lost, and it is not sent again.
   */
  async function prepareNew({ variant = 'wasm', captureId } = {}) {
    for (let attempt = 0; ; attempt += 1) {
      const point = await prepare({ variant });
      if (disposed) return { status: 'skipped' };
      if (point.status === 'ready' && head?.captureId === captureId) return point;
      let result;
      if (point.status === 'ready') {
        result = await track(gameKey, Promise.resolve(client.resetCheckpoint(key, { expectedRevision: head?.revision ?? null,
          captureId, ...writer(), provenance: description.provenance })).catch(failure));
        if (result.status !== 'ok') result = markFailure(result);
      } else if (point.status === 'recovery' || point.code === 'ECHECKPOINTCORRUPT') {
        // Copies that a person would have to choose between do not matter to a new game: they are kept, all of them.
        const copies = await inspectRecovery({ variant });
        if (copies.status !== 'ok') return copies;
        result = await resetFromRecovery({ captureId });
      } else return point;
      // One save may have landed between the look and the reset. It is in the history now; look again, once.
      if (result.status !== 'ok' && !(result.code === 'ECHECKPOINTCONFLICT' && attempt === 0)) return result;
    }
  }
  function chooseResume(id) {
    if (phase !== 'restoring' || selection || !choicesOf(head).some(choice => choice.id === id)) {
      return failure(issue('That saved game is not available', 'ECHECKPOINTINVALID'));
    }
    resumeChoice = id;
    return { status: 'ready', head, provenance: description.provenance, saveMode, resume: resumePoint(), artifactHash: restoredHash(head), choices: choicesOf(head) };
  }
  function confirmRestored(result) {
    let expectedHash;
    try { expectedHash = restoredHash(head); } catch (reason) { return markFailure(reason); }
    if (selection || (result?.artifactHash ?? null) !== expectedHash || phase !== 'restoring' || result?.status !== 'ok' || result.verified !== true
      || !sameProvenance(result.provenance, description?.provenance)) {
      return markFailure(issue('Saved progress was not verified by the emulator', 'ECHECKPOINTRESTORE'));
    }
    restored = true; phase = 'ready'; publish(); return { status: 'ok' };
  }
  function stage(captured) {
    const snapshot = ownCheckpointBytes(captured?.state ?? captured?.snapshot);
    const battery = saveMode === 'battery' ? ownCheckpointBytes(captured?.battery) : null;
    if (!snapshot || (saveMode === 'battery' && !battery)) throw issue('Required game progress was not captured', 'ECHECKPOINTINVALID');
    const input = { key, saveMode, snapshot, battery, expectedRevision: head?.revision ?? null,
      previousCaptureId: lastCaptureId, ...writer(), captureId: makeId(),
      createdAt: now(), provenance: description.provenance };
    const copies = volatileCopies.get(gameKey) ?? new Map();
    if (copies.has(input.captureId)) throw issue('A recovery capture identity was reused', 'ECHECKPOINTJOURNALCONFLICT');
    copies.set(input.captureId, input); volatileCopies.set(gameKey, copies);
    const entry = { input, record: null };
    entries.push(entry); lastCaptureId = input.captureId;
    entry.local = localTail.then(async () => {
      try {
        entry.record = await journal.put(input); forgetVolatile(gameKey, input.captureId);
        return entry.record;
      } catch (reason) { markFailure(reason); return null; }
    });
    localTail = entry.local;
    return entry;
  }
  async function upload(entry) {
    if (!entry.record) await entry.local;
    if (fault) return fault;
    if (!entry.record) return markFailure(issue('Local progress is not durable', 'ECHECKPOINTJOURNALUNAVAILABLE'));
    if (matchesCapture(entry.record, head)) {
      // The server may have committed before local cleanup failed. This is the
      // same acknowledged capture, not a new parent or a branch to rebase.
      await journal.acknowledge(key, entry.record.captureId, entry.record.fingerprint);
      entries.splice(entries.indexOf(entry), 1);
      if (!fault && !retrying && !disposed) phase = entries.length ? 'saving' : 'ready';
      publish(); return { status: 'ok', data: { head } };
    }
    const previous = head?.captureId ?? null;
    if (entry.record.previousCaptureId !== previous
      || (previous === null && entry.record.expectedRevision !== (head?.revision ?? null))) {
      return markFailure(issue('The pending capture belongs to a different progress branch', 'ECHECKPOINTCONFLICT'));
    }
    const result = await client.putCheckpoint(key, { ...entry.record, expectedRevision: head?.revision ?? null });
    if (result.status !== 'ok') {
      if (!isTransientSaveFailure(result)) return markFailure(result);
      // Keep the entry queued (it is in the journal); the next save uploads it first.
      if (behindSince === null) behindSince = now();
      publish(); return { ...failure(result), status: 'deferred' };
    }
    head = result.data.head; behindSince = null;
    taken.set(gameKey, { captureId: head.captureId, revision: head.revision });
    await journal.acknowledge(key, entry.record.captureId, entry.record.fingerprint);
    entries.splice(entries.indexOf(entry), 1);
    if (!fault && !retrying && !disposed) phase = entries.length ? 'saving' : 'ready';
    publish(); return { status: 'ok', data: { head } };
  }
  function save(captured) {
    if (!getState().canSave) return Promise.resolve({ status: 'skipped', reason: 'resume-not-verified-or-saving-blocked' });
    let entry;
    try { entry = stage(captured); }
    catch (reason) { return Promise.resolve(markFailure(reason)); }
    phase = 'saving'; publish();
    // Upload every queued capture in order: after a blip, earlier ones are still
    // waiting, and each names the one before it as its parent.
    const next = uploadTail.then(async () => {
      let result = { status: 'ok', data: { head } };
      for (const pending of [...entries]) {
        result = await upload(pending);
        if (result.status !== 'ok') return result;
      }
      return result;
    }).catch(markFailure);
    uploadTail = next;
    return track(gameKey, next);
  }
  function retry(captured) {
    if (!restored || disposed) return Promise.resolve({ status: 'skipped' });
    if (retrying) return uploadTail;
    if (captured) {
      try { stage(captured); } catch (reason) { return Promise.resolve(markFailure(reason)); }
    }
    const previousUpload = uploadTail;
    retrying = true; publish();
    const next = (async () => {
      await previousUpload;
      await localTail;
      fault = null; phase = 'saving'; publish();
      try {
        for (const entry of [...entries]) {
          if (!entry.record) {
            entry.record = await journal.put(entry.input);
            forgetVolatile(gameKey, entry.input.captureId);
          }
          const result = await upload(entry);
          if (result.status !== 'ok') return result;
        }
        return { status: 'ok', data: { head } };
      } catch (reason) { return markFailure(reason); }
      finally {
        retrying = false;
        if (!fault && !disposed) { phase = 'ready'; pendingRecovery = []; recoveryReason = null; recoveryInspection = null; recoveryReset = null; }
        publish();
      }
    })();
    uploadTail = next;
    return track(gameKey, next);
  }
  async function inspectRecovery({ captured, variant = 'wasm' } = {}) {
    if (disposed) return { status: 'skipped' };
    const wasRestored = restored;
    restored = false; phase = 'recovery'; selection = null; recoveryReset = null; publish();
    try {
      await uploadTail; await localTail;
      if (captured && wasRestored) { const entry = stage(captured); await entry.local; }
      // A failed local write retains its owned input until storage recovers.
      for (const entry of entries) if (!entry.record) {
        entry.record = await journal.put(entry.input); forgetVolatile(gameKey, entry.input.captureId);
      }
      const [remote, pending, archived] = await Promise.all([
        client.getRecoveryInspection(key, { variant }), journal.list(key), journal.listArchived(key),
      ]);
      if (remote.status !== 'ok') { restored = wasRestored; return markFailure(remote); }
      if (remote.data.saveMode !== saveMode) throw issue('The save configuration changed', 'ECHECKPOINTCOMPAT');
      recoveryInspection = remote.data; pendingRecovery = pending;
      // Inspection may describe a new ROM/core release. The still-running
      // verified engine retains its original identity until an explicit reboot.
      if (!wasRestored) description = { provenance: remote.data.provenance, saveMode, head: remote.data.head };
      restored = wasRestored; fault = null; phase = 'recovery'; publish();
      return { status: 'ok', inspection: recoveryInspection, pending, archived };
    } catch (reason) { restored = wasRestored; return markFailure(reason); }
  }
  /** `choice.resume: 'moment'` opens the exact moment of a server copy, which only the core that made it can load. */
  async function selectRecovery(choice) {
    if (disposed) return { status: 'skipped' };
    if (!recoveryInspection) return markFailure(issue('Inspect recovery copies first', 'ECHECKPOINTINVALID'));
    fault = null; phase = 'selecting'; publish();
    try {
      let source;
      if (choice.type === 'server') {
        const result = await client.getRecoveryRevision(key, choice.revision);
        if (result.status !== 'ok') return markFailure(result);
        source = result.data.head;
      } else if (choice.type === 'local') {
        const records = [...await journal.list(key), ...await journal.listArchived(key)];
        source = records.find(record => record.captureId === choice.captureId);
        if (!source) throw issue('That local recovery copy is unavailable', 'ECHECKPOINTINVALID');
      } else throw issue('Choose a recovery copy explicitly', 'ECHECKPOINTINVALID');
      if (source.provenance.romHash !== recoveryInspection.provenance.romHash) throw issue('This recovery copy belongs to a different game', 'ECHECKPOINTCOMPAT');
      source = { ...source, snapshot: ownCheckpointBytes(source.snapshot), battery: ownCheckpointBytes(source.battery) };
      let picked;
      if (choice.resume === 'moment') {
        if (!source.snapshot || !sameProvenance(source.provenance, recoveryInspection.provenance)) throw issue('This exact moment was saved by another version of the game', 'ECHECKPOINTCOMPAT');
        picked = { kind: 'state', artifact: 'snapshot' };
      } else {
        try { picked = resumeSource(saveMode, source); }
        catch { throw issue('That recovery copy has no saved progress', 'ECHECKPOINTCORRUPT'); }
      }
      const { kind, artifact } = picked;
      const artifactHash = artifact ? source.artifacts[artifact].hash : null;
      restored = false;
      selection = { choice: { ...choice }, source, artifactHash, inspection: recoveryInspection, pending: [...pendingRecovery] };
      phase = 'restoring'; publish();
      return { status: 'ready', recovery: true, provenance: recoveryInspection.provenance, saveMode, artifactHash,
        resume: artifact ? resumeOf(picked, source) : { kind, data: null, intentionalReset: true } };
    } catch (reason) { return markFailure(reason); }
  }
  function confirmRecoveryRestored(proof) {
    const work = async () => {
      if (disposed) return { status: 'skipped' };
      const selected = selection;
      if (!selected || proof?.status !== 'ok' || proof.verified !== true
        || (proof.artifactHash ?? null) !== selected.artifactHash
        || !sameProvenance(proof.provenance, selected.inspection.provenance)) {
        return markFailure(issue('The selected progress was not restored by the emulator', 'ECHECKPOINTRESTORE'));
      }
      phase = 'saving'; fault = null; publish();
      try {
        if (!selected.payload) selected.payload = {
          expectedRevision: selected.inspection.currentRevision,
          expectedHeadToken: selected.inspection.headToken,
          sourceRevision: selected.choice.type === 'server' ? selected.source.revision : null,
          intent: selected.choice.type === 'local' ? 'import' : 'recover',
          captureId: makeId(), ...writer(), provenance: selected.inspection.provenance,
          snapshot: selected.source.snapshot, battery: selected.source.battery, capturedAt: selected.source.capturedAt ?? selected.source.createdAt,
        };
        if (!selected.acknowledgedHead) {
          const operation = selected.inspection.requiresRepair ? 'repairCheckpoint'
            : selected.choice.type === 'server' ? 'recoverCheckpoint' : 'importCheckpoint';
          const result = await client[operation](key, selected.payload);
          if (result.status !== 'ok') return markFailure(result);
          selected.acknowledgedHead = result.data.head;
        }
        // Archive only the branches that were actually shown in this decision.
        // A branch arriving later remains active and blocks play for a new choice.
        await journal.archive(key, selected.pending);
        const remaining = await journal.list(key);
        if (remaining.length) return recover('conflict', remaining);
        head = selected.acknowledgedHead; description = { provenance: selected.inspection.provenance, saveMode, head };
        entries.length = 0; pendingRecovery = []; lastCaptureId = head.captureId;
        selection = null; recoveryReason = null; fault = null; restored = true; phase = 'ready'; publish();
        return { status: 'ok', data: { head } };
      } catch (reason) { return markFailure(reason); }
    };
    return track(gameKey, work());
  }
  function prepareClaim(captured, { variant = 'wasm', claimId, allowExisting = false } = {}) {
    let snapshot, battery;
    try {
      snapshot = ownCheckpointBytes(captured?.state ?? captured?.snapshot);
      battery = saveMode === 'battery' ? ownCheckpointBytes(captured?.battery) : null;
      if (!snapshot || (saveMode === 'battery' && !battery)) throw issue('Current game progress could not be captured', 'ECHECKPOINTINVALID');
    } catch (reason) { return Promise.resolve(markFailure(reason)); }
    const work = async () => {
      const copies = await inspectRecovery({ variant });
      if (copies.status !== 'ok') return copies;
      try {
        const existing = claimId ? copies.pending.find(record => record.captureId === claimId) : null;
        let record;
        if (existing) {
          const same = (a, b) => a === b || (a && b && a.length === b.length && a.every((value, i) => value === b[i]));
          if (!same(existing.snapshot, snapshot) || !same(existing.battery, battery)) throw issue('This claim belongs to different game progress', 'ECHECKPOINTJOURNALCONFLICT');
          record = existing;
        } else {
          const input = { key, saveMode, snapshot, battery, expectedRevision: copies.inspection.currentRevision,
            previousCaptureId: copies.inspection.head?.captureId ?? null, captureId: claimId || makeId(), ...writer(),
            createdAt: now(), provenance: copies.inspection.provenance, requiresRestoreVerification: true };
          const volatile = volatileCopies.get(gameKey) ?? new Map();
          volatile.set(input.captureId, input); volatileCopies.set(gameKey, volatile);
          record = await journal.put(input); forgetVolatile(gameKey, input.captureId);
        }
        pendingRecovery = [...copies.pending.filter(item => item.captureId !== record.captureId), record];
        if (copies.pending.some(item => item.captureId !== record.captureId)
          || record.expectedRevision !== copies.inspection.currentRevision) return recover('conflict', pendingRecovery);
        if (!allowExisting && copies.inspection.currentRevision !== null) return recover('confirmation', pendingRecovery);
        return selectRecovery({ type: 'local', captureId: record.captureId });
      } catch (reason) { return markFailure(reason); }
    };
    return track(gameKey, work());
  }
  function resetFromRecovery({ captureId = makeId() } = {}) {
    if (disposed) return Promise.resolve({ status: 'skipped' });
    if (!recoveryInspection) return Promise.resolve(markFailure(issue('Inspect recovery copies before starting fresh', 'ECHECKPOINTINVALID')));
    if (!recoveryReset) recoveryReset = {
      inspection: recoveryInspection, pending: [...pendingRecovery],
      payload: { expectedRevision: recoveryInspection.currentRevision, expectedHeadToken: recoveryInspection.headToken,
        sourceRevision: null, intent: 'reset', snapshot: null, battery: null,
        captureId, ...writer(), provenance: recoveryInspection.provenance },
    };
    const wasRestored = restored;
    const resetFailure = reason => { restored = wasRestored; return markFailure(reason); };
    restored = false; phase = 'resetting'; fault = null; publish();
    const work = async () => {
      try {
        if (!recoveryReset.acknowledgedHead) {
          const result = await client[recoveryReset.inspection.requiresRepair ? 'repairCheckpoint' : 'resetCheckpoint'](key, recoveryReset.payload);
          if (result.status !== 'ok') return resetFailure(result);
          recoveryReset.acknowledgedHead = result.data.head;
        }
        await journal.archive(key, recoveryReset.pending);
        const remaining = await journal.list(key);
        if (remaining.length) return recover('conflict', remaining);
        head = recoveryReset.acknowledgedHead;
        description = { saveMode, provenance: recoveryReset.inspection.provenance, head };
        entries.length = 0; pendingRecovery = []; lastCaptureId = head.captureId;
        selection = null; recoveryReset = null; phase = 'idle'; fault = null; publish();
        return { status: 'ok', data: { head } };
      } catch (reason) { return resetFailure(reason); }
    };
    return track(gameKey, work());
  }
  function resetProgress(captured) {
    if (!getState().canSave) return Promise.resolve({ status: 'skipped' });
    const wasRestored = restored;
    const resetFailure = reason => { restored = wasRestored; return markFailure(reason); };
    const saved = save(captured);
    restored = false; phase = 'resetting'; publish();
    const work = async () => {
      const result = await saved;
      if (result.status !== 'ok') return resetFailure(result);
      try {
        const reset = await client.resetCheckpoint(key, { expectedRevision: head?.revision ?? null,
          captureId: makeId(), ...writer(), provenance: description.provenance });
        if (reset.status !== 'ok') return resetFailure(reset);
        head = reset.data.head; description = { ...description, head }; lastCaptureId = head.captureId;
        phase = 'idle'; fault = null; publish(); return reset;
      } catch (reason) { return resetFailure(reason); }
    };
    return track(gameKey, work());
  }
  return { prepare, prepareNew, chooseResume, confirmRestored, save, retry, getState, inspectRecovery, selectRecovery, confirmRecoveryRestored, resetProgress, resetFromRecovery, prepareClaim,
    /** Whether every capture still waiting for the server is on this device's disk. */
    kept: async () => { await localTail; return entries.every(entry => entry.record); },
    flush: captured => captured ? save(captured) : uploadTail.then(result => fault || result),
    getRecovery: () => ({ description, pending: pendingRecovery }),
    dispose() {
      if (disposed) return;
      disposed = true; phase = 'disposed';
      if (open.get(gameKey) > 1) open.set(gameKey, open.get(gameKey) - 1); else open.delete(gameKey);
    },
  };
}
