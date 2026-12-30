// frontend/src/modules/Media/shell/LineUpOffer.jsx
// "Line up with <other screen>" (PLACE.4a/AC5, RQ-PLACE-10). Several screens
// started together are steered separately and drift apart; when the screen
// being steered and another one (or this device) are playing the same item,
// its controls offer to seek it to the other's reported spot. The spot is
// the other's last report, carried forward by the time since it was heard
// while it plays.
import { findDevice } from '../fleet/findDevice.js';
import { thisPage } from '../fleet/thisPage.js';
import React, { useCallback, useContext, useSyncExternalStore } from 'react';
import { Button, Group } from '@mantine/core';
import { IconArrowsHorizontal } from '@tabler/icons-react';
import { useControllerSnapshot } from "../controller/useControllerSnapshot.js";
import { useSessionController } from "../controller/useSessionController.js";
import { useFleetContext } from "../fleet/useFleetContext.js";
import { deviceName } from "../fleet/deviceDisplay.js";
import { LocalSessionContext } from "../session/LocalSessionContext.js";
import { DispatchContext } from "../cast/DispatchProvider.jsx";
import { PeekContext } from "../peek/PeekContext.js";
import { seekMatches } from "../peek/intent.js";
import mediaLog from "../logging/mediaLog.js";
import { sessionTimeline } from '../controller/sessionTimeline.js';
import { sourceSession } from '../../../../../shared/contracts/media/effectiveSession.mjs';
import { reportedSpot } from "../cast/reportedSpot.js";

export { reportedSpot };
import "./SessionControls.scss";

const ACTIVE = new Set(['playing', 'paused', 'buffering']);
const EMPTY = new Map();

// A recording can have several non-overlapping visits. Neither endpoint
// can line up outside its own playable interval.
function alignedSpot(source, seconds, target) {
  if (!Number.isFinite(seconds)) return null;
  const recording = sourceSession({...source, position:seconds});
  const spot = recording.position;
  for (const timeline of [sessionTimeline(recording), target]) {
    if (spot < timeline.start || (timeline.end != null && spot >= timeline.end)) return null;
  }
  return spot;
}

/**
 * Other screens (and this device) playing the same item as `contentId`.
 * @returns {Array<{ id, name, spot }>}
 */
export function lineUpPeers({ selfId, contentId, targetSnapshot, entries = EMPTY, devices = [], local = null, now = Date.now() }) {
  if (!contentId) return [];
  const target = sessionTimeline(sourceSession(targetSnapshot));
  const peers = [];
  for (const [id, entry] of entries) {
    if (id === selfId || entry?.offline || entry?.isStale) continue;
    const snap = entry?.snapshot;
    if (!ACTIVE.has(snap?.state) || snap?.currentItem?.contentId !== contentId) continue;
    if (local?.browserId && id === local.browserId) continue; // this device is offered from its own session below
    const spot = alignedSpot(snap, reportedSpot(snap, entry.receivedAt, now), target);
    if (spot == null) continue;
    const device = findDevice(devices, id);
    peers.push({ id, name: deviceName(device, id), spot });
  }
  if (local && selfId !== 'local' && ACTIVE.has(local.snapshot?.state)
    && local.snapshot?.currentItem?.contentId === contentId && Number.isFinite(local.seconds)) {
    const spot = alignedSpot(local.snapshot, local.seconds, target);
    if (spot != null) peers.push({ id: 'local', name: thisPage().name.toLowerCase(), spot });
  }
  return peers;
}

export function LineUpOffer({ target, targetName = null }) {
  const { controller, snapshot, transport } = useSessionController(target);
  const { devices = [], store, identity } = useFleetContext();
  const localController = useContext(LocalSessionContext)?.controller ?? null;
  const outcomes = useContext(DispatchContext);
  const intents = useContext(PeekContext)?.intents ?? null;
  const subscribe = useCallback((notify) => store?.subscribeAll?.(notify) ?? (() => {}), [store]);
  const getAll = useCallback(() => store?.getAll?.() ?? EMPTY, [store]);
  const entries = useSyncExternalStore(subscribe, getAll, getAll);
  const localSnapshot = useControllerSnapshot(localController);

  const isLocal = target === 'local';
  const selfId = isLocal ? 'local' : target?.deviceId;
  const contentId = snapshot?.currentItem?.contentId ?? null;
  const canSeek = controller?.capabilities?.seekable !== false && snapshot?.currentItem?.isLive !== true;
  const readPeers = (entries, localSnapshot, targetSnapshot) => lineUpPeers({
    targetSnapshot,
    selfId: isLocal ? identity?.deviceId : selfId,
    contentId,
    entries,
    devices,
    local: isLocal ? null : {
      browserId: identity?.deviceId ?? null,
      snapshot: localSnapshot,
      seconds: localController?.position?.get?.()?.seconds ?? localSnapshot?.position,
    },
  });
  const peers = readPeers(entries, localSnapshot, snapshot);
  if (!contentId || peers.length === 0 || !canSeek) return null;

  const lineUp = async (peer) => {
    // Re-read at the press: the spot moves on while the button is shown.
    const current = controller.getSnapshot();
    if (current?.currentItem?.contentId !== contentId) return;
    const fresh = readPeers(getAll(), localController?.getSnapshot(), current)
      .find(candidate => candidate.id === peer.id)?.spot;
    if (fresh == null) return;
    // A screen's seek is its seek intent (the controller's seekAbs opens it):
    // a press while that intent still holds the same spot (a double tap, or
    // a second press before the screen answers) sends nothing more. Not
    // disabled meanwhile: a press to a different spot is a newer intent.
    if (!isLocal && intents && selfId) {
      const held = intents.view(selfId, 'seek');
      if (held?.showIntent && seekMatches(fresh, held.target, {
        elapsedMs: Date.now() - (held.openedAt ?? Date.now()),
        playing: snapshot?.state === 'playing',
        rate: Number(snapshot?.config?.playbackRate) > 0 ? Number(snapshot.config.playbackRate) : 1,
      })) {
        mediaLog.lineUpHeld({ target: selfId, withId: peer.id, contentId, seconds: Math.round(fresh) });
        return;
      }
    }
    mediaLog.lineUpRequested({ target: selfId, withId: peer.id, contentId, seconds: Math.round(fresh) });
    let result;
    try { result = await transport.seekAbs?.(fresh); } catch (error) { result = { ok: false, error: error?.message }; }
    const title = snapshot?.currentItem?.title ?? 'it';
    if (result?.ok === false) {
      mediaLog.lineUpFailed({ target: selfId, withId: peer.id, error: result.error ?? null });
      outcomes?.recordLocal?.({
        kind: 'lineUp', phase: 'failed', item: { contentId, title },
        reason: result.error ?? 'The screen did not confirm the change',
        targetId: isLocal ? 'local' : selfId, targetName: isLocal ? null : targetName,
      });
      return;
    }
    outcomes?.recordLocal?.({
      kind: 'lineUp', phase: 'confirmed', item: { contentId, title: `${title} with ${peer.name}` },
      targetId: isLocal ? 'local' : selfId, targetName: isLocal ? null : targetName,
    });
  };

  return (
    <Group gap="xs" className="session-controls-row" data-testid="line-up-offer">
      {peers.map((peer) => (
        <Button
          key={peer.id}
          data-testid={`line-up-${peer.id}`}
          className="session-controls-btn"
          size="sm"
          variant="default"
          leftSection={<IconArrowsHorizontal size={16} />}
          onClick={() => lineUp(peer)}
        >
          Line up with {peer.name}
        </Button>
      ))}
    </Group>
  );
}

export default LineUpOffer;
