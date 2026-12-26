import { formatLength, linkCandidate, linkDestinations, previewCard } from './linkCandidate.js';
import { describeShare, fetchShareTargets, playLinkOn } from './shareLinkApi.js';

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
  async open({ url, devices, nameOf, controllerFor, signal }) {
    const answer = await describeShare(url, { signal });
    const card = previewCard(answer);
    if (!card && !answer?.contentId && !(answer?.kind === 'playlist' && !answer.failure)) return null;
    const { contentId, playlist, startSeconds } = answer;
    return {
      title: card?.title || answer.title || null,
      thumbnail: card?.thumbnail ?? null,
      subtitle: [new URL(url).hostname, card?.channel, formatLength(card?.durationSec),
        !playlist && startSeconds && 'Starts at ' + formatLength(startSeconds)].filter(Boolean).join(' · '),
      remember: true,
      none: 'No screens available.',
      actions: contentId ? [PLAY, ...QUEUE] : [PLAY],
      hint: action => playlist && action === 'play' ? 'Play now opens the playlist. Queue actions add this video only.'
        : !playlist && startSeconds > 0 && action !== 'play' ? 'Queued videos start from the beginning.' : null,
      screens: linkDestinations(await fetchShareTargets({ signal }), devices, nameOf).map(({ target, deviceId, name }) => ({
        id: target, name, label: name,
        async send({ action = 'play', onStatus }) {
          onStatus('Sending…');
          if (action !== 'play') await controllerFor(deviceId).queue[action]({ contentId });
          else if (!(await playLinkOn(url, target))?.ok)
            return { ok: false, message: 'This link could not be played. Check the screen and try again.' };
          return { ok: true, message: `${DONE[action]} ${name}` };
        },
      })),
    };
  },
};
