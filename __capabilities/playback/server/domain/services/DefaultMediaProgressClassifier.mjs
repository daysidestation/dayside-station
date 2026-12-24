// __backend/src/1_domains/content/services/DefaultMediaProgressClassifier.mjs

import { MediaProgressClassificationStrategy } from "./MediaProgressClassificationStrategy.mjs";

/**
 * Default implementation of media progress classification
 */
export class DefaultMediaProgressClassifier extends MediaProgressClassificationStrategy {
  constructor(config = {}) {
    super();
    this.config = {
      watchedPercentThreshold: 90,
      minWatchTimeSeconds: 60,
      shortformDurationSeconds: 900,
      shortformPercentThreshold: 95,
      remainingSecondsThreshold: 120,
      ...config
    };
  }

  /**
   * @param {import('../entities/MediaProgress.mjs').MediaProgress} progress
   * @param {Object} [contentMeta]
   * @returns {'unwatched' | 'in_progress' | 'watched'}
   */
  classify(progress, contentMeta = {}) {
    const { playhead, duration, watchTime } = progress;
    const percent = progress.percent ?? 0;
    const {
      watchedPercentThreshold,
      minWatchTimeSeconds,
      shortformDurationSeconds,
      shortformPercentThreshold,
      remainingSecondsThreshold
    } = this.config;

    // Finished once = watched, even while it is played again. A skip counts as done.
    if (progress.completedAt || progress.skipped) {
      return 'watched';
    }

    // playCount counts starts, so it says "watched" only when no place was kept.
    if (!playhead) {
      return progress.playCount > 0 ? 'watched' : 'unwatched';
    }

    // Insufficient actual watch time (anti-seeking protection)
    // Only apply when watchTime is positively recorded (> 0); legacy entries
    // without watchTime tracking default to 0, which should not trigger this guard.
    if (watchTime > 0 && watchTime < minWatchTimeSeconds) {
      return 'in_progress';
    }

    // Determine threshold based on content length
    const contentDuration = contentMeta.duration || duration || 0;
    const isShortform = contentDuration > 0 && contentDuration < shortformDurationSeconds;
    const percentThreshold = isShortform ? shortformPercentThreshold : watchedPercentThreshold;

    // Check remaining time
    const remaining = contentDuration > 0 ? contentDuration - playhead : Infinity;

    // Watched at the percent threshold, or in the last minutes of a long item. A short
    // item can have less than that left from its first second.
    if (percent >= percentThreshold || (!isShortform && remaining < remainingSecondsThreshold && remaining >= 0)) {
      return 'watched';
    }

    return 'in_progress';
  }
}

export default DefaultMediaProgressClassifier;
