import axios from 'axios';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createPortalInputLock } from '../../5_composition/modules/supervision.mjs';

const fixture = new URL('../../../../_extensions/daylight-android/capabilities/lockdown/payload/src/test/resources/ordered-lockdown.json', import.meta.url);
const commands = JSON.parse(readFileSync(fixture, 'utf8'));

it('round trips ordered stop and release on the Dayside Station Android wire', async () => {
  const received = [];
  function receive(method, url, body, headers) {
    const row = commands[received.length];
    expect(method).toBe('POST');
    expect(new URL(url).pathname).toBe('/lockdown/input');
    expect(headers['X-Daylight-Token']).toBe('fixture');
    received.push(JSON.parse(body));
    expect(received.at(-1)).toEqual(row.request);
    return JSON.stringify(row.daylight);
  }
  const actuator = createPortalInputLock({
    deviceId: 'portal',
    configService: {
      getDeviceConfig: () => ({ content_control: { provider: 'daylight-android', host: 'portal.invalid', auth_ref: 'android' } }),
      getHouseholdAuth: ref => ref === 'android' ? { portal: { token: 'fixture' } } : null,
    },
    httpClient: axios.create({ adapter: async config => ({
      status: 200, data: receive(config.method.toUpperCase(), config.url, config.data, config.headers),
    }) }),
    logger: {},
  });
  for (const { action, request } of commands) {
    expect(await actuator[action]({ commandRevision: request.revision })).toEqual({
      ok: true, blocked: request.locked, commandRevision: request.revision,
    });
  }
  expect(received).toHaveLength(commands.length);
});
