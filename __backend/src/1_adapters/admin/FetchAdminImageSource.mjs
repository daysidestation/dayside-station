import { IAdminImageSource } from '#apps/admin/ports/IAdminImageSource.mjs';
import { openPublicUrl, readCapped } from '#system/http/publicUrl.mjs';

/**
 * Downloads a picture from an address an administrator typed. Only public
 * addresses are asked (each redirect checked), for a limited time and size.
 */
export class FetchAdminImageSource extends IAdminImageSource {
  #timeoutMs;
  #maxBytes;

  constructor({ timeoutMs = 10_000, maxBytes = 5 * 1024 * 1024 } = {}) {
    super();
    this.#timeoutMs = timeoutMs;
    this.#maxBytes = maxBytes;
  }

  async download(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.#timeoutMs);
    let result = { ok: false, status: null, contentType: null, buffer: null };
    try {
      const { response } = await openPublicUrl(url, { signal: controller.signal });
      result = {
        ...result,
        ok: response.ok,
        status: response.status,
        contentType: response.headers.get('content-type'),
      };
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        return result;
      }
      return { ...result, buffer: await readCapped(response, this.#maxBytes, controller) };
    } catch (error) {
      if (/exceeded maxBytes/.test(error.message)) return { ...result, tooLarge: true };
      // Refused address, no answer, or a broken transfer: the source is unusable.
      return { ...result, ok: false };
    } finally {
      clearTimeout(timer);
    }
  }
}
