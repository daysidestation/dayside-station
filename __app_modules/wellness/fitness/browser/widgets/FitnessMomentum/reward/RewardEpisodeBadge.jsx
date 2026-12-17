// RewardEpisodeBadge.jsx — the TV badge on a child's Momentum card: today's
// reward episode is earned (available) or picked and not finished (claimed).
// Any other state draws nothing. A real button, so touch and a pad's focus
// both reach it.
import React from 'react';
import './RewardEpisode.scss';

const SHOWN = new Set(['available', 'claimed']);

/** A TV; picked-and-unfinished puts a play mark on its screen. */
function TvGlyph({ playing }) {
  return (
    <svg className="reward-badge__tv" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M8 2.5l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="2.5" y="6.5" width="19" height="14" rx="2.5" fill="none" stroke="currentColor" strokeWidth="2.2" />
      {playing && <path d="M10 10v7l5.5-3.5z" fill="currentColor" />}
    </svg>
  );
}

export function rewardBadgeShown(status) {
  return SHOWN.has(status?.state);
}

/**
 * @param {{ status: {state: string}|null|undefined, name?: string, onOpen: () => void }} props
 */
export default function RewardEpisodeBadge({ status, name = '', onOpen }) {
  if (!rewardBadgeShown(status)) return null;
  const claimed = status.state === 'claimed';
  const label = claimed
    ? `Finish today's episode${name ? `, ${name}` : ''}`
    : `Watch today's episode${name ? `, ${name}` : ''}`;
  return (
    <button
      type="button"
      className={`reward-badge${claimed ? ' is-claimed' : ''}`}
      aria-label={label}
      data-pad-default="1"
      onClick={onOpen}
    >
      <TvGlyph playing={claimed} />
    </button>
  );
}
