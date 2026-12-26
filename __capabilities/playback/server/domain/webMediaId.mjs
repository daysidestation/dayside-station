/** `url:<address>`: any web address as a content id. Written plainly, or as the token `webMediaId` makes, which is safe in a path. */
import { decodeStreamUrl, encodeStreamUrl } from './streamUrlCodec.mjs';

const ADDRESS_MAX = 2048;

export const webMediaId = (address) => `url:${encodeStreamUrl(address)}`;

/** The address in a `url:` id, or null. */
export function webMediaAddress(id) {
  const address = decodeStreamUrl(String(id ?? '').trim().replace(/^url:/, ''));
  try {
    const url = new URL(address);
    return /^https?:$/.test(url.protocol) && address.length <= ADDRESS_MAX ? address : null;
  } catch { return null; }
}
