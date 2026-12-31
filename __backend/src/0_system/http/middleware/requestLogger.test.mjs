import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { requestLoggerMiddleware } from './requestLogger.mjs';

it('keeps fingerprint intent identifiers out of response logs', () => {
  const logger = { warn: vi.fn() };
  const res = Object.assign(new EventEmitter(), { statusCode: 404, writableEnded: true });
  const id = 'review_' + 'a'.repeat(48);
  requestLoggerMiddleware({ logger })({ method: 'GET', headers: {}, originalUrl: '/api/v1/economy/market/intents/' + id }, res, () => {});
  res.emit('finish');
  expect(logger.warn).toHaveBeenCalledWith('http.response', expect.objectContaining({ path: '/api/v1/economy/market/intents/:id' }));
});
