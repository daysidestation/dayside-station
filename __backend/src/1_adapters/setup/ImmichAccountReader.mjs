import { readServiceJson, rejected, serviceOrigin } from './serviceRequest.mjs';

/** Proves an Immich key by reading the account it belongs to. A public ping proves nothing. */
export class ImmichAccountReader {
  constructor({ fetch = globalThis.fetch, timeout = 5000 } = {}) { Object.assign(this, { fetch, timeout }); }

  async verify({ url, credential }) {
    const origin = serviceOrigin(url);
    const account = await readServiceJson(`${origin}/api/users/me`, {
      name: 'Immich', headers: { 'x-api-key': credential }, fetch: this.fetch, signal: AbortSignal.timeout(this.timeout),
    });
    if (![account?.id, account?.email].every(value => typeof value === 'string' && value.trim())) throw rejected('Immich', 'url');
    return { url: origin };
  }
}
