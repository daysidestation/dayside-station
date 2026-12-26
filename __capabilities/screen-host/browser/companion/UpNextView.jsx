import { useEffect, useState } from 'react';
import { normalizeImageUrl } from '../../../../frontend/src/lib/api.mjs';
import { listAround } from './useOtherScreen.js';

const ROWS = 7;

export function clock(seconds) {
  const whole = Math.max(0, Math.floor(seconds));
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s).padStart(2, '0')}`;
}

/** Until something starts, in the words of somebody waiting for it. */
export function until(seconds) {
  if (seconds < 60) return 'in a moment';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `in ${minutes} min`;
  const rest = minutes % 60;
  return `in ${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ''}`;
}

/** Where the item is now: as it was read, moved on by the clock while it plays. */
export function positionNow({ state, payload }, readAt, now) {
  const { position, currentItem, config } = payload;
  if (!Number.isFinite(position)) return null;
  const rate = Number.isFinite(config?.playbackRate) && config.playbackRate > 0 ? config.playbackRate : 1;
  const at = position + (state === 'playing' ? Math.max(0, now - readAt) / 1000 * rate : 0);
  return Number.isFinite(currentItem?.duration) ? Math.min(at, currentItem.duration) : at;
}

/** Seconds from now to the start of each row, for as long as every length before it is known. */
export function startsIn(remaining, rows) {
  let at = Number.isFinite(remaining) ? remaining : null;
  return rows.map(row => {
    const start = at;
    at = at !== null && row.duration > 0 ? at + row.duration : null;
    return start;
  });
}

/** What is on the other screen, where it is in its list, and what comes next. */
export function UpNextView({ activity, items, readAt }) {
  const [now, setNow] = useState(Date.now);
  const playing = activity.state === 'playing';
  useEffect(() => {
    setNow(Date.now());
    if (!playing) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [playing, readAt]);
  const [brokenArt, setBrokenArt] = useState(null);

  const { item, payload } = activity;
  const { position: at, total, next } = listAround(activity, items);
  const rows = next.filter(row => row.title);
  const duration = item?.duration > 0 ? item.duration : null;
  const position = item ? positionNow(activity, readAt, now) : null;
  const rate = payload.config?.playbackRate > 0 ? payload.config.playbackRate : 1;
  const starts = startsIn(playing && duration ? (duration - position) / rate : null, rows);
  const art = item?.thumbnail && item.thumbnail !== brokenArt ? item.thumbnail : null;
  const title = item?.title ?? payload.title ?? payload.exercise ?? activity.label;

  return (
    <section className={`companion-next${rows.length ? '' : ' companion-next--alone'}`}>
      <div className="companion-next__now">
        {art && <img className="companion-next__art" src={normalizeImageUrl(art)} alt="" onError={() => setBrokenArt(art)} />}
        <h1>{title}</h1>
        {total > 1 && <p className="companion-next__place">{at} of {total}</p>}
        {duration && position !== null && <>
          <div className="companion-next__bar"><i style={{ width: '100%', transform: `scaleX(${position / duration})` }} /></div>
          <div className="companion-next__times"><span>{clock(position)}</span><span>{activity.state === 'paused' ? 'Paused' : `${clock(duration - position)} left`}</span></div>
        </>}
      </div>
      {rows.length > 0 && (
        <div className="companion-next__list">
          <ol aria-label="Next">
            {rows.slice(0, ROWS).map((row, index) => (
              <li key={row.queueItemId ?? index}>
                <span className="companion-next__when">{starts[index] !== null ? until(starts[index]) : index === 0 ? 'Next' : ''}</span>
                <span className="companion-next__title">{row.title}</span>
              </li>
            ))}
          </ol>
          {rows.length > ROWS && <p className="companion-next__more">and {rows.length - ROWS} more</p>}
        </div>
      )}
    </section>
  );
}
