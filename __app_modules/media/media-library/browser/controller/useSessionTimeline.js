import { useContext } from 'react';
import { useChapters } from '../../../../../__capabilities/playback/browser/chapters.mjs';
import { PeekContext } from '../peek/PeekContext.js';
import { usePlaybackPosition } from './usePlaybackPosition.js';
import { sessionTimeline } from './sessionTimeline.js';

export function useSessionTimeline(controller, snapshot, target) {
  const timeline = sessionTimeline(snapshot);
  const live = usePlaybackPosition(controller);
  const intents = useContext(PeekContext)?.intents;
  // Recording chapters cannot be used to navigate a single cut.
  const chapters = useChapters(timeline.isClip ? null : snapshot?.currentItem);
  const position = live.seconds ?? snapshot?.position ?? 0;
  // A player that has not said where it is: the 0 is no place to draw, or to step from.
  const known = snapshot?.positionKnown !== false || position > 0;
  // Rapid steps accumulate from the requested recording time until confirmed.
  const step = (delta, from = position) => timeline.step(
    intents && target?.deviceId ? intents.valueOr(target.deviceId, 'seek', from) : from, delta,
  );
  return { timeline, chapters, position, known, step, intent: live.intent };
}
