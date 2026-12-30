export const COMMAND_KINDS = Object.freeze([
  'transport', 'queue', 'config', 'adopt-snapshot', 'system', 'display', 'handoff',
  // Screen session controls (sleep timer, Put it back, next-episode countdown).
  // Params are validated by `validateSessionActionParams` in sessionControls.mjs.
  'session',
  // A remote-control press from another device (the phone's D-pad): delivered to the
  // screen exactly like a gamepad press (ActionBus first, else a synthetic keydown).
  'input',
  // A live event run from a phone: puts a card, a score or a song on the piano
  // tablet (piano reference: "The stage command"). Only the piano takes it.
  'stage',
  // What a controller does to the document a screen is showing (turn the page, zoom,
  // pan, close). Params are validated by `validateReadingParams` in reading.mjs.
  'reading',
  // One of the controls an activity offers (`controls` in its report): `activityId` and `action`, the control's id.
  'activity',
]);

/** What a `stage` command puts on the piano tablet. */
export const STAGE_ACTIONS = Object.freeze(['rest', 'picture', 'black', 'end', 'up-next', 'applause', 'score', 'karaoke']);
/** The stage actions that are about one person. */
export const STAGE_PERSON_ACTIONS = Object.freeze(['up-next', 'applause', 'score', 'karaoke']);
/**
 * A `display` command's `stay`: the picture is what the screen shows whenever nothing is open on it.
 * `show` also closes what is open now; `under` leaves that alone and changes only what is underneath.
 */
export const isDisplayStay = (v) => v === 'show' || v === 'under';
/** A `display` command's `page`: the page a document opens at, counted from 1. */
export const isDisplayPage = (v) => Number.isSafeInteger(v) && v > 0;
/** A `display` command's `range`: the first and last page of the article being read, in that order. */
export const isDisplayRange = (v) => Array.isArray(v) && v.length === 2 && v.every(isDisplayPage) && v[0] <= v[1];
/** A range as a load address spells it: `125-128`. Null for anything that is not one. */
export const parseDisplayRange = (v) => {
  const parts = typeof v === 'string' ? /^(\d+)-(\d+)$/.exec(v) : null;
  const range = parts && [Number(parts[1]), Number(parts[2])];
  return isDisplayRange(range) ? range : null;
};
export const formatDisplayRange = ([first, last]) => `${first}-${last}`;
/**
 * The params of a `display` command from a load query. `silent`: the picture without its music, for a second room.
 * `page` and `range` are for a paged document: where it opens, and the article within it.
 */
export const displayParams = (contentId, { stay, silent, page, range } = {}) => ({
  contentId,
  ...(stay ? { stay } : {}), ...(silent ? { silent: true } : {}),
  ...(isDisplayPage(page) ? { page } : {}),
  ...(isDisplayRange(range) ? { range: [range[0], range[1]] } : {}),
});
export const isStageAction = (v) => STAGE_ACTIONS.includes(v);

/** The presses an `input` command carries: a TV remote's D-pad, OK and Back. */
// `home` = Back, repeated until the screen is at its root view (one press).
export const INPUT_ACTIONS = Object.freeze(['navigate', 'select', 'escape', 'home']);
export const INPUT_DIRECTIONS = Object.freeze(['up', 'down', 'left', 'right']);
export const isInputAction = (v) => INPUT_ACTIONS.includes(v);
export const isInputDirection = (v) => INPUT_DIRECTIONS.includes(v);

export const TRANSPORT_ACTIONS = Object.freeze([
  'play', 'pause', 'stop', 'seekAbs', 'seekRel', 'skipNext', 'skipPrev',
  // Return a live stream to its live edge (STEER.4a/AC3). Carries no value.
  'goLive',
  // Retry a held renderer using the current owner's visit and action budget.
  'retry',
  // Set the playback speed (`value`: isPlaybackRate). Refused for a live stream
  // or an embed (RATE_UNSUPPORTED); published as snapshot.config.playbackRate.
  'rate',
]);



export const QUEUE_OPS = Object.freeze([
  'play-now', 'play-next', 'add-up-next', 'add',
  'reorder', 'remove', 'jump', 'clear',
  'item-action', 'undo',
]);

// addOnly / endOfQueue / stopAfterCurrent are screen session flags
// (RQ-PLAY-10, RQ-STEER-19, RQ-STEER-20); see sessionControls.mjs.
export const CONFIG_SETTINGS = Object.freeze([
  'shuffle', 'repeat', 'shader', 'volume', 'playbackRate', 'addOnly', 'endOfQueue', 'stopAfterCurrent',
  // How a picture meets the screen: fit (whole picture, bars where shapes differ),
  // zoom (fills the screen, edges cropped), fill (stretched to the screen).
  'fit',
  // The part of the film that is shown: how close, and what is in the middle (picture.mjs).
  'picture',
  // The player's own fullscreen (no sidebar or footer), on a screen whose app has one
  // (the garage fitness player). A boolean: true = fullscreen.
  'fullscreen',
  // One channel of the screen's audio mix (Master, Video, Music, ...): a level,
  // a step, a mute. Shape and refusals: shared/contracts/audio-mix/mixCommand.mjs.
  'mix',
]);

export const FIT_MODES = Object.freeze(['fit', 'zoom', 'fill']);
export const isFitMode = (v) => FIT_MODES.includes(v);

// Playback speed a remote may set on a screen (the Player's own range). The
// config setting `playbackRate` takes any number in range; the transport
// `rate` action also requires a 0.05 step (isPlaybackRate).
export const PLAYBACK_RATE_MIN = 0.25;
export const PLAYBACK_RATE_MAX = 4;
export const PLAYBACK_RATE_STEP = 0.05;
export const isPlaybackRate = (v) => typeof v === 'number' && Number.isFinite(v)
  && v >= PLAYBACK_RATE_MIN - 1e-9 && v <= PLAYBACK_RATE_MAX + 1e-9
  && Math.abs(v / PLAYBACK_RATE_STEP - Math.round(v / PLAYBACK_RATE_STEP)) < 1e-6;

// Optional `params.intent` on a transport command. `move` marks the stop that
// takes playback away to another screen (claim / Move here), so the screen
// can say "Moved" instead of "Stopped".
export const TRANSPORT_INTENTS = Object.freeze(['move']);

// Optional `params.keepMusic` (boolean) on a `stop` transport command: the
// sender's EXPLICIT answer to "Keep the music playing?" for a slideshow with
// music behind it. true = leave the music, false = stop it too. Absent = the
// screen falls back to inferring from the command's origin (legacy senders).
export const isKeepMusicParam = (v) => typeof v === 'boolean';

// Optional `params.override` on a `play` transport command: the sender asks the screen to lift a
// lock it put on the video, here the workout's. The screen never lifts it on the sender's word: it
// asks for a fingerprint at its own reader from a person the household authorised for that lock.
export const TRANSPORT_OVERRIDES = Object.freeze(['governance']);

export const SYSTEM_ACTIONS = Object.freeze(['reset', 'reload', 'sleep', 'wake']);

export const REPEAT_MODES = Object.freeze(['off', 'one', 'all']);

export const SESSION_STATES = Object.freeze([
  'idle', 'ready', 'loading', 'playing', 'paused',
  'buffering', 'stalled', 'ended', 'error',
]);

// Subset of QUEUE_OPS that maps to "load content into player".
// Used by WebSocketContentAdapter and WakeAndLoadService to validate
// caller-supplied `op` values before broadcast.
export const LOAD_CONTENT_QUEUE_OPS = Object.freeze([
  'play-now', 'play-next', 'add-up-next', 'add',
]);

export const isLoadContentQueueOp = (v) => LOAD_CONTENT_QUEUE_OPS.includes(v);

export const isCommandKind     = (v) => COMMAND_KINDS.includes(v);
export const isTransportAction = (v) => TRANSPORT_ACTIONS.includes(v);
export const isQueueOp         = (v) => QUEUE_OPS.includes(v);
export const isConfigSetting   = (v) => CONFIG_SETTINGS.includes(v);
export const isSystemAction    = (v) => SYSTEM_ACTIONS.includes(v);
export const isRepeatMode      = (v) => REPEAT_MODES.includes(v);
export const isSessionState    = (v) => SESSION_STATES.includes(v);
