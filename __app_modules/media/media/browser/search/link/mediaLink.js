import { formatLength, linkCandidate, linkDestinations, previewCard } from './linkCandidate.js';
import { describeShare, fetchShareTargets, playLinkOn } from './shareLinkApi.js';

const LATE_COVER_MS = 4000;
const pause = ms => new Promise(done => { setTimeout(done, ms); });
const PLAY = { value: 'play', label: 'Play now' };
const QUEUE = [{ value: 'playNext', label: 'Play next' }, { value: 'add', label: 'Add to queue' }];
const DONE = { play: 'Sent to', playNext: 'Queued next on', add: 'Queued on' };

/** Anything the station can play. Which service it is, and how it plays, is the server's answer. */
export default {
  find({ url, text }) {
    const found = url || linkCandidate(text)?.url;
    return found ? { url: found } : null;
  },
  /** null: nothing here can play it. A check that fails throws, since that is not an answer. */
  async open({ url, sent, tabTitle, devices, nameOf, controllerFor, signal }) {
    const besides = { ...(sent && { sent }), ...(tabTitle && { tabTitle }) };
    const ask = () => describeShare(url, { signal, ...besides });
    const answer = await ask();
    if (answer?.kind === 'choices') return { title: answer.title, choices: answer.choices };
    const card = previewCard(answer);
    if (!card && !answer?.contentId && !(answer?.kind === 'playlist' && !answer.failure)) return null;
    const { contentId, playlist, startSeconds, missed, more } = answer;
    // The cover alone may take a while. The screens are offered now, and it is asked for once more.
    const later = more && !signal.aborted ? pause(LATE_COVER_MS).then(() => signal.aborted ? null : ask())
      .then(again => { const thumbnail = previewCard(again)?.thumbnail; return thumbnail ? { thumbnail } : null; }) : null;
    return {
      title: card?.title || answer.title || null,
      thumbnail: card?.thumbnail ?? null,
      subtitle: [new URL(url).hostname, card?.channel, formatLength(card?.durationSec),
        !playlist && startSeconds && 'Starts at ' + formatLength(startSeconds)].filter(Boolean).join(' · '),
      remember: true,
      is: item => Boolean(contentId && item.contentId === contentId) || Boolean(item.title) && item.title === (card?.title || answer.title),
      ...(missed > 0 && { missed }),
      ...(later && { later }),
      none: 'No screens available.',
      actions: contentId ? [PLAY, ...QUEUE] : [PLAY],
      hint: action => playlist && action === 'play' ? 'Play now opens the playlist. Queue actions add this video only.'
        : !playlist && startSeconds > 0 && action !== 'play' ? 'Queued videos start from the beginning.' : null,
      screens: linkDestinations(await fetchShareTargets({ signal }), devices, nameOf).map(({ target, deviceId, name }) => ({
        id: target, deviceId, name, label: name,
        async send({ action = 'play', onStatus }) {
          onStatus('Sending…');
          if (action !== 'play') await controllerFor(deviceId).queue[action]({ contentId });
          else if (!(await playLinkOn(url, target, ...(Object.keys(besides).length ? [besides] : [])))?.ok)
            return { ok: false, message: 'This link could not be played. Check the screen and try again.' };
          return { ok: true, message: `${DONE[action]} ${name}` };
        },
      })),
    };
  },
};
