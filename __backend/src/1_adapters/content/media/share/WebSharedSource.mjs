/**
 * WebSharedSource — any other web address (ISharedMediaSource), asked after every site that has its own source.
 *
 * It takes every address, so taking one says nothing: `holds` says whether there is something to play.
 * An address with nothing stays what it was, a link to keep as a note.
 *
 * Reference: __docs/reference/core/share.md
 */
import { ISharedMediaSource } from "../../../../../../__app_modules/media/media-library/server/application/share/ports/ISharedMediaSource.mjs";
import { webMediaAddress, webMediaId } from '../../../../../../__capabilities/playback/server/domain/webMediaId.mjs';
import { ANY_PUBLIC_HOST } from './ShareImageRelay.mjs';

export const WEB_PROVIDER = 'web';

export class WebSharedSource extends ISharedMediaSource {
  get label() { return 'Web video'; }
  get imageHosts() { return [ANY_PUBLIC_HOST]; }

  #lookup; #content;

  /**
   * @param {object} deps
   * @param {{ find(url: string): Promise<object|null>, cover(url: string): Promise<object>, site(url: string): Promise<object> }} deps.lookup
   * @param {{ remember(address: string, details: object): void }} deps.content - the `url:` content source
   */
  constructor({ lookup, content }) {
    super();
    if (!lookup?.find || !content?.remember) throw new Error('WebSharedSource requires lookup and content');
    this.#lookup = lookup;
    this.#content = content;
  }

  recognize(url) {
    const address = /^https?:/i.test(String(url ?? '')) ? webMediaAddress(url) : null;
    return address ? { provider: WEB_PROVIDER, sourceId: webMediaId(address) } : null;
  }

  async holds(sourceId) {
    return (await this.#lookup.find(webMediaAddress(sourceId)))?.kind === 'media';
  }

  async choices(sourceId) {
    const found = await this.#lookup.find(webMediaAddress(sourceId));
    return found?.kind === 'several' ? { title: found.title, choices: found.choices } : null;
  }

  site(page) { return this.#lookup.site(page); }

  async preview(sourceId) {
    const address = webMediaAddress(sourceId);
    const found = await this.#lookup.find(address);
    if (found?.kind !== 'media') return null;
    const { cover, settled } = await this.#lookup.cover(address);
    return { title: found.title, guess: found.guess, channel: found.author, thumbnail: cover, durationSec: found.durationSec, ...(!settled && { more: true }) };
  }

  remember(sourceId, details) { this.#content.remember(webMediaAddress(sourceId), details); }

  /** Nothing is fetched: the use case then plays the address as it is. */
  async fetch(sourceId) {
    return await this.holds(sourceId)
      ? { kind: 'failed', error: 'plays from the web', reason: 'error' }
      : { kind: 'failed', error: 'nothing to play at this address', reason: 'unavailable' };
  }

  streamContentId(sourceId) { return sourceId; }
  contentIdFor(sourceId) { return sourceId; }
}

export default WebSharedSource;
