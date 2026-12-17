import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';

/**
 * Playback settings: which rate, quality and auto-adjust apply to one item for
 * one viewer, and remembering an explicit choice
 * (see __docs/reference/player/playback-quality.md, "Playback context").
 *
 * GET  /api/v1/playback-settings?contentId=&intent=&network=&listId=
 *   -> 200 { context, settings }
 * POST /api/v1/playback-settings/choice
 *   { contentId, intent?, listId?, scope?, choice: { playbackRate?, quality?, autoAdjust? } }
 *   -> 200 { saved: true, context, scope, values } | { saved: false, reason }
 * POST /api/v1/playback-settings/step
 *   { contentId, autoAdjust?, resolved?, current, evidence: { atMs, playbackRate?, stalls?, samples?, seeks? }, steps? }
 *   -> 200 { action: 'step', to, direction, reason } | { action: 'hold', reason, retryInMs? }
 *   A phone's automatic quality step for this play only (DecideQualityStep); nothing is remembered.
 *
 * The router only says who is asking; the use cases validate (ValidationError -> 400
 * through the error middleware). Answers never name the person (`context.personId`
 * is dropped): the client has no use for it.
 *
 * Who is asking:
 * - deviceId: the X-Dayside-Device header only, and only on the house network
 *   (`req.isLocal === true`, set by networkTrustResolver from the socket peer). The
 *   header is self-reported, so from anywhere else it would let any caller read and
 *   write the device owner's preferences; there it is ignored and the play resolves
 *   with no person (config, class, and the phone's own cache). The same rule as
 *   screenIdentityResolver. The deviceResolver's User-Agent fallback is never a device
 *   identity.
 * - participantId: a signed-in person. A declared screen's viewer (`screen:<name>`)
 *   is not a person, so it is dropped and the device's owner decides instead.
 *
 * @param {object} deps
 * @param {{execute: Function}} deps.resolvePlaybackSettings
 * @param {{execute: Function}} deps.recordPlaybackChoice
 * @param {{execute: Function}} [deps.decideQualityStep] - absent: no /step route
 * @param {(req) => ({participant_id?: string}|null|Promise<...>)} [deps.viewerForRequest]
 */
export function createPlaybackSettingsRouter({ resolvePlaybackSettings, recordPlaybackChoice, decideQualityStep = null, viewerForRequest = () => null, logger = null }) {
  const router = express.Router();

  const who = async (req) => {
    // A scoped caller has a verified storage owner. A LAN device hint must
    // never supply someone else's preferences or change the write target.
    if (req.intakeSubject) return { participantId: req.intakeSubject.storageKey, deviceId: null };
    const deviceId = req.isLocal === true && req.deviceIdSource === 'header' && typeof req.deviceId === 'string' ? req.deviceId : null;
    const participant = (await viewerForRequest(req))?.participant_id ?? null;
    const participantId = typeof participant === 'string' && !participant.startsWith('screen:') ? participant : null;
    return { deviceId, participantId };
  };

  /** The answer without the person it was resolved for. */
  const withoutPerson = (result) => {
    if (!result?.context || typeof result.context !== 'object') return result;
    const { personId: _personId, ...context } = result.context;
    return { ...result, context };
  };

  router.get('/', asyncHandler(async (req, res) => {
    const { contentId, intent, network, listId } = req.query;
    if (typeof contentId !== 'string' || !contentId) return res.status(400).json({ error: 'contentId is required' });
    const one = (v) => (typeof v === 'string' && v ? v : null);
    res.json(withoutPerson(await resolvePlaybackSettings.execute({
      contentId, intent: one(intent), network: one(network), listId: one(listId), ...(await who(req)),
    })));
  }));

  router.post('/choice', asyncHandler(async (req, res) => {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const { contentId, intent = null, listId = null, scope, choice } = body;
    if (!contentId || !choice) return res.status(400).json({ error: 'contentId and choice are required' });
    const result = await recordPlaybackChoice.execute({
      contentId, intent, listId, ...(scope != null ? { scope } : {}), choice, ...(await who(req)),
    });
    logger?.debug?.('playback.settings.choice.response', { contentId, saved: result?.saved, reason: result?.reason ?? null });
    res.json(withoutPerson(result));
  }));

  if (decideQualityStep) {
    router.post('/step', asyncHandler(async (req, res) => {
      const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
      const { contentId, autoAdjust = null, resolved = null, current, evidence, steps = [] } = body;
      const { deviceId } = await who(req);
      res.json(await decideQualityStep.execute({ contentId, autoAdjust, resolved, current, evidence, steps, deviceId }));
    }));
  }

  return router;
}

export default createPlaybackSettingsRouter;
