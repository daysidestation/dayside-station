/** Explicit contracts surface; implementation remains owner-private. */
export { getPlayerQueueOpRegistry, OUTCOME_WAIT_MS } from "./player/lib/queueOpRegistry.js";
export { registerTrackOwner, createTrackPreferenceStore } from "./player/lib/trackPolicy.js";
export { musicBehindVerdict } from "./player/lib/musicBehindPolicy.js";
export { setNaturalEndPolicy } from "./player/lib/naturalEndPolicy.js";
export { playbackLog, configurePlaybackLogger, default as Default_playbackLogger_js } from "./player/lib/playbackLogger.js";
export { resolveContentId, durationFromSeconds } from "./player/utils/mediaIdentity.js";
export { guid } from "./player/lib/helpers.js";
export { queueRequestQuery } from "./player/lib/queueStart.js";
export { createRecoveryIdentity, recoverySessionKey, sameRecoveryTarget } from "./player/lib/recovery/recoveryIdentity.js";
export { getRecoveryLedger } from "./player/lib/recoveryLedger.js";
export { toContentSeconds, readContentPosition } from "./player/lib/recovery/contentTimeline.js";
export { onMediaInfoFetched } from "./player/lib/api.js";
export { singleRepeatableItem, adjustableNonMusic, isMusicPlayback, multipleItems } from "../ux.contract.mjs";
