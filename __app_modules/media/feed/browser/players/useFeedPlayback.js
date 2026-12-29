import { useSessionController, usePlaybackPosition } from '../../../media-library/browser/embedded.mjs';

export function useFeedPlayback() {
  const { controller, snapshot, transport } = useSessionController('local');
  const { seconds } = usePlaybackPosition(controller);
  const playing = ['playing', 'buffering', 'stalled'].includes(snapshot?.state);
  return {
    currentTime: seconds,
    duration: snapshot?.currentItem?.duration ?? 0,
    playing,
    toggle: () => playing ? transport.pause() : transport.play(),
    seek: transport.seekAbs,
  };
}
