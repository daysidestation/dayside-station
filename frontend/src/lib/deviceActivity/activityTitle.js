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
  'agenda.session@1': (p, label) => joinParts([label, p.step]),
  'art.display@1': (p, label) => joinParts([p.title ?? label, p.artist]),
  'media.slideshow@1': (p, label) => joinParts([p.title ?? label, p.ordinal && p.count ? p.ordinal + '/' + p.count : null]),
};

/** What an activity is, in a few words. Every browser view of another device says it with these. */
export function activityTitle(entry) {
  const render = renderers[entry.schema + '@' + entry.version];
  return render ? render(entry.payload, entry.label) : entry.label;
}
