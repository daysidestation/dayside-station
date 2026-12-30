import express from 'express';
import { splatPath } from '#api/utils/wildcard.mjs';
import { sendLocalFileResource } from '#system/http/streamFile.mjs';
import { rolesAllow } from '#shared/contracts/rolePermissions.mjs';

const STATUS = { definition_not_found: 404, experience_not_found: 404, session_not_found: 404, revision_conflict: 409, idempotency_conflict: 409, session_terminal: 409, authorization_denied: 403, journal_corrupt: 500, invalid_contract: 400, invalid_definition: 422, invalid_session_setup: 422, experience_manifest_invalid: 422, surface_required: 422, surface_incompatible: 422, authority_incompatible: 422, rule_rejected: 422, illegal_command: 422, invalid_wager: 422, buzzers_not_ready: 422, invalid_buzzer_report: 422, no_selection_candidates: 422, verifier_required: 422 };

export function authenticatedGamingViewer(req) {
  const roles = new Set([...(req.roles || []), ...(req.user?.roles || [])].map(String));
  const participantId = req.user?.sub ? String(req.user.sub) : null;
  // A paired screen that may host. It reached this route by the reviewed list alone.
  if (!req.user && req.screen?.shared === true) return { role: 'host', participant_id: null };
  if (rolesAllow(roles, 'games.host')) {
    return { role: 'host', participant_id: participantId };
  }
  return participantId ? { role: 'participant', participant_id: participantId } : {};
}

export function sessionCreationError(body) {
  const reserved = ['sessionId', 'session_id', 'creationKey', 'creation_key', 'pinnedArtifacts', 'pinned_artifacts',
    'participantEvidence', 'participant_evidence', 'executionMetadata', 'execution_metadata'];
  if (reserved.some(key => Object.hasOwn(body, key)) || Object.hasOwn(body.setup || {}, '_reserved_creation')) {
    return 'reserved_creation_fields';
  }
  if (typeof body.definition_id !== 'string') return 'definition_id_required';
  return null;
}

function requireViewer(req) {
  const viewer = authenticatedGamingViewer(req);
  if (!viewer.role) throw Object.assign(new Error('Gaming authentication is required'), { code: 'authentication_required', status: 401 });
  return viewer;
}

function requireHost(req) {
  const viewer = requireViewer(req);
  if (viewer.role !== 'host') throw Object.assign(new Error('Gaming host authority is required'), { code: 'authorization_denied', status: 403 });
  return viewer;
}

/**
 * `ruleErrors`: the error codes rule modules declare for themselves (see
 * ruleModuleErrors), `{ <code>: { status, refusal?, ruleset } }`. A declared start
 * refusal is logged as `gaming.start.refused` with the session's experience id.
 */
export function createGamingRouter({ authorizeGamingSessionCreation, hostScreens = () => [], gamingApplication, gamingDiagnostics = null, gamingSessionRestarts = null, gamingMediaService = null, broadcastEvent = null, logger = null, sendFileResource = sendLocalFileResource, ruleErrors = {} }) {
  if (!gamingApplication) throw new Error('createGamingRouter: gamingApplication required');
  if (typeof authorizeGamingSessionCreation !== 'function') throw new Error('createGamingRouter: authorizeGamingSessionCreation required');
  const router = express.Router();
  const applicationFor = (sessionId) => {
    if (!String(sessionId).startsWith('diagnostic:')) return gamingApplication;
    if (!gamingDiagnostics) throw Object.assign(new Error('Gaming diagnostics are unavailable'), { code: 'session_not_found' });
    return gamingDiagnostics;
  };
  const diagnostics = () => {
    if (!gamingDiagnostics) throw Object.assign(new Error('Gaming diagnostics are unavailable'), { code: 'session_not_found' });
    return gamingDiagnostics;
  };
  const broadcastSessionUpdate = (result) => broadcastEvent?.({
    source: 'gaming-authority', topic: 'gaming', kind: 'session-updated',
    sessionId: result.header.session_id, rulesetId: result.header.ruleset.id,
    revision: result.header.revision, ts: Date.now(),
  });
  // Best effort: the refusal is logged even when the session cannot be read.
  const experienceOf = async (req) => {
    const sessionId = req.params?.sessionId;
    if (!sessionId) return null;
    try { return (await applicationFor(sessionId).inspectSession(sessionId, authenticatedGamingViewer(req)))?.header?.experience?.id ?? null; }
    catch { return null; }
  };
  const declaredError = (code) => (code && Object.hasOwn(ruleErrors, code) ? ruleErrors[code] : null);
  const handle = (operation) => async (req, res) => {
    try { await operation(req, res); }
    catch (error) {
      const declared = declaredError(error.code);
      const status = Number(error.status) || STATUS[error.code] || Number(declared?.status) || 500;
      const fields = { code: error.code || 'internal_error', status, message: error.message };
      const level = status >= 500 ? 'error' : 'warn';
      if (declared?.refusal === 'start') logger?.[level]?.('gaming.start.refused', { experienceId: await experienceOf(req), ruleset: declared.ruleset, ...fields });
      else logger?.[level]?.('gaming.api.error', fields);
      res.status(status).json({ error: error.code || 'internal_error', message: status >= 500 ? 'Gaming request failed' : error.message, ...(error.details ? { details: error.details } : {}) });
    }
  };

  router.get('/definitions/:definitionId', handle(async (req, res) => { requireHost(req); return res.json(await gamingApplication.getDefinition(req.params.definitionId)); }));
  router.get('/launch/:definitionId', handle(async (req, res) => { requireViewer(req); return res.json(await gamingApplication.getLaunchDescriptor(req.params.definitionId, { surfaceId: req.query.surface || null, authorityMode: req.query.authority || null })); }));
  router.get('/catalog', handle((req, res) => { requireViewer(req); return res.json({ experiences: gamingApplication.listExperienceCatalog(req.query.surface || null) }); }));
  router.get('/experiences', handle((req, res) => { requireViewer(req); return res.json({ experiences: gamingApplication.listExperienceManifests() }); }));
  router.get('/experiences/:experienceId/manifest', handle((req, res) => { requireViewer(req); return res.json(gamingApplication.getExperienceManifest(req.params.experienceId)); }));
  // Display the shared catalog without hydrating household members or conferring host authority.
  router.get('/environments/party-games/catalog', handle((req, res, next) => {
    if (req.screen?.appId !== 'party-games') { requireHost(req); return res.json({ entries: gamingApplication.listPartyGamesCatalog() }); }
    const entries = gamingApplication.listPartyGamesCatalog().filter(row => row.valid)
      .map(({ id, title, definition_id, experience_id, content_id }) =>
        ({ id, title, definition_id, experience_id, content_id, valid: true }));
    return res.json({ entries });
  }));
  router.get('/environments/party-games/profile', handle((req, res) => {
    if (req.screen?.appId === 'party-games') return res.json({ teams: [], members: [] });
    requireHost(req);
    if (req.query.view === 'screens') {
      // A trusted network host can have games.host without a person session.
      // A shared station's room-only host grant cannot list other screens.
      return res.json({ screens: req.screen?.shared && !req.user ? [] : hostScreens() });
    }
    return res.json(gamingApplication.getEnvironmentProfile());
  }));

  router.get('/experiences/:experienceId/content', handle((req, res) => { requireHost(req); return res.json({ content: gamingApplication.listContent(req.params.experienceId) }); }));
  router.get('/experiences/:experienceId/content/:contentId', handle((req, res) => { requireHost(req); return res.json(gamingApplication.getContent(req.params.experienceId, req.params.contentId)); }));

  router.post('/sessions', handle(async (req, res) => {
    const body = req.body || {};
    const viewer = requireViewer(req);
    const error = sessionCreationError(body);
    if (error) return res.status(400).json({ error });
    const participants = body.participants || [];
    const seats = body.seats || [];
    authorizeGamingSessionCreation({ viewer, participants, seats });
    res.status(201).json(await gamingApplication.createSession({
      definitionId: body.definition_id, surfaceId: body.surface_id, participants, seats, setup: body.setup || {}, seed: body.seed, viewer,
    }));
  }));
  router.get('/diagnostics/sessions', handle((req, res) => res.json({ sessions: gamingDiagnostics?.listSessions(requireHost(req)) || [] })));
  router.post('/diagnostics/sessions', handle(async (req, res) => {
    const diagnosticApplication = diagnostics();
    const body = req.body || {};
    if (typeof body.definition_id !== 'string') return res.status(400).json({ error: 'definition_id_required' });
    const result = await diagnosticApplication.createSession({
      definitionId: body.definition_id,
      surfaceId: body.surface_id || 'party-games',
      participants: body.participants || [],
      seats: body.seats || [],
      setup: body.setup || {},
      seed: body.seed,
      viewer: requireHost(req),
    });
    return res.status(201).json(result);
  }));
  router.get('/diagnostics/sessions/:sessionId', handle((req, res) => res.json(diagnostics().inspect(req.params.sessionId, requireHost(req)))));
  router.post('/diagnostics/sessions/:sessionId/advance', handle((req, res) => {
    const result = diagnostics().advance(req.params.sessionId, { command: req.body?.command, actorId: req.body?.actor_id || 'host' }, requireHost(req));
    broadcastSessionUpdate(result);
    return res.json(result);
  }));
  router.patch('/diagnostics/sessions/:sessionId/state', handle((req, res) => {
    const result = diagnostics().overrideState(req.params.sessionId, req.body?.patch, requireHost(req));
    broadcastSessionUpdate(result);
    return res.json(result);
  }));
  router.delete('/diagnostics/sessions/:sessionId', handle((req, res) => res.json(diagnostics().deleteSession(req.params.sessionId, requireHost(req)))));

  router.get('/sessions/:sessionId', handle(async (req, res) => {
    const sessionId = req.params.sessionId;
    const session = await applicationFor(sessionId).resumeSession(sessionId, requireViewer(req));
    const replacementSessionId = await gamingSessionRestarts?.replacementFor(sessionId);
    return res.json({ ...session, ...(replacementSessionId ? { replacementSessionId } : {}) });
  }));
  router.post('/sessions/:sessionId/commands', handle(async (req, res) => {
    if (!req.body?.command_id) return res.status(400).json({ error: 'command_envelope_required' });
    const result = await applicationFor(req.params.sessionId).dispatch(req.params.sessionId, req.body, requireViewer(req));
    broadcastSessionUpdate(result);
    res.json(result);
  }));
  router.post('/sessions/:sessionId/restart', handle(async (req, res) => {
    const viewer = requireHost(req);
    const sessionId = req.params.sessionId;
    const application = applicationFor(sessionId);
    if (!gamingSessionRestarts) throw new Error('Gaming session restart service is required');
    const result = await gamingSessionRestarts.restart(sessionId, application, viewer);
    broadcastEvent?.({ topic: 'gaming', kind: 'session-restarted', sessionId, replacementSessionId: result.header.session_id });
    return res.status(201).json(result);
  }));
  router.post('/sessions/:sessionId/close', handle(async (req, res) => { const viewer = requireHost(req); return res.json(await applicationFor(req.params.sessionId).closeSession(req.params.sessionId, req.body || {}, viewer)); }));
  router.get('/sessions/:sessionId/effects', handle(async (req, res) => { requireHost(req); return res.json({ effects: await applicationFor(req.params.sessionId).listEffects(req.params.sessionId) }); }));
  router.get('/sessions/:sessionId/drawing-checkpoint', handle(async (req, res) => res.json(await applicationFor(req.params.sessionId).getDrawingCheckpoint(req.params.sessionId, requireViewer(req)))));
  router.put('/sessions/:sessionId/drawing-checkpoint', handle(async (req, res) => res.json(await applicationFor(req.params.sessionId).putDrawingCheckpoint(req.params.sessionId, { strokes: req.body?.strokes }, requireViewer(req)))));
  router.delete('/sessions/:sessionId/drawing-checkpoint', handle(async (req, res) => res.json(await applicationFor(req.params.sessionId).deleteDrawingCheckpoint(req.params.sessionId, requireViewer(req)))));
  router.post('/sessions/:sessionId/host-packet/print', handle(async (req, res) => { requireHost(req); return res.json(await applicationFor(req.params.sessionId).printHostPacket(req.params.sessionId, { explicit: true })); }));

  router.get('/media/*splat', handle((req, res) => {
    requireViewer(req);
    const result = gamingMediaService?.getPartyMedia(splatPath(req)) || { kind: 'unavailable' };
    if (result.kind === 'unavailable') return res.status(404).json({ error: 'media_not_configured' });
    if (result.kind === 'not_found') return res.status(404).json({ error: 'media_not_found' });
    return sendFileResource(req, res, result.value.resource, (error) => { if (error && !res.headersSent) res.status(404).json({ error: 'media_not_found' }); });
  }));

  router.get('/assets/:packId', handle((req, res) => {
    requireViewer(req);
    const result = gamingMediaService?.getCatalog(req.params.packId) || { kind: 'unavailable' };
    if (result.kind === 'unavailable') return res.status(404).json({ error: 'asset_catalog_unavailable' });
    if (result.kind === 'not_found') return res.status(404).json({ error: 'asset_pack_not_found' });
    const assets = Object.fromEntries(Object.entries(result.value.assets).map(([id, asset]) => [id, { ...asset, image_url: `/api/v1/gaming/assets/${encodeURIComponent(req.params.packId)}/${encodeURIComponent(id)}/image` }]));
    res.json({ schema_version: result.value.schemaVersion, pack: result.value.pack, assets });
  }));
  router.get('/assets/:packId/:assetId/image', handle((req, res) => {
    requireViewer(req);
    const result = gamingMediaService?.getAssetImage(req.params.packId, req.params.assetId) || { kind: 'unavailable' };
    if (result.kind === 'unavailable') return res.status(404).json({ error: 'asset_catalog_unavailable' });
    if (result.kind === 'not_found') return res.status(404).json({ error: 'asset_not_found' });
    const etag = `"${result.value.contentHash}"`; res.set({ ETag: etag, 'Cache-Control': 'private, max-age=31536000, immutable' });
    if (req.headers?.['if-none-match'] === etag) return res.status(304).end();
    res.type('png'); return sendFileResource(req, res, result.value.resource);
  }));
  return router;
}

export default createGamingRouter;
