import { expect, it, vi } from 'vitest';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createShareRouter } from './server/api/share.mjs';
import { ShareRouter } from './server/application/ShareRouter.mjs';
import { ShareGateway } from './server/application/ShareGateway.mjs';
import { sharePolicy } from './server/domain/sharePolicy.mjs';

const path = '/api/v1/share/preview';
const logger = { debug() {}, info() {}, warn() {}, error() {} };

it('describes a shared link only for a caller holding the matching household grant', async () => {
  const handler = { kind: 'media', matches: url => url.startsWith('https://video.example/'), accept: vi.fn(),
    preview: vi.fn(async () => ({ kind: 'video', provider: 'example', title: 'Garden tour', channel: 'Example', thumbnail: null, durationSec: 90 })) };
  const gateway = new ShareGateway({ destinations: [], labels: {}, fallback: null, logger });
  const policy = sharePolicy({ default_target: 'den-tv', targets: { 'den-tv': { label: 'Den' } } });
  const endpoint = (_req, res) => res.sendStatus(500);
  const { as, grant, valid, state } = await routerFixture({ owner: '__app_modules/household/share', count: 3, json: false,
    owned: row => row.operation.endsWith(' ' + path),
    mount: app => app.use('/api/v1/share', createShareRouter({ policy, logger, endpoints: { default: endpoint, byTarget: new Map() },
      router: new ShareRouter({ handlers: [handler], gateway, logger }) })) });
  const member = as('member');
  const link = { url: 'https://video.example/a' };
  await as(null).post(path).send(link).expect(401);
  await member.post(path).send(link).expect(403);
  await member.get(path).query(link).expect(403);
  expect(handler.preview).not.toHaveBeenCalled();
  grant('share.read');
  valid('get', path, await member.get(path).query(link).expect(200));
  await member.head(path).query(link).expect(200);
  // Reading never implies the posted form.
  await member.post(path).send(link).expect(403);
  grant('share.write');
  expect(valid('post', path, await member.post(path).send(link).expect(200)).title).toBe('Garden tour');
  valid('post', path, await member.post(path).send({ text: '1' }).expect(200));
  valid('post', path, await member.post(path).send({}).expect(400));
  valid('post', path, await member.post(path).type('text').send('x').expect(415));
  state.current = false;
  await member.post(path).send(link).expect(403);
  expect(handler.accept).not.toHaveBeenCalled();
});
