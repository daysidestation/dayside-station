// What plays in a page. Every site's player ends in the browser's own video or audio element, which says how far it
// is and how long it is, so nothing here knows any site. Both functions run inside the page and are whole in themselves.

/** How far the page's main video or sound is: the one that plays, then the one drawn largest. Null when none has begun. */
export function pagePosition() {
  const all = [...document.querySelectorAll('video, audio')].filter(({ currentTime, duration }) => currentTime > 0 && Number.isFinite(duration))
    .map(media => { const { width, height } = media.getBoundingClientRect(); return { seconds: media.currentTime, length: media.duration, playing: !media.paused, area: width * height }; });
  return all.sort((a, b) => b.playing - a.playing || b.area - a.area)[0] ?? null;
}

/** Pauses every video and sound that is playing there. */
export function pausePage() {
  for (const media of document.querySelectorAll('video, audio')) if (!media.paused) media.pause();
}
