import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { GridShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
// frontend/src/modules/LiveStream/DJBoard.jsx
import React, { useState, useEffect, useCallback } from 'react';
import { DaysideAPI } from "../../../../frontend/src/lib/api.mjs";
import ProgramStatus from "./ProgramStatus.jsx";

const DJBoard = ({ channel, onBack }) => {
  const [status, setStatus] = useState(null);
  const path = `/api/v1/livestream/${encodeURIComponent(channel)}`;

  const refresh = useCallback(async () => {
    try {
      const data = await DaysideAPI(path);
      setStatus(data);
    } catch (err) {
      console.error('DJBoard refresh error:', err.message);
    }
  }, [path]);

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    let ws;
    try {
      ws = new WebSocket(`${proto}://${location.host}/ws`);
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'bus_command', action: 'subscribe', topics: [`livestream:${channel}`] }));
      };
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.topic === `livestream:${channel}`) setStatus(msg);
        } catch {}
      };
    } catch (err) {
      console.error('DJBoard WebSocket error:', err.message);
    }
    return () => ws?.close();
  }, [channel]);

  const queueFile = async (file) => {
    if (!file) return;
    await DaysideAPI(`${path}/queue`, { files: [file] }, 'POST');
    refresh();
  };

  const forcePlay = async (file) => {
    await DaysideAPI(`${path}/force`, { file }, 'POST');
    refresh();
  };

  const skip = async () => {
    await DaysideAPI(`${path}/skip`, {}, 'POST');
    refresh();
  };

  const stop = async () => {
    await DaysideAPI(`${path}/stop`, {}, 'POST');
    refresh();
  };

  const removeFromQueue = async (index) => {
    await DaysideAPI(`${path}/queue/${index}`, {}, 'DELETE');
    refresh();
  };

  if (!status) return <div className="djboard"><DataSlot componentId="DJBoard" regionId="content" name="soundboard" outcome="loading"
    placeholder={DJBoardShape} role="status" aria-label="Loading soundboard" /></div>;

  const soundboard = status.soundboard || [];

  return (
    <div className="djboard">
      <div className="djboard-soundboard">
        <button className="back-btn" onClick={onBack}>Back to channels</button>

        {soundboard.length > 0 && (
          <div className="soundboard-grid">
            {soundboard.map((btn, i) => (
              <button
                key={i}
                className="sound-btn"
                onClick={() => btn.force ? forcePlay(btn.file) : queueFile(btn.file)}
              >
                {btn.label}
              </button>
            ))}
          </div>
        )}

        <div className="transport">
          <button onClick={stop}>Stop</button>
          <button onClick={skip}>Skip</button>
          <button onClick={() => queueFile(prompt('File path:'))}>+ Add</button>
        </div>

        <ProgramStatus channel={channel} status={status} onUpdate={refresh} />
      </div>

      <div className="djboard-queue">
        {status.currentTrack ? (
          <div className="now-playing">
            <div className="track-name">Now: {status.currentTrack.split('/').pop()}</div>
          </div>
        ) : (
          <div className="now-playing">
            <div className="track-name">Nothing playing</div>
          </div>
        )}

        {status.queue?.map((file, i) => (
          <div key={i} className="queue-item">
            <span>{i + 1}. {file.split('/').pop()}</span>
            <button className="remove-btn" onClick={() => removeFromQueue(i)}>x</button>
          </div>
        ))}
      </div>
    </div>
  );
};

export default DJBoard;

function DJBoardShape() {
  return <GridShape count={8} min="8em" ratio="1 / 1" detail={false} />;
}
