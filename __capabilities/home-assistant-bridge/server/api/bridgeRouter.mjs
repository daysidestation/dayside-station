/**
 * The one router the route table mounts at /api/v1/home-assistant: the
 * HA-facing router first, then the admin router (see the "Mounting" note in
 * homeAssistantRouter.mjs). Receives wired services; imports none.
 *
 * @module home-assistant-bridge/api/bridgeRouter
 */
import express from 'express';
import { createHomeAssistantRouter } from './homeAssistantRouter.mjs';
import { createHomeAssistantAdminRouter } from './adminRouter.mjs';

/**
 * @param {object} deps - the union of both routers' deps
 */
export function createHomeAssistantBridgeRouter({ bridge, pairingsFor, hub, exposure, gates, listTriggers, listSubjects, now, logger = null }) {
  const router = express.Router();
  router.use(createHomeAssistantRouter({ bridge, pairingsFor, hub, now, logger }));
  router.use(createHomeAssistantAdminRouter({ exposure, pairingsFor, hub, bridge, gates, listTriggers, listSubjects, now, logger }));
  return router;
}
export default createHomeAssistantBridgeRouter;
