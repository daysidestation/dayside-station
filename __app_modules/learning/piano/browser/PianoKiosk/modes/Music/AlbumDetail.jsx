import { useMemo, useState, useEffect } from 'react';
import getLogger from '../../../../../../../frontend/src/lib/logging/Logger.js';
import { DaysideAPI } from '../../../../../../../frontend/src/lib/api.mjs';
import { toMusicTracks, formatTime } from './musicTracks.js';
import { bareId as idOf, queuePath } from '../../contentPaths.js';
import { usePianoBreadcrumb } from '../../PianoBreadcrumbContext.jsx';
import Icon from '../../../ui/icons/Icon.jsx';
import PianoEmpty from '../../PianoEmpty.jsx';
import { DataSlot } from '../../../../../../../frontend/src/lib/ui/DataSlot.jsx';
import { dataOutcome } from '../../../../../../../frontend/src/lib/ui/dataOutcome.js';
import { SkeletonText } from '../../../../../../../frontend/src/lib/ui/Skeleton.jsx';

function AlbumTracksShape({ count = 8 }) {
  return <div aria-hidden="true">
    <div className="piano-album-detail__playall" style={{ width: '10em' }}><SkeletonText /></div>
    <ol className="piano-track-list">
      {Array.from({ length: count }, (_, i) => <li key={i}>
        <div className="piano-track-list__row">
          <span className="piano-track-list__num"><SkeletonText /></span>
          <span className="piano-track-list__title"><SkeletonText width="60%" /></span>
          <SkeletonText width="4ch" />
        </div>
      </li>)}
    </ol>
  </div>;
}

/**
 * Track list for one album/playlist. Tap a track (or Play All) to start the
 * jukebox at that point. Tracks come from the generic queue endpoint.
 */
export default function AlbumDetail({ album, onPlay }) {
  return <AlbumQueue key={album?.id} album={album} onPlay={onPlay} />;
}

function AlbumQueue({ album, onPlay }) {
  const [attempt, setAttempt] = useState(0);
  const logger = useMemo(() => getLogger().child({ component: 'piano-music-detail' }), []);
  const [tracks, setTracks] = useState(null); // null = loading
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const id = idOf(album?.id);
        const res = await DaysideAPI(queuePath(id));
        if (!cancelled) setTracks(toMusicTracks(res));
      } catch {
        if (!cancelled) setError(true);
        logger.warn('piano.album-load-failed');
      }
    })();
    return () => { cancelled = true; };
  }, [logger, album?.id, attempt]);

  const cover = album?.image || album?.thumbnail || tracks?.[0]?.image || null;
  const albumTitle = album?.title || tracks?.[0]?.album || 'Album';

  // Current location in the header breadcrumb (Music › this album).
  usePianoBreadcrumb(useMemo(() => [{ label: albumTitle }], [albumTitle]));

  return (
    <section className="piano-mode piano-mode--music piano-album-detail">
      <div className="piano-album-detail__head">
        <h2>{albumTitle}</h2>
      </div>
      <div className="piano-album-detail__body">
        {cover ? <img className="piano-album-detail__cover" src={cover} alt={album?.title || ''} /> : <div className="piano-album-detail__cover" aria-hidden="true" />}
        <div className="piano-album-detail__tracks">
          <DataSlot componentId="AlbumDetail" regionId="tracks" name="tracks"
            outcome={dataOutcome({ data: tracks, error })} placeholder={AlbumTracksShape}
            onRetry={() => { setError(null); setAttempt(n => n + 1); }}
            empty={<PianoEmpty message="No tracks found." />}>
            <button type="button" className="piano-album-detail__playall" onClick={() => onPlay(tracks, 0, true)}>
              <Icon name="shuffle" />{' '}Play All
            </button>
            <ol className="piano-track-list">
              {tracks?.map((t, i) => (
                <li key={t.contentId || i}>
                  <button type="button" className="piano-track-list__row" onClick={() => onPlay(tracks, i)}>
                    <span className="piano-track-list__num">{t.index}</span>
                    <span className="piano-track-list__title">{t.title}</span>
                    <span className="piano-track-list__dur">{t.duration ? formatTime(t.duration) : ''}</span>
                  </button>
                </li>
              ))}
            </ol>
          </DataSlot>
        </div>
      </div>
    </section>
  );
}
