import * as queueOps from "../session/queueOps.js";
import { createUndoLedger } from "../session/undoLedger.js";
import { expandContainerInput, isContainerInput } from "../session/containerExpansion.js";
import { offersShuffle } from "../../../../../__capabilities/content-catalog/browser/kind-labels.mjs";

/**
 * A list someone put together (a playlist, a Plex collection), which has no order of its
 * own whatever is in it. A text library level is also typed `collection`, and is a work.
 */
function isHandMadeList(item) {
  const type = item?.type ?? item?.metadata?.type;
  return type === 'playlist' || (type === 'collection' && String(item.contentId).startsWith('plex:'));
}

/** Shared owner algorithm, used by the local controller and screen owner. */
export function createItemActionOwner({ targetId, capture, revision, apply, getPendingCommit, fetchImpl, now = Date.now }) {
  const ledger = createUndoLedger({ targetId, capture, revision, restore: (snapshot, record) => {
    const restorePlaybackSnapshot = record.restorePlaybackSnapshot ?? record.playbackChanged;
    const current = capture();
    if (!restorePlaybackSnapshot) {
      snapshot.position = current.position;
      snapshot.state = current.state;
    }
    // Volume/shader are device-level settings, not part of what a playback
    // undo should ever revert (itemActionFingerprint deliberately excludes
    // them from the supersede guard for the same reason — they change
    // neither the queue's contents nor its order). Without this, undoing a
    // "Play now" restores record.priorSnapshot WHOLESALE, silently reverting
    // any volume/shader change a person made in between the tap and the
    // undo — preserved here the same way position/state already are above.
    snapshot.config = { ...snapshot.config, volume: current.config?.volume, shader: current.config?.shader };
    return apply(snapshot, { restore: restorePlaybackSnapshot, playbackChanged: record.playbackChanged, operationId: record.operationId });
  }, now });
  const operations = new Map();
  let pendingQueueIntent = null;
  let playbackIntent = 0;
  function execute(command) {
    const { kind, item, collectionItems, operationId, tappedAt, clearRest } = command;
    if (operations.has(operationId)) return operations.get(operationId);
    const replacesPlayback = kind === 'playNow' || kind === 'shuffle';
    const intent = replacesPlayback ? ++playbackIntent : null;
    ledger.begin({ operationId, tappedAt });
    const mutate = (inputs) => {
      if (replacesPlayback && intent !== playbackIntent) return { ok: false, code: 'ITEM_ACTION_CANCELLED', operationId };
      // Expansion can finish while a newer Play has issued its owner write
      // but React still exposes the old queue. Wait at the mutation boundary,
      // then re-check before rebasing/capturing the committed owner state.
      const pendingCommit = getPendingCommit?.();
      if (pendingCommit) return pendingCommit.then(() => mutate(inputs));
      if (!replacesPlayback) ledger.rebasePending(operationId);
      if (!ledger.canApply(operationId)) return { ok: false, code: 'ITEM_ACTION_CANCELLED', operationId };
      if (!Array.isArray(inputs) || (!inputs.length && kind !== 'reorder')) return { ok: false, code: 'EMPTY_COLLECTION', operationId };
      // An insertion is always a new queue generation, even when the caller
      // selected a queue row carrying an existing queueItemId.
      inputs = inputs.map(input => { const { queueItemId: _priorId, ...fresh } = input ?? {}; return fresh; });
      const before = capture();
      const collection = Array.isArray(collectionItems) || isContainerInput(item);
      let next;
      if (kind === 'playNow' || kind === 'shuffle') {
        const ordered = [...inputs];
        // A work the server is sure plays in its own order (a course, a book) keeps it,
        // whoever asked: only a list someone made, or one with some other item in it, is shuffled.
        const shuffle = kind === 'shuffle' && (isHandMadeList(item) || ordered.some(offersShuffle));
        if (shuffle) {
          for (let i = ordered.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
          }
        }
        next = queueOps.playNowMany(before, ordered, { clearRest });
        if (collection || kind === 'shuffle') next.config = { ...next.config, shuffle };
      } else if (kind === 'playNext') next = queueOps.addUpNextMany(before, inputs);
      else if (kind === 'playFirst') next = queueOps.playNextMany(before, inputs);
      else if (kind === 'add') next = queueOps.addMany(before, inputs);
      else if (kind === 'remove') next = queueOps.remove(before, command.queueItemId);
      else if (kind === 'clear') next = queueOps.clear(before);
      // A remote's Jump: play this queue row now. The queue keeps its other rows; a row that is gone is refused, not acked.
      else if (kind === 'jump') {
        if (!before.queue.items.some(entry => entry.queueItemId === command.queueItemId)) return { ok: false, code: 'QUEUE_ITEM_NOT_FOUND', operationId };
        next = queueOps.jump(queueOps.markInitiation(before, command.queueItemId, 'picked'), command.queueItemId);
      }
      // A queue reorder ({from,to} or {items}) is an item action too, so a screen gets the same undo ledger for it.
      else if (kind === 'reorder') next = queueOps.reorder(before, command);
      else return { ok: false, code: 'INVALID_ITEM_ACTION' };
      // The ordinary published queue carries the operation correlation, not
      // a synthetic playback receipt. Native playing proof is still required.
      next.queue.items = next.queue.items.map(entry => before.queue.items.some(old => old.queueItemId === entry.queueItemId)
        ? entry : { ...entry, itemActionId: operationId });
      const currentQueueItemId = before.queue.items[before.queue.currentIndex]?.queueItemId;
      const playbackChanged = kind === 'playNow' || kind === 'shuffle'
        || kind === 'jump'
        || (kind === 'remove' && currentQueueItemId === command.queueItemId);
      // Clear mutates the queue only: its current visit keeps running while
      // unlinked from the queue. Its Undo nevertheless must restore the
      // tap-time playback snapshot, because a post-Clear owner capture has
      // no queue identity and can legitimately report idle/zero.
      const restorePlaybackSnapshot = playbackChanged || (kind === 'clear' && currentQueueItemId != null);
      // A replaced visit starts at its item's chosen `seconds` (the Media
      // app's "start here", sent with resume:false), otherwise at the
      // beginning. This position becomes the Player's renderer-operation
      // target, which alone owns the start seek; zeroing it here lost a
      // movie's place on the office screen (2026-11-28, 668s -> 0).
      if (playbackChanged) {
        const entry = next.queue.items[next.queue.currentIndex];
        const chosen = Number(entry?.seconds);
        // The screen adopts an absolute recording position. Its renderer
        // operation supersedes the clip start supplied to the media element.
        const start = Number.isFinite(entry?.segment?.start) ? entry.segment.start : 0;
        next.position = Math.max(0, start, Number.isFinite(chosen) ? chosen : 0);
      }
      const complete = (applied) => {
        if (applied?.ok === false) return applied;
        const added = next.queue.items.filter(x => !before.queue.items.some(old => old.queueItemId === x.queueItemId));
        const ordinal = added.length ? next.queue.items.findIndex(x => x.queueItemId === added[0].queueItemId) + 1 : null;
        const result = record => ({ ok: true, operationId, appliedRevision: record.appliedRevision, expiresAt: record.expiresAt, ordinal, count: added.length });
        const recorded = ledger.applied(operationId);
        return recorded?.then ? recorded.then(result) : result(recorded);
      };
      ledger.applying(operationId, { playbackChanged, restorePlaybackSnapshot });
      const applied = apply(next, { playbackChanged, replacesPlayback, operationId, startsPlayback: kind === 'jump' });
      ledger.issued(operationId);
      return applied?.then ? applied.then(complete) : complete(applied);
    };
    // Fetch eagerly, but apply queue edits in invocation order. Resolve errors
    // into a value immediately so an out-of-order failure cannot become an
    // unhandled rejection while it waits behind another expansion.
    const expansion = !collectionItems && isContainerInput(item)
      ? expandContainerInput(item, { fetchImpl }).then(items => ({ items }), error => ({ error }))
      : null;
    const run = () => expansion
      ? expansion.then(value => { if (value.error) throw value.error; return mutate(value.items); })
      : mutate(collectionItems ?? [item]);
    const result = !replacesPlayback && pendingQueueIntent ? pendingQueueIntent.then(run) : run();
    if (!replacesPlayback && result?.then) {
      const boundary = result.then(() => {}, () => {});
      pendingQueueIntent = boundary;
      boundary.then(() => { if (pendingQueueIntent === boundary) pendingQueueIntent = null; });
    }
    operations.set(operationId, result);
    return result;
  }
  return { execute, undo: ledger.undo, undoLedger: ledger };
}
