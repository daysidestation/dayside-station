import { FeedRepeat } from '../../../players/FeedPlayback.jsx';
import getLogger from "../../../../../../../frontend/src/lib/logging/Logger.js";
import { UiIcon } from '@/lib/ui/UiIcon.jsx';
import { formatFeedPlaybackTime } from '../../../players/formatTime.js';
import { getSeekMax } from '../../../players/seekRange.js';
import { Button } from '@/lib/ui/Button.jsx';

function log() { return getLogger().child({ module: 'feed-player-section' }); }

export default function PlayerSection({ data, onPlay, activeMedia, item, playback }) {
  if (!data?.contentId) return null;

  const isPlaying = activeMedia?.item?.id === item?.id;

  if (!isPlaying) {
    return (
      <Button variant="secondary" density="compact" className="detail-player-start" wrapLabel={false}
        onClick={() => {
          log().info('section.play', { feedItemId: item?.id, title: item?.title, contentId: data.contentId, provider: data.provider });
          onPlay?.(item, data.contentId);
        }}
      >
        <UiIcon name="play" size={18} />
        Play
      </Button>
    );
  }

  const { playing, currentTime, duration, toggle, seek } = playback || {};
  const seekMax = getSeekMax(duration);
  const seekValue = Math.min(Math.max(Number(currentTime) || 0, 0), seekMax);

  return (
    <div style={{
      background: 'var(--feed-surface-1)',
      borderRadius: '8px',
      padding: '1rem',
      display: 'flex',
      flexDirection: 'column',
      gap: '0.75rem',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
        <Button bare
          onClick={toggle}
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--feed-pure-white)',
            cursor: 'pointer',
            padding: '0.25rem',
            display: 'flex',
            alignItems: 'center',
          }}
          aria-label={playing ? 'Pause' : 'Play'}
        >
          <UiIcon name={playing ? 'pause' : 'play'} size={28} style={{ color: 'var(--feed-pure-white)' }} />
        </Button>
        <span style={{ fontSize: '0.75rem', color: 'var(--feed-text-3)', fontVariantNumeric: 'tabular-nums' }}>
          {formatFeedPlaybackTime(currentTime)} / {formatFeedPlaybackTime(duration)}
        </span>
        <Button variant="plain" density="compact" className="detail-player-stop"
          onClick={() => {
            log().info('section.stop', { feedItemId: item?.id, title: item?.title });
            onPlay?.(null);
          }}
        >
          Stop
        </Button>
      </div>
      <FeedRepeat />
      <input
        className="feed-detail-player-seek"
        type="range"
        min="0"
        max={seekMax}
        step="1"
        value={seekValue}
        disabled={seekMax === 0}
        onChange={event => seek?.(Number(event.target.value))}
        aria-label="Playback position"
        aria-valuetext={`${formatFeedPlaybackTime(currentTime)} of ${formatFeedPlaybackTime(duration)}`}
        style={{ width: '100%', accentColor: 'var(--ds-accent)', cursor: seekMax > 0 ? 'pointer' : 'not-allowed' }}
      />
    </div>
  );
}
