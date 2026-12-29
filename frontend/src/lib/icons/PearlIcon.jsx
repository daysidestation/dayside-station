/**
 * PearlIcon — a loose pearl: flat circles stacked toward the light, a cool
 * underside, a blush and one highlight.
 *
 * `finish` says how well the pearl was won, in the colours the coins and the
 * diamond already have (bronze | silver | gold | diamond); null is the plain
 * pearl. A diamond finish also carries a spark, so it does not rest on colour.
 *
 * No gradients and no ids (the label is an `aria-label`), so it can repeat freely.
 */
const FINISHES = {
  plain: { edge: '#b9a9b8', sheen: '#cfe3ee', body: '#eadfe6', blush: '#f6cfd6', glow: '#fbf6f3' },
  bronze: { edge: '#8a4a22', sheen: '#b06a3a', body: '#c98350', blush: '#e2a06f', glow: '#efc09a' },
  silver: { edge: '#5f6873', sheen: '#8b96a3', body: '#a9b2bd', blush: '#c6cdd6', glow: '#e3e8ed' },
  gold: { edge: '#b9770a', sheen: '#dd9a17', body: '#f2b632', blush: '#fbd166', glow: '#ffe9a6' },
  diamond: { edge: '#6fa9c9', sheen: '#9bd0e8', body: '#c4e6f5', blush: '#dcf3fb', glow: '#f7fdff' },
};

export default function PearlIcon({ size = '1em', finish = null, label = null, className = '' }) {
  const tone = FINISHES[finish] ?? FINISHES.plain;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 128 128"
      className={`pearl-icon${className ? ` ${className}` : ''}`}
      data-finish={FINISHES[finish] ? finish : undefined}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true', focusable: 'false' })}
    >
      <circle cx="64" cy="64" r="54" fill={tone.edge} />
      <circle cx="62" cy="61" r="50" fill={tone.sheen} />
      <circle cx="60" cy="57" r="45" fill={tone.body} />
      <circle cx="57" cy="53" r="37" fill={tone.blush} />
      <circle cx="53" cy="48" r="27" fill={tone.glow} />
      <ellipse cx="45" cy="38" rx="11" ry="7" fill="#ffffff" transform="rotate(-35 45 38)" />
      {finish === 'diamond' && <path d="M104 6l5 15l15 5l-15 5l-5 15l-5-15l-15-5l15-5z" fill="#ffffff" stroke="#6fa9c9" strokeWidth="3" strokeLinejoin="round" />}
    </svg>
  );
}
