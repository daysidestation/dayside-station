import { expect, it, vi } from 'vitest';
import { AccessWarnings } from './AccessWarnings.mjs';

const refusal = { effect: 'refuse', route: 'GET /api/v1/things/:id', permission: 'things.read', reason: 'sign_in_required',
  needs: ['device', 'account'], caller: 'nobody signed in', roles: null, device: 'fleet:den', app: 'tv' };

function setup(options) {
  const logger = { warn: vi.fn(), info: vi.fn() };
  let now = 0;
  return { logger, warnings: new AccessWarnings({ logger, clock: () => ++now, ...options }) };
}

it('logs the first of a kind at once and counts the rest', () => {
  const { logger, warnings } = setup();
  for (let i = 0; i < 5; i += 1) warnings.record(refusal);
  expect(logger.warn.mock.calls).toEqual([['iam.warning.would_refuse', expect.objectContaining({
    route: 'GET /api/v1/things/:id', needs: 'account or device', device: 'fleet:den', count: 1 })]]);
  warnings.summarize();
  expect(logger.warn).toHaveBeenLastCalledWith('iam.warning.repeated', expect.objectContaining({ count: 4, total: 5 }));
  logger.warn.mockClear();
  warnings.summarize();
  expect(logger.warn).not.toHaveBeenCalled();
  expect(warnings.list()).toEqual([expect.objectContaining({ count: 5, firstAt: 1 })]);
});

it('reports that it looked even when nothing would be refused', () => {
  const { logger, warnings } = setup();
  warnings.record({ effect: 'allow' });
  warnings.record({ effect: 'unchecked' });
  warnings.record({ effect: 'failed' });
  warnings.summarize();
  expect(logger.warn).not.toHaveBeenCalled();
  expect(logger.info).toHaveBeenCalledWith('iam.warning.summary',
    { checked: 3, wouldRefuse: 0, unchecked: 1, failed: 1, kinds: 0, listIsFull: false });
});

it('drops labels that could carry anything else, and says when its list is full', () => {
  const { logger, warnings } = setup({ limit: 1 });
  warnings.record({ ...refusal, device: 'Bearer abc.def', app: 'x'.repeat(200), roles: ['owner', 'a b'] });
  warnings.record({ ...refusal, permission: 'other.read' });
  expect(logger.warn).toHaveBeenCalledTimes(1);
  expect(logger.warn.mock.calls[0][1]).toMatchObject({ device: null, app: null, roles: 'owner' });
  warnings.summarize();
  expect(logger.info.mock.calls[0][1]).toMatchObject({ wouldRefuse: 2, kinds: 1, listIsFull: true });
});
