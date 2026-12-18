/**
 * Home Dashboard Router (v1)
 * @module api/v1/routers/home-dashboard
 *
 * Thin Express router for the unified home-dashboard endpoints.
 * Delegates all behaviour to explicitly injected application use cases.
 */

import { Router } from 'express';

import { asyncHandler } from '#system/http/middleware/index.mjs';
import {
  homeDashboardConfigHandler,
  homeDashboardStateHandler,
  homeDashboardHistoryHandler,
  homeDashboardToggleHandler,
  homeDashboardSceneHandler,
  homeDashboardEntitiesHandler,
  homeDashboardTimelineHandler,
  homeDashboardEntityHistoryHandler,
} from '#api/v1/handlers/home-dashboard/index.mjs';

/**
 * Create the home-dashboard Express router.
 *
 * @param {Object} deps
 * @param {Object} deps.operations - Dashboard application use cases
 * @param {Object} [deps.logger] - Logger
 * @returns {import('express').Router}
 */
export function createHomeDashboardRouter({ operations, projectionFor, commandFor } = {}) {
  if (!operations) {
    throw new Error('createHomeDashboardRouter: operations required');
  }

  const router = Router();
  const commandAccess = (req, res, next) => {
    if (!commandFor) return next();
    req.runHomeCommand = commandFor(req);
    if (!req.runHomeCommand) return res.sendStatus(403);
    return next();
  };
  if (projectionFor) router.use((req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method)) return next();
    res.set('Cache-Control', 'private, no-store');
    req.homeProjection = projectionFor(req);
    if (!req.homeProjection) return res.sendStatus(403);
    return next();
  });

  router.get('/config', asyncHandler(homeDashboardConfigHandler({ operation: operations.getConfig })));
  router.get('/state', asyncHandler(homeDashboardStateHandler({ operation: operations.getState })));
  router.get('/history', asyncHandler(homeDashboardHistoryHandler({ operation: operations.getHistory })));
  router.post('/toggle', commandAccess, asyncHandler(homeDashboardToggleHandler({ operation: operations.toggleEntity })));
  router.get('/entities', asyncHandler(homeDashboardEntitiesHandler({ operation: operations.getEntities })));
  router.get('/entities/:entityId/history', asyncHandler(homeDashboardEntityHistoryHandler({ operation: operations.getEntityHistory })));
  router.get('/timeline', asyncHandler(homeDashboardTimelineHandler({ operation: operations.getTimeline })));
  router.post('/scene/:sceneId', commandAccess, asyncHandler(homeDashboardSceneHandler({ operation: operations.activateScene })));

  return router;
}

export default createHomeDashboardRouter;
