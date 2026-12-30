import { useEffect, useState } from 'react';
import { normalizeImageUrl } from '../../../../frontend/src/lib/api.mjs';
import { activityTitle } from '../../../../shared/contracts/device-activity/title.mjs';
import { clock, currentAt, progressText } from '../../../../frontend/src/lib/deviceActivity/progress.js';
import { NearbyPages } from './NearbyPages.jsx';
import { ScoreBoard, scoresOf } from './ScoreBoard.jsx';
import { listAround } from './useOtherScreen.js';

const ROWS = 7;
const ROWS_WITH_ART = 6;

/** Until something starts, in the words of somebody waiting for it. */
export function until(seconds) {
  if (seconds < 60) return 'in a moment';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `in ${minutes} min`;
  const rest = minutes % 60;
  return `in ${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ''}`;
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

/** Whether a field tells the rows apart. What the item that is on and all the rows share is shown once, beside it. */
export function differs(field, item, rows) {
  return new Set([item, ...rows].map(row => row?.[field] || null)).size > 1 && rows.some(row => row[field]);
}

/** A row's picture. Its place is kept when there is none, so the titles stay in line. */
function RowArt({ src }) {
  const [broken, setBroken] = useState(null);
  return (
    <span className="companion-next__cover">
      {src && src !== broken && <img src={normalizeImageUrl(src)} alt="" onError={() => setBroken(src)} />}
    </span>
  );
}

/** What is on the other screen, where it is in its list, and what comes next. */
export function UpNextView({ activity, items, readAt }) {
  const [now, setNow] = useState(Date.now);
  const { item, picture, progress } = activity;
  const timed = progress?.unit === 'seconds';
  const playing = timed && progress.advancing;
  useEffect(() => {
    setNow(Date.now());
    if (!playing) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [playing, readAt]);
  const [brokenArt, setBrokenArt] = useState(null);

  const { position: at, total, next } = listAround(activity, items);
  const rows = next.filter(row => row.title);
  const reached = progress ? currentAt(progress, readAt, now) : null;
  const end = progress?.total ?? null;
  const starts = startsIn(playing && end !== null ? (end - reached) / progress.rate : null, rows);
  const art = picture && picture !== brokenArt ? picture : null;
  // An album has one cover: once is enough. In a mixed list the cover is what a row is known by from across the room.
  const near = rows.slice(0, ROWS);
  const covers = differs('thumbnail', item, near);
  const artists = differs('artist', item, near);
  const shown = covers ? near.slice(0, ROWS_WITH_ART) : near;
  const credits = [item?.artist, item?.album].filter((line, index, all) => line && line !== item.title && all.indexOf(line) === index);
  const teams = rows.length ? null : scoresOf(activity);
  const pages = !rows.length && !teams && activity.payload?.nearby?.length > 1 ? activity.payload.nearby : null;
  const title = item ? item.title ?? activity.label : activityTitle(activity);

  return (
    <section className={`companion-next${rows.length || teams || pages ? '' : ' companion-next--alone'}`}>
      <div className="companion-next__now">
        {art && <img className="companion-next__art" src={normalizeImageUrl(art)} alt="" onError={() => setBrokenArt(art)} />}
        <div className="companion-next__about">
        <h1>{title}</h1>
        {credits.map(line => <p key={line} className="companion-next__credit">{line}</p>)}
        {total > 1 && <p className="companion-next__place">{at} of {total}</p>}
        {progress?.label && progress.label !== title && <p className="companion-next__credit">{progress.label}</p>}
        {reached !== null && end > 0 && <>
          <div className="companion-next__bar"><i style={{ width: '100%', transform: `scaleX(${(progress.to ?? reached) / end})` }} /></div>
          <div className="companion-next__times">{timed
            ? <><span>{clock(reached)}</span><span>{activity.state === 'paused' ? 'Paused' : `${clock(end - reached)} left`}</span></>
            : <span>{progressText(progress)}</span>}</div>
        </>}
        {reached !== null && !(end > 0) && <p className="companion-next__count">{progressText(progress, reached)}</p>}
        {progress?.next && !rows.length && <p className="companion-next__place">Next: {progress.next}</p>}
        </div>
      </div>
      {pages && <NearbyPages pages={pages} progress={progress} />}
      {teams && <ScoreBoard teams={teams} />}
      {rows.length > 0 && (
        <div className={`companion-next__list${covers ? ' companion-next__list--covers' : ''}`}>
          <ol aria-label="Next">
            {shown.map((row, index) => (
              <li key={row.queueItemId ?? index}>
                <span className="companion-next__when">{starts[index] !== null ? until(starts[index]) : index === 0 ? 'Next' : ''}</span>
                {covers && <RowArt src={row.thumbnail} />}
                <span className="companion-next__text">
                  <span className="companion-next__title">{row.title}</span>
                  {artists && row.artist && <span className="companion-next__artist">{row.artist}</span>}
                </span>
              </li>
            ))}
          </ol>
          {rows.length > shown.length && <p className="companion-next__more">and {rows.length - shown.length} more</p>}
        </div>
      )}
    </section>
  );
}
