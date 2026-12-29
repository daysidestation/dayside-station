import { useEffect, useRef } from 'react';
import { subscribeTopic } from './ws.js';

// Asking again replays cached state. Keep each listener until its device
// leaves the roster, even when a refresh reorders or recreates the rows.
export function useDeviceTopics(deviceIds, topicFor, receive) {
  const active = useRef(new Map());
  const latest = useRef(receive);
  useEffect(() => {
    latest.current = receive;
    const wanted = new Map();
    for (const id of deviceIds) {
      if (typeof id === 'string' && id.trim() && id !== '*') wanted.set(topicFor(id), id);
    }
    for (const [topic, stop] of active.current) {
      if (wanted.has(topic)) continue;
      stop();
      active.current.delete(topic);
    }
    for (const [topic, id] of wanted) {
      if (active.current.has(topic)) continue;
      const stop = subscribeTopic(topic, message => {
        if (message.deviceId != null && message.deviceId !== id) return;
        latest.current(message, id);
      });
      active.current.set(topic, stop);
    }
  });
  useEffect(() => {
    const listeners = active.current;
    return () => {
      for (const stop of listeners.values()) stop();
      listeners.clear();
    };
  }, []);
}
