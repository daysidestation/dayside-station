// What a listener on Devices hears when a device starts, pauses or stops: one sentence for each change, whoever made it.
import React, { useEffect, useRef, useState } from 'react';
import { useSpokenFor } from '../shell/spokenFor.js';

const WORDS = {
  playing: (name, title) => (title ? `${name}: playing ${title}` : `${name}: playing`),
  paused: (name) => `${name}: paused`,
  inUse: (name) => `${name}: in use`,
  stopped: (name) => `${name}: stopped`,
};

/**
 * @param {Map<string, string>} before what each device was doing when last known; brought up to date here
 * @param {{ id: string, name: string, now: { kind: string, sure: boolean, title: string|null }|null }[]} devices
 * @param {string|null} spokenFor the device the bar at the bottom speaks for, except that it stopped: then the bar is gone
 * @returns {string} what is new, or '' for nothing. The first look at a device is not a change, nor is a silence.
 */
export function changesIn(before, devices, spokenFor = null) {
  const said = [];
  for (const { id, name, now } of devices) {
    if (now && !now.sure) continue;
    const kind = now?.kind ?? 'stopped';
    const was = before.get(id);
    before.set(id, kind);
    if (was === undefined || was === kind || (spokenFor === id && kind !== 'stopped')) continue;
    said.push(WORDS[kind](name, now?.title));
  }
  return said.join('. ');
}

/** `known`: false while the house is out of touch, when nothing said of a device is news. */
export function ChangesSaid({ devices, known }) {
  const before = useRef(new Map());
  const spokenFor = useSpokenFor();
  // Counted, so the same words again are new words on the page: a listener hears each stop, not only the first.
  const [news, setNews] = useState({ words: '', count: 0 });
  useEffect(() => {
    const said = known ? changesIn(before.current, devices, spokenFor) : '';
    if (said) setNews(({ count }) => ({ words: said, count: count + 1 }));
  });
  return <span className="media-sr-only" role="status" data-testid="fleet-changes"><span key={news.count}>{news.words}</span></span>;
}
