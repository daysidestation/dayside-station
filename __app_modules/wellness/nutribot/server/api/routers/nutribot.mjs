/**
 * NutriBot API Router
 * @module nutribot/router
 *
 * Express router for NutriBot endpoints.
 * Provides Telegram webhook and direct API access.
 */

import { recordEmbeddedAuthority } from '#system/http/embeddedAuthority.mjs';
import { fixedHttpRefusal } from '#system/http/fixedHttpRefusal.mjs';
import express, { Router } from 'express';
import { nutribotReportHandler } from "../handlers/report.mjs";
import { nutribotReportImgHandler } from "../handlers/reportImg.mjs";
import { directUPCHandler, directImageHandler, directTextHandler } from "../handlers/directInput.mjs";
import { directInputGuard, DIRECT_INPUT_MAX_BYTES } from "../handlers/directInputGuard.mjs";

import {
  quickInputRoute, quickInputPreflight, isQuickInputRequest,
} from '../../../../../../__capabilities/quick-input/server/api.mjs';

// HTTP middleware
import {
  tracingMiddleware,
  errorHandlerMiddleware,
  asyncHandler,
} from '#system/http/middleware/index.mjs';
import { webhookValidationMiddleware } from "#api/v1/middleware/messagingWebhookValidation.mjs";
import { idempotencyMiddleware } from "#api/v1/middleware/messagingWebhookIdempotency.mjs";

/**
 * Create NutriBot Express Router
 * @param {Object} nutribotApi - Semantic direct-input and report service
 * @param {Object} [options]
 * @param {Function} [options.webhookHandler] - Pre-built Telegram webhook handler
 * @param {string} [options.botId] - Telegram bot ID
 * @param {string} [options.secretToken] - X-Telegram-Bot-Api-Secret-Token for webhook auth
 * @param {{voice?: Object, text?: Object, photo?: Object}} [options.quickInput] - Quick-input endpoints by kind
 * @param {Object} [options.directInput] - Who may use the direct-input routes (NutribotDirectInput).
 *   Left out, those routes refuse every request.
 * @param {Object} [options.logger] - Logger instance
 * @returns {Router}
 */
export function createNutribotRouter(nutribotApi, options = {}) {
  const router = Router();
  const { webhookHandler, dailyReportImage, botId, secretToken, idempotencyStore, quickInput = {}, directInput = null, logger = console } = options;

  // Apply middleware
  router.use(tracingMiddleware());
  // No requestLoggerMiddleware here any more: it is mounted globally on
  // /api/v1 in app.mjs, and a second mount would log every nutribot request
  // twice into a size-capped sink.

  // Webhook endpoint using pre-built handler
  if (webhookHandler) {
    router.post(
      '/webhook',
      webhookValidationMiddleware('nutribot', { secretToken }),
      idempotencyMiddleware({ ttlMs: 300000, store: idempotencyStore }),
      webhookHandler,
    );
  } else {
    logger.info?.('nutribot.webhook.disabled', { reason: 'No webhookHandler configured' });
  }

  // Quick-input intakes (the phone app): a recording at /voice, a typed meal
  // at /text, a photo at /photo. Raw bodies; each is the shared quick-input
  // route, which guards itself (origin, device binding, daily allowance) and
  // answers its own errors, and app.mjs keeps the app-wide CORS and body
  // parsers off these paths. Contract: the nutrition reference doc.
  let quickText;
  for (const kind of ['voice', 'text', 'photo']) {
    if (!quickInput[kind]) continue;
    const route = { kind, logger, naming: { logContext: { bot: 'nutribot', kind } } };
    router.options(`/${kind}`, quickInputPreflight(route));
    const handlers = quickInputRoute(quickInput[kind], route);
    if (kind === 'text') quickText = new express.Route('/text').post(...handlers);
    else router.post(`/${kind}`, ...handlers);
  }

  // Direct input endpoints (programmatic API access): a barcode, an image
  // address, or `text` in a JSON body, a form or the query string, by GET
  // or POST. They log food and can call paid models, so each sits behind the
  // direct-input guard: no request from another web origin or site, a caller
  // that is a bound device, a signed-in user of the app, or (only where the
  // household has opened the route) anyone, and the user's daily allowance.
  // app.mjs keeps the app-wide CORS handler and body parsers off these paths,
  // so the guard's first check runs before a body is read and each route
  // brings its own small parsers.
  const handlerOpts = { logger };
  const directHandlers = {
    upc: directUPCHandler(nutribotApi, handlerOpts),
    image: directImageHandler(nutribotApi, handlerOpts),
    text: directTextHandler(nutribotApi, handlerOpts),
  };
  for (const [route, handler] of Object.entries(directHandlers)) {
    const guard = directInputGuard(directInput, { route, logger });
    if (route !== 'text' || !quickInput.text) router.options(`/${route}`, guard.preflight);
    const direct = [
      guard.before,
      express.json({ limit: DIRECT_INPUT_MAX_BYTES }),
      express.urlencoded({ limit: DIRECT_INPUT_MAX_BYTES, extended: true }),
      guard.after,
      asyncHandler(handler),
    ];
    const path = `/${route}`;
    // Express otherwise runs the logging GET handler for HEAD requests.
    const refuse = fixedHttpRefusal(405, 'Method not allowed');
    router.head(path, refuse);
    router.get(path, ...direct);
    if (route === 'text' && quickText) {
      router.post(path, (req, res, next) => isQuickInputRequest(req, 'text')
        ? quickText.dispatch(req, res, next) : next(), ...direct);
    } else router.post(path, ...direct);
    router.all(path, refuse);
  }

  // Report endpoints
  router.get('/report', asyncHandler(nutribotReportHandler(nutribotApi, { logger })));
  router.get('/report.png', asyncHandler(nutribotReportImgHandler(dailyReportImage, { logger })));

  // Health check endpoint
  router.get('/health', (req, res) => {
    res.json({ status: 'ok', bot: 'nutribot' });
  });

  // Apply error handler
  router.use(errorHandlerMiddleware({ isWebhook: false }));

  if (webhookHandler && typeof secretToken === 'string' && secretToken.length) {
    recordEmbeddedAuthority(router, 'nutribot', ['post /webhook']);
  }
  return router;
}

export default createNutribotRouter;
