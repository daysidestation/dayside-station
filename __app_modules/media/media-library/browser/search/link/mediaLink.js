import { knownSite } from '../../../../../household/share/chromium/share/known-sites.js';
import { formatLength, linkCandidate, linkDestinations, previewCard } from './linkCandidate.js';
import { recallLink, recallScreens, rememberLink, rememberScreens } from './linkMemory.js';
import { inDispatch, keepPlay, pagePosition, takeOverAt } from './sharedPage.js';
import { describeShare, fetchShareTargets, playLinkOn } from './shareLinkApi.js';

const LATE_COVER_MS = 4000;
const pause = ms => new Promise(done => { setTimeout(done, ms); });
const PLAY = { value: 'play', label: 'Play now' };
const QUEUE = [{ value: 'playNext', label: 'Play next' }, { value: 'add', label: 'Add to queue' }];
const DONE = { play: 'Sent to', playNext: 'Queued next on', add: 'Queued on' };

const besides = ({ sent, tabTitle }) => ({ ...(sent && { sent }), ...(tabTitle && { tabTitle }) });
const playable = answer => Boolean(previewCard(answer) || answer?.contentId || (answer?.kind === 'playlist' && !answer.failure));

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
    actions: contentId ? [PLAY, ...QUEUE] : [PLAY],
    hint: action => playlist ? action === 'play' ? 'Plays the whole playlist.' : 'This video only.'
      : !playlist && startSeconds > 0 && action !== 'play' ? 'From the beginning.' : null,
    screens: screens.map(({ target, deviceId, name, isDefault }) => ({
      id: target, deviceId, name, isDefault,
      async send({ action = 'play', onStatus }) {
        onStatus('Sending…');
        // A list plays as a list, and what waits in a queue starts at its beginning.
        const at = action === 'play' && !playlist ? takeOverAt(await pagePosition(url), card?.durationSec) : null;
        const more = { ...extra, ...(at && { startSeconds: at }) };
        if (action !== 'play') await controllerFor(deviceId).queue[action]({ contentId });
        else {
          const options = Object.keys(more).length ? [more] : [];
          const started = await playLinkOn(url, target, ...options).catch(error => { if (!inDispatch()) throw error; return { ok: false, status: 0 }; });
          // The station is away. Dispatch keeps the play, for as long as the person can be taken to wait for it.
          const kept = !started?.ok && (started?.status === 0 || started?.status >= 502) ? await keepPlay({ url, target, name, options: more }) : null;
          if (kept) return { ok: false, final: true, message: kept };
          if (!started?.ok) return { ok: false, message: `${name} did not start this. Check that screen, then try again.` };
        }
        return { ok: true, message: `${DONE[action]} ${name}${at ? `, from ${formatLength(at)}` : ''}` };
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
  return { ...offer, actions: [PLAY], hint: () => 'Your station is not answering.' };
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
  plays: ({ url, sent }) => Boolean(sent) || knownSite(url),
  /** The last answer about this link: an offer, null when nothing could play it, undefined when it is not known. */
  recall(asked) {
    const known = recallLink(asked.url, asked.sent);
    return known ? known.answer && offerOf(asked, known.answer, known.screens) : undefined;
  },
  /** null: nothing here can play it. A check that fails throws, since that is not an answer. */
  async open(asked) {
    const { url, sent, devices, nameOf, signal } = asked;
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
    const screens = linkDestinations(await fetchShareTargets({ signal }), devices, nameOf);
    rememberScreens(screens);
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
