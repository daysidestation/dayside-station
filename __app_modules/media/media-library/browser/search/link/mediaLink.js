import { knownSite } from '../../../../../household/share/chromium/share/known-sites.js';
import { formatLength, linkCandidate, linkDestinations, previewCard } from './linkCandidate.js';
import { recallLink, recallScreens, rememberLink, rememberScreens } from './linkMemory.js';
import { inDispatch, keepPlay, pageHtml, pagePosition, takeOverAt } from './sharedPage.js';
import { isReadFormat } from '@shared-contracts/media/reading.mjs';
import { libraryWall, wallItems } from '@shared-contracts/media/selfHosted.mjs';
import { DaysideAPI } from '@/lib/api.mjs';
import { uuid } from '../../peek/RemoteSessionController.js';
import { readingOf } from '../../lib/reading.js';
import { ITEM_VERBS, verbsOf } from '../../shared/itemVerbs.js';
import { buildDispatchUrl } from '../../cast/dispatchUrl.js';
import { describeShare, fetchShareTargets, playLinkOn } from './shareLinkApi.js';

const LATE_COVER_MS = 4000;
const WALL_MAX = 60;
const pause = ms => new Promise(done => { setTimeout(done, ms); });
const ADD = { value: 'add', label: 'Add to queue' };
const DONE = { play: 'Sent to', playNext: 'Queued next on', add: 'Queued on' };

const besides = ({ sent, tabTitle }) => ({ ...(sent && { sent }), ...(tabTitle && { tabTitle }) });
const playable = answer => Boolean(previewCard(answer) || answer?.contentId || (answer?.kind === 'playlist' && !answer.failure));

/** The photos in view on a library's page, to choose one from. Null when the page cannot be read or shows none. */
async function wallOf(url) {
  const html = await pageHtml(url);
  if (!html) return null;
  const images = [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('img')].map(image => ({ src: image.getAttribute('src') ?? '', alt: image.alt }));
  const choices = wallItems(url, images.map(({ src }) => src)).slice(0, WALL_MAX).map(({ item, url: address }) => ({
    url: address, title: images.find(({ src }) => src.includes(item))?.alt || 'Photo', cover: `/api/v1/proxy/immich/assets/${item}/thumbnail`,
  }));
  return choices.length ? { title: 'Which photo?', wall: true, choices } : null;
}

/** Opens a document on a screen that is no share target, such as a Mac: the way the Library's own Read does. */
async function openOn(deviceId, contentId) {
  const answer = await DaysideAPI(buildDispatchUrl({ deviceId, document: { contentId }, dispatchId: uuid(), manualRetryOnly: true })).catch(() => null);
  return { ok: Boolean(answer?.ok) };
}

/** What a link can do, by the verb of its kind. What is read is opened, not lined up behind something else. */
function actionsOf({ contentId, format, type }) {
  const item = { id: contentId, format, type, ...(format === 'image' && { mediaType: 'image' }) };
  const { verb, onScreen } = verbsOf(item);
  if (readingOf(item)) return [{ value: 'play', label: onScreen }];
  const shows = onScreen !== verb;
  const now = { value: 'play', label: shows ? onScreen : `${onScreen} now` };
  return contentId ? [now, { value: 'playNext', label: `${shows ? onScreen : ITEM_VERBS.unknown.verb} next` }, ADD] : [now];
}

/** The offer for what a link was found to be, now or the last time it was looked up. */
function offerOf({ url, controllerFor, ...asked }, answer, screens) {
  const card = previewCard(answer);
  const { contentId, playlist, startSeconds, missed } = answer;
  const extra = besides(asked);
  return {
    title: card?.title || answer.title || null,
    thumbnail: card?.thumbnail ?? null,
    subtitle: [new URL(url).hostname.replace(/^www\./, ''), card?.channel, formatLength(card?.durationSec),
      !playlist && startSeconds && 'Starts at ' + formatLength(startSeconds)].filter(Boolean).join(' · '),
    remember: true,
    replaces: true,
    is: item => Boolean(contentId && item.contentId === contentId) || Boolean(item.title) && item.title === (card?.title || answer.title),
    ...(missed > 0 && { missed }),
    none: 'No screens available.',
    actions: actionsOf(answer),
    hint: action => playlist ? action === 'play' ? 'Plays the whole playlist.' : 'This video only.'
      : !playlist && startSeconds > 0 && action !== 'play' ? 'From the beginning.' : null,
    screens: screens.map(({ target, deviceId, name, isDefault, own }) => ({
      id: target ?? deviceId, deviceId, name, isDefault, own,
      async send({ action = 'play', onStatus }) {
        onStatus('Sending…');
        // A list plays as a list, and what waits in a queue starts at its beginning.
        const at = action === 'play' && !playlist ? takeOverAt(await pagePosition(url), card?.durationSec) : null;
        let jobId = null;
        const more = { ...extra, ...(at && { startSeconds: at }) };
        if (!target) {
          if (!(await openOn(deviceId, contentId)).ok) return { ok: false, message: `${name} did not open this. Check that it is on, then try again.` };
        } else if (action !== 'play') await controllerFor(deviceId).queue[action]({ contentId });
        else {
          const options = Object.keys(more).length ? [more] : [];
          const started = await playLinkOn(url, target, ...options).catch(error => { if (!inDispatch()) throw error; return { ok: false, status: 0 }; });
          // The station is away. Dispatch keeps the play, for as long as the person can be taken to wait for it.
          const kept = !started?.ok && (started?.status === 0 || started?.status >= 502) ? await keepPlay({ url, target, name, options: more }) : null;
          if (kept) return { ok: false, final: true, message: kept };
          if (!started?.ok) return { ok: false, message: `${name} did not start this. Check that screen, then try again.` };
          jobId = started.jobId;
        }
        return { ok: true, jobId, message: `${DONE[action]} ${name}${at ? `, from ${formatLength(at)}` : ''}` };
      },
    })),
  };
}

/** While the station is away, Dispatch offers the screens it had last time, and keeps the press. */
function offlineOffer(asked) {
  const screens = inDispatch() ? recallScreens() : [];
  const known = recallLink(asked.url, asked.sent);
  if (!screens.length || known?.answer === null) return null;
  const offer = offerOf(asked, known?.answer ?? {}, screens);
  return { ...offer, actions: actionsOf(known?.answer ?? {}).slice(0, 1), hint: () => 'Your station is not answering.' };
}

/** Anything the station can play. Which service it is, and how it plays, is the server's answer. */
export default {
  find({ url, text, source }) {
    // Words from a page (`source`) are kept as words, whatever links are among them. A link alone is a link.
    if (source && /\s/.test(text.trim())) return null;
    const found = url || linkCandidate(text)?.url;
    return found ? { url: found } : null;
  },
  /** Only a site that is known, or that this household mapped, is looked up. */
  plays: ({ url, sent, tabTitle }) => Boolean(sent) || knownSite(url, tabTitle ?? ''),
  /** The last answer about this link: an offer, null when nothing could play it, undefined when it is not known. */
  recall(asked) {
    const known = recallLink(asked.url, asked.sent);
    return known ? known.answer && offerOf(asked, known.answer, known.screens) : undefined;
  },
  /** null: nothing here can play it. A check that fails throws, since that is not an answer. */
  async open(asked) {
    const { url, sent, devices, readers = [], own = null, nameOf, signal } = asked;
    if (!sent && libraryWall(url, asked.tabTitle)) return wallOf(url);
    const ask = () => describeShare(url, { signal, ...besides(asked) });
    const answer = await ask().catch(error => {
      const offer = signal.aborted ? null : offlineOffer(asked);
      if (!offer) throw error;
      return { offer };
    });
    if (answer?.offer) return answer.offer;
    if (answer?.kind === 'choices') return { title: answer.title, choices: answer.choices };
    if (!playable(answer)) {
      rememberLink(url, sent, { answer: null });
      return null;
    }
    // The cover alone may take a while. The screens are offered now, and it is asked for once more.
    const cover = answer.more && !signal.aborted ? pause(LATE_COVER_MS).then(() => signal.aborted ? null : ask())
      .then(again => previewCard(again)?.thumbnail ?? null) : null;
    const targets = linkDestinations(await fetchShareTargets({ signal }), devices, nameOf);
    rememberScreens(targets);
    // Pages open on every screen that shows them, and first on the computer the person is reading at.
    const screens = !(answer.contentId && isReadFormat(answer.format)) ? targets
      : [...targets, ...readers.filter(({ id }) => !targets.some(({ deviceId }) => deviceId === id)).map(device => ({ target: null, deviceId: device.id, name: nameOf(device), isDefault: false }))]
        .map(screen => ({ ...screen, own: screen.deviceId === own }));
    const keep = thumbnail => rememberLink(url, sent, { answer: { ...answer, ...(thumbnail && { thumbnail }) }, screens });
    // Until the late cover is here, the one it had last time stays.
    const before = cover && previewCard(recallLink(url, sent)?.answer)?.thumbnail;
    keep(before);
    return {
      ...offerOf(asked, before ? { ...answer, thumbnail: before } : answer, screens),
      ...(cover && { later: cover.then(thumbnail => { if (!thumbnail) return null; keep(thumbnail); return { thumbnail }; }) }),
    };
  },
};
