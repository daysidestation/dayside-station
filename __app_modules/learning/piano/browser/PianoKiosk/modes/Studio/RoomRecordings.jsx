import { ListShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { useLoadingRegion } from '#frontend/lib/ui/useLoadingRegion.js';
import { useCallback, useEffect, useMemo, useState } from 'react';
import getLogger from '../../../../../../../frontend/src/lib/logging/Logger.js';
import { DaysideAPI, DaysideMediaPath } from '../../../../../../../frontend/src/lib/api.mjs';
import { getUser } from '../../../../../../../frontend/src/lib/auth.js';
import Icon from '../../../ui/icons/Icon.jsx';
import { clockTime } from '../../clockTime.js';
import { rolesAllow } from '../../../../../../../shared/contracts/rolePermissions.mjs';

const API = 'api/v1/piano/room-recordings';
const COMING = { receiving: 'Recording or still being sent', saving: 'Saving…', failed: 'Could not be saved yet. Nothing is lost.' };
const REFRESH_MS = 10000;

const when = (ms) => (ms ? new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Room recording');

/**
 * Long recordings of the room, from the settings' "Record the room". Anyone can play and name
 * one. Delete shows only to an admin who is signed in, which the shared tablet never is; the
 * server checks it too.
 */
export default function RoomRecordings() {
  const logger = useMemo(() => getLogger().child({ component: 'piano-room-recordings' }), []);
  const [recordings, setRecordings] = useState(null);
  const [readError, setReadError] = useState(false);
  const [playing, setPlaying] = useState(null);
  const [naming, setNaming] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [problem, setProblem] = useState(null);
  const canDelete = rolesAllow(getUser()?.roles, 'piano.recordings.delete');

  const load = useCallback(async () => {
    setReadError(false);
    try {
      setRecordings((await DaysideAPI(API)).recordings ?? []);
    } catch (error) {
      setReadError(true);
      logger.warn('piano.room-recordings.load-failed', { error: error.message });
    }
  }, [logger]);

  const coming = recordings?.some((r) => r.state !== 'ready');
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!coming) return undefined;
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [coming, load]);

  const change = async (name, id, work) => {
    try {
      await work();
      setProblem(null);
      logger.info(`piano.room-recordings.${name}`, { id });
    } catch (error) {
      setProblem(name === 'renamed' ? 'The name was not saved. Try again.' : 'The recording was not deleted. Try again.');
      logger.warn(`piano.room-recordings.${name}-failed`, { id, error: error.message });
    }
    await load();
  };
  const saveName = (event) => {
    event.preventDefault();
    const { id, title } = naming;
    setNaming(null);
    if (title.trim()) change('renamed', id, () => DaysideAPI(`${API}/${id}`, { title: title.trim() }, 'PATCH'));
  };
  const remove = (id) => {
    setDeleting(null);
    setPlaying((current) => (current === id ? null : current));
    change('deleted', id, () => DaysideAPI(`${API}/${id}`, {}, 'DELETE'));
  };

  const outcome = recordings ? (recordings.length ? 'loaded' : 'empty') : readError ? 'failed' : 'loading';
  const readTimer = useLoadingRegion('RoomRecordings', 'recordings', outcome);
  if (!recordings) return <DataSlot timing={readTimer} name="recordings" outcome={outcome}
    placeholder={RoomRecordingsShape} onRetry={load} />;
  if (!recordings.length) return null;
  return (
    <section className="piano-studio__room" aria-labelledby="piano-studio-room">
      <div className="piano-studio__head"><h3 id="piano-studio-room">The room</h3></div>
      {problem && <p role="alert" className="piano-studio__room-problem">{problem}</p>}
      <ul className="piano-studio__takes">
        {recordings.map((r) => {
          const title = r.title || when(r.startedAt);
          if (r.state !== 'ready') {
            return <li key={r.id}><span className="piano-studio__take-title">{title}</span><span className="piano-studio__take-dur">{COMING[r.state]}</span></li>;
          }
          return (
            <li key={r.id} className={playing === r.id ? 'is-playing' : ''}>
              {naming?.id === r.id ? (
                <form className="piano-studio__naming" onSubmit={saveName}>
                  <input aria-label="Recording name" autoFocus maxLength={120} value={naming.title} onChange={(e) => setNaming({ id: r.id, title: e.target.value })} />
                  <button type="submit">Save</button>
                  <button type="button" onClick={() => setNaming(null)}>Cancel</button>
                </form>
              ) : (
                <>
                  <button type="button" className="piano-studio__open" aria-expanded={playing === r.id} onClick={() => setPlaying(playing === r.id ? null : r.id)}>
                    <Icon name={playing === r.id ? 'close' : 'play'} />
                    <span className="piano-studio__take-title">{title}</span>
                    <span className="piano-studio__take-dur">{clockTime(r.durationMs)}</span>
                  </button>
                  <button type="button" onClick={() => setNaming({ id: r.id, title: r.title ?? '' })} aria-label={`Name ${title}`}><Icon name="quill" /></button>
                  {canDelete && (deleting === r.id ? (
                    <span className="piano-studio__confirm">
                      Delete?
                      <button type="button" onClick={() => remove(r.id)} aria-label="Confirm delete"><Icon name="trash" /></button>
                      <button type="button" onClick={() => setDeleting(null)} aria-label="Cancel delete"><Icon name="close" /></button>
                    </span>
                  ) : (
                    <button type="button" onClick={() => setDeleting(r.id)} aria-label={`Delete ${title}`}><Icon name="trash" /></button>
                  ))}
                </>
              )}
              {playing === r.id && <audio className="piano-studio__room-player" controls controlsList="nodownload noplaybackrate" autoPlay src={DaysideMediaPath(`${API}/${r.id}/audio`)} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function RoomRecordingsShape() {
  return <section className="piano-studio__room" aria-hidden="true">
    <div className="piano-studio__head"><h3>The room</h3></div>
    <ListShape className="piano-studio__takes" count={3} trailing />
  </section>;
}
