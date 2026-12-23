// frontend/src/modules/LiveStream/ChannelList.jsx
import React, { useState, useEffect, useCallback } from 'react';
import { DaysideAPI } from "../../../../frontend/src/lib/api.mjs";
import DJBoard from "./DJBoard.jsx";
import "./LiveStream.scss";

const STATUS_WORDS = { playing: 'Playing', idle: 'On, nothing playing', off: 'Off' };
const fileName = (file) => file.split('/').pop();
const channelPath = (name) => `/api/v1/livestream/${encodeURIComponent(name)}`;

const ChannelList = () => {
  const [channels, setChannels] = useState(null);
  const [selectedChannel, setSelectedChannel] = useState(null);
  const [newName, setNewName] = useState('');
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const data = await DaysideAPI('/api/v1/livestream/channels');
      setChannels(data.channels || []);
      setProblem(null);
    } catch {
      setProblem('The channels could not be read. Try again in a moment.');
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const run = async (work, words) => {
    setBusy(true);
    try {
      await work();
      await refresh();
      return true;
    } catch {
      setProblem(words);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const start = (name) => run(() => DaysideAPI('/api/v1/livestream/channels', { name }, 'POST'), `${name} could not be started.`);

  const createChannel = async () => {
    const name = newName.trim();
    if (name && await start(name)) setNewName('');
  };

  const remove = (channel) => run(() => DaysideAPI(channelPath(channel.name), {}, 'DELETE'),
    `${channel.name} could not be ${channel.saved ? 'turned off' : 'deleted'}.`);

  if (selectedChannel) {
    return <DJBoard channel={selectedChannel} onBack={() => { setSelectedChannel(null); refresh(); }} />;
  }

  return (
    <div className="livestream-channels">
      {problem && <p className="channel-note" role="alert">{problem}</p>}
      {channels?.length === 0 && (
        <p className="channel-note">No channels yet. A channel is a small radio station for the house: name one below to start it.</p>
      )}
      {(channels ?? []).map(ch => {
        const off = ch.status === 'off';
        return (
          <div key={ch.name} className="channel-card" data-off={off || undefined}>
            <div className="channel-info">
              <div className="channel-name">{ch.name}</div>
              {ch.description && <div className="channel-status">{ch.description}</div>}
              <div className="channel-status">{STATUS_WORDS[ch.status] ?? ch.status}{ch.activeProgram ? ` — ${ch.activeProgram}` : ''}</div>
              {ch.currentTrack && <div className="channel-track">{fileName(ch.currentTrack)}</div>}
            </div>
            {!off && <div className="channel-listeners">{ch.listenerCount === 1 ? '1 listener' : `${ch.listenerCount} listeners`}</div>}
            {off
              ? <button type="button" className="channel-action" disabled={busy} onClick={() => start(ch.name)}>Start</button>
              : (
                <>
                  <button type="button" className="channel-action" onClick={() => setSelectedChannel(ch.name)}>Open</button>
                  <button type="button" className="channel-delete" disabled={busy} onClick={() => remove(ch)}>{ch.saved ? 'Turn off' : 'Delete'}</button>
                </>
              )}
          </div>
        );
      })}

      <div className="create-channel">
        <input
          value={newName}
          onChange={e => setNewName(e.target.value)}
          placeholder="New channel name..."
          aria-label="New channel name"
          onKeyDown={e => e.key === 'Enter' && createChannel()}
        />
        <button type="button" disabled={busy} onClick={createChannel}>Create</button>
      </div>
    </div>
  );
};

export default ChannelList;
