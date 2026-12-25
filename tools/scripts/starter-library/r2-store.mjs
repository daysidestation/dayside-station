import { sha256Bytes } from '#system/utils/sha256.mjs';
import { signRequest } from '../../../__capabilities/speech/server/adapters/polly/sigv4.mjs';

const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });

/** Repeats what may safely happen twice, because a long upload loses its connection now and then. */
export async function patiently(work, { attempts = 5, pause = wait } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try { return await work(attempt); } catch (error) {
      if (attempt === attempts || error.refused) throw error;
      await pause(1000 * 2 ** (attempt - 1));
    }
  }
}

/**
 * The few calls that a release needs of an S3 bucket. A write says what it replaces:
 * `null` for nothing, or the tag that the last read gave. It answers false if somebody
 * else was first. Any other trouble is an error, because the write may have happened.
 * Reads and deletions are repeated here. Only the caller knows whether a write may be.
 */
export function createR2Store({ endpoint, bucket, accessKeyId, secretAccessKey, fetch = globalThis.fetch, now = () => new Date(), pause }) {
  const call = (method, key, { body, headers = {} } = {}) => {
    const url = new URL('/' + bucket + '/' + key, endpoint).href;
    const signed = signRequest({ method, url, body, headers: { ...headers, 'x-amz-content-sha256': sha256Bytes(body ?? '') } },
      { accessKeyId, secretAccessKey }, { region: 'auto', service: 's3', now: now() });
    delete signed.host;
    return fetch(url, { method, headers: signed, body, redirect: 'error', signal: AbortSignal.timeout(600_000) });
  };
  const trouble = async (method, response) => {
    await response.body?.cancel();
    const refused = response.status < 500 && response.status !== 429;
    throw Object.assign(new Error('The bucket answered ' + response.status + ' to ' + method), { refused });
  };
  return {
    get: key => patiently(async () => {
      const response = await call('GET', key);
      if (response.status === 200) return { bytes: Buffer.from(await response.arrayBuffer()), tag: response.headers.get('etag') };
      if (response.status !== 404) await trouble('GET', response);
      await response.body?.cancel();
      return null;
    }, { pause }),
    async put(key, body, replaces) {
      const response = await call('PUT', key, { body, headers: replaces === null ? { 'if-none-match': '*' } : { 'if-match': replaces } });
      if (response.status !== 200 && response.status !== 412) await trouble('PUT', response);
      await response.body?.cancel();
      return response.status === 200;
    },
    delete: key => patiently(async () => {
      const response = await call('DELETE', key);
      if (!response.ok) await trouble('DELETE', response);
      await response.body?.cancel();
    }, { pause }),
  };
}
