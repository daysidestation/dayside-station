import { artifactKey } from '../domain/StarterCatalog.mjs';
import { isPrivateHost } from '#system/utils/privateHost.mjs';

const fail = code => Object.assign(new Error('Starter Library artifact unavailable'), { code });

/** Authority and destination come exclusively from station composition and the signed manifest. */
export function createPackArtifactSource({ origin, fetch = globalThis.fetch } = {}) {
  if (!origin) return undefined;
  let base;
  try {
    base = new URL(origin);
    if (base.protocol !== 'https:' || isPrivateHost(base.hostname) || base.username || base.password
      || base.search || base.hash) throw new Error();
    if (!base.pathname.endsWith('/')) base.pathname += '/';
  } catch {
    return async () => { throw fail('artifact_source_unconfigured'); };
  }

  return async (pack, asset) => {
    const relative = artifactKey(pack, asset);
    const url = new URL(relative, base);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) throw fail('unsafe_path');
    let response;
    try {
      response = await fetch(url.href, {
        method: 'GET', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
        headers: { Accept: asset.mime }, signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw fail('download_unavailable');
    }
    if (!response.ok || !response.body || response.redirected || (response.url && response.url !== url.href)) {
      await response.body?.cancel();
      throw fail('download_unavailable');
    }
    const length = response.headers.get('Content-Length');
    if (length !== null && (!/^\d+$/.test(length) || Number(length) !== asset.bytes)) {
      await response.body.cancel();
      throw fail('length_mismatch');
    }
    return response;
  };
}
