// Public face: how a picture meets the screen (fit, zoom, fill), one value per
// screen. Screens and casts set it; the Player's stylesheet does the rest.
export { FIT_MODES, DEFAULT_FIT, isFitMode, getPlaybackFit, setPlaybackFit, subscribePlaybackFit } from './player/lib/playbackFit.js';
// The player's own fullscreen, on a screen whose app offers one (the garage fitness player).
export {
  getPlaybackFullscreen, offerPlaybackFullscreen, reportPlaybackFullscreen, requestPlaybackFullscreen, subscribePlaybackFullscreen,
} from './player/lib/playbackFullscreen.js';
