/**
 * One SVG icon per channel (kiosk standard: SVG, never emoji). Stroke icons
 * on a 24-unit grid, drawn in `currentColor`.
 */
import React from 'react';

const Svg = ({ size = 24, children, className, title }) => (
  <svg
    className={className}
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    role={title ? 'img' : undefined}
    aria-hidden={title ? undefined : 'true'}
    aria-label={title}
    focusable="false"
  >
    {children}
  </svg>
);

const SPEAKER = <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />;

const PATHS = {
  master: (
    <>
      {SPEAKER}
      <path d="M15.5 8.5a5 5 0 0 1 0 7" />
      <path d="M18.5 5.5a9 9 0 0 1 0 13" />
    </>
  ),
  video: (
    <>
      <rect x="2" y="4" width="20" height="14" rx="2" />
      <polygon points="10 8 15 11 10 14 10 8" />
      <path d="M8 21h8" />
    </>
  ),
  music: (
    <>
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </>
  ),
  background: (
    <>
      <path d="M2 8c2.5-2.5 5-2.5 7.5 0s5 2.5 7.5 0 3.5-2 5-1" />
      <path d="M2 13c2.5-2.5 5-2.5 7.5 0s5 2.5 7.5 0 3.5-2 5-1" />
      <path d="M2 18c2.5-2.5 5-2.5 7.5 0s5 2.5 7.5 0 3.5-2 5-1" />
    </>
  ),
  effects: (
    <>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </>
  ),
  games: (
    <>
      <rect x="2" y="6" width="20" height="12" rx="4" />
      <path d="M6 12h4" />
      <path d="M8 10v4" />
      <circle cx="15" cy="13" r="1" />
      <circle cx="18" cy="11" r="1" />
    </>
  ),
  instrument: (
    <>
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="M7 20v-6" />
      <path d="M12 20v-6" />
      <path d="M17 20v-6" />
      <path d="M5.5 4v10h3V4" />
      <path d="M15.5 4v10h3V4" />
    </>
  ),
  voice: (
    <>
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <path d="M12 19v3" />
    </>
  ),
};

const MUTED = (
  <>
    {SPEAKER}
    <path d="M22 9l-6 6" />
    <path d="M16 9l6 6" />
  </>
);

/** A channel's icon; a muted channel shows the struck-out speaker. */
export function ChannelIcon({ channel, muted = false, size = 24, className }) {
  return <Svg size={size} className={className}>{muted ? MUTED : (PATHS[channel] ?? PATHS.master)}</Svg>;
}

export const MinusIcon = ({ size = 24 }) => <Svg size={size}><path d="M5 12h14" /></Svg>;
export const PlusIcon = ({ size = 24 }) => <Svg size={size}><path d="M5 12h14" /><path d="M12 5v14" /></Svg>;
export const CloseIcon = ({ size = 24 }) => <Svg size={size}><path d="M18 6L6 18" /><path d="M6 6l12 12" /></Svg>;
export const LockIcon = ({ size = 24 }) => (
  <Svg size={size}><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></Svg>
);
