import { displayParams } from '#shared-contracts/media/commands.mjs';
import { ERROR_CODES } from '#shared-contracts/media/errors.mjs';
import { hasOpenDocument } from '#shared-contracts/media/reading.mjs';
import { GAME_ACK_TIMEOUT_MS, OUTCOME_TIMEOUT_MS, showsGame } from './GameLoads.mjs';

/** How long a document may take to report its place once a browser screen took it. */
const DOCUMENT_CONFIRM_MS = 30_000;

/**
 * Show something on a browser screen. There is nothing to switch on and no address to load: it takes the
 * command now, or it is not connected and nothing is kept for later.
 */
export async function loadOnBrowserScreen({ sessionControl, screenGateway, liveness, clock, logger, emitProgress, emitGameFailed }, deviceId, query,
  { dispatchId, startTime, origin, game, documentId }) {
  const result = { ok: false, deviceId, dispatchId, steps: {} };
  emitProgress(deviceId, dispatchId, 'load', 'running', { method: 'websocket' });
  // Watched from before the command: a quick screen may report the document or the game open ahead of its answer.
  const isOpen = game ? (snapshot) => game.isOpen(snapshot)
    : (snapshot) => hasOpenDocument(snapshot) && snapshot.currentItem.contentId === documentId;
  const opened = game || documentId
    ? sessionControl.waitForStateChange(deviceId, isOpen, game ? OUTCOME_TIMEOUT_MS : DOCUMENT_CONFIRM_MS)
      .then((snapshot) => snapshot ?? true, () => null)
    : null;
  const overGame = !!game || showsGame(liveness?.getLastSnapshot?.(deviceId)?.snapshot);
  if (game) game.reached = true;
  const ack = await sessionControl.sendCommand(screenGateway.buildCommand({
    targetDevice: deviceId, command: 'display', commandId: dispatchId,
    params: game ? displayParams(game.contentQuery.display) : displayParams(query.display, query), origin,
  }), ...(overGame ? [{ ackTimeoutMs: GAME_ACK_TIMEOUT_MS }] : []));
  result.totalElapsedMs = clock.now() - startTime;
  if (ack?.ok !== true) {
    // Without an answer in time the game may have opened all the same.
    if (game) game.reached = ack?.code === ERROR_CODES.DEVICE_REFUSED;
    const error = ack?.code === 'DEVICE_OFFLINE' ? 'Screen not connected' : ack?.error ?? 'Not picked up';
    emitProgress(deviceId, dispatchId, 'load', 'failed', { error, code: ack?.code ?? null });
    logger.warn?.('wake-and-load.browser-screen.failed', { deviceId, dispatchId, code: ack?.code ?? null, error });
    return { ...result, error, failedStep: 'load', code: ack?.code ?? null };
  }
  emitProgress(deviceId, dispatchId, 'load', 'done', { method: 'websocket', ...(!opened && { final: true }) });
  logger.info?.('wake-and-load.browser-screen.done', { deviceId, dispatchId, contentId: query.display });
  let failed = false;
  game?.onFailed((failure) => { failed = true; emitGameFailed(deviceId, dispatchId, game, failure); });
  if (!failed) game?.onSlow((words) => emitProgress(deviceId, dispatchId, 'playback', 'running', words));
  opened?.then((snapshot) => {
    if (failed) return;
    game?.over();
    emitProgress(deviceId, dispatchId, 'playback', snapshot ? 'confirmed' : 'timeout', {
      operation: 'play-now', contentId: game ? game.reportsAs[0] : documentId, sessionId: snapshot?.sessionId ?? null, ownerId: snapshot?.meta?.ownerId ?? null,
    });
  });
  return { ...result, ok: true };
}
