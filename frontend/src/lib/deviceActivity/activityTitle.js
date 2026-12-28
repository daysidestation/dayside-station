import { progressOf } from '../../../../shared/contracts/device-activity/contexts.mjs';
import { progressText } from './progress.js';

export const joinParts = parts => parts.filter(value => value != null && value !== '').join(' · ');
const renderers = {
  'call.session@1': (p,label) => joinParts([label,p.phase,p.audio && 'Audio' || null,p.video && 'Video' || null]),
  'navigation.browse@1': (p,label) => joinParts([label,p.collectionId]),
  'scene.display@1': (p,label) => joinParts([label,p.sceneId,p.paused ? 'Paused' : p.rotation]),
  'camera.live@1': (p,label) => joinParts([label,p.feedId]),
  'app.running@1': (p, label) => label === 'App' ? p.appId : label,
  'fitness.workout@1': p => {
    const n = p.riderCount ?? p.participants?.length;
    return joinParts(['Workout', n == null ? null : n + (n === 1 ? ' rider' : ' riders')]);
  },
  'media.playback@1': (p, label) => p.currentItem?.title || p.currentItem?.contentId || label,
  'piano.practice@1': p => joinParts([p.instrument, p.voice, p.exercise, p.performing ? 'Performing' : null]),
  'piano.studio@1': p => joinParts(['Studio', p.recording ? 'Recording' : null]),
  'game.session@1': p => p.title,
  'reading.session@1': (p, label) => p.title ?? label,
  'agenda.session@1': (p, label) => joinParts([label, p.step]),
  'art.display@1': (p, label) => joinParts([p.title ?? label, p.artist]),
  'media.slideshow@1': (p, label) => p.title ?? label,
};

/** What an activity is, in a few words. Every browser view of another device says it with these. */
export function activityTitle(entry) {
  const render = renderers[entry.schema + '@' + entry.version];
  return render ? render(entry.payload, entry.label) : entry.label;
}

const playback = entry => entry.schema === 'media.playback' && entry.version === 1;

/** What stands beside or below the title: its state, how far it is, and the part of it that is on. `at` is where it is now. */
export function activityLine(entry, at) {
  const progress = progressOf(entry);
  return joinParts([playback(entry) ? entry.payload.state : null, progressText(progress, at), progress?.label]);
}

/** What comes after it, by name: the next item, article or step. Null when it does not say. */
export const activityNext = entry => (playback(entry) ? entry.payload.upNext?.title : null) ?? progressOf(entry)?.next ?? null;
