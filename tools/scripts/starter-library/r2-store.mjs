import { sha256Bytes } from '#system/utils/sha256.mjs';
import { signRequest } from '../../../__capabilities/speech/server/adapters/polly/sigv4.mjs';

/**
 * The few calls that a release needs of an S3 bucket. A write says what it replaces:
 * `null` for nothing, or the tag that the last read gave. It answers false if somebody
 * else was first. Any other trouble is an error, because the write may have happened.
 */
export function createR2Store({ endpoint, bucket, accessKeyId, secretAccessKey, fetch = globalThis.fetch, now = () => new Date() }) {
  const call = (method, key, { body, headers = {} } = {}) => {
    const url = new URL('/' + bucket + '/' + key, endpoint).href;
    const signed = signRequest({ method, url, body, headers: { ...headers, 'x-amz-content-sha256': sha256Bytes(body ?? '') } },
      { accessKeyId, secretAccessKey }, { region: 'auto', service: 's3', now: now() });
    delete signed.host;
    return fetch(url, { method, headers: signed, body, redirect: 'error', signal: AbortSignal.timeout(600_000) });
  };
  const trouble = async (method, response) => {
    await response.body?.cancel();
    throw new Error('The bucket answered ' + response.status + ' to ' + method);
  };
  return {
    async get(key) {
      const response = await call('GET', key);
      if (response.status === 200) return { bytes: Buffer.from(await response.arrayBuffer()), tag: response.headers.get('etag') };
      if (response.status !== 404) await trouble('GET', response);
      await response.body?.cancel();
      return null;
    },
    async put(key, body, replaces) {
      const response = await call('PUT', key, { body, headers: replaces === null ? { 'if-none-match': '*' } : { 'if-match': replaces } });
      if (response.status !== 200 && response.status !== 412) await trouble('PUT', response);
      await response.body?.cancel();
      return response.status === 200;
    },
    async delete(key) {
      const response = await call('DELETE', key);
      if (!response.ok) await trouble('DELETE', response);
      await response.body?.cancel();
    },
  };
}
