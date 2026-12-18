// Session-history poster for Reflex Ball runs: the ball on its stand, struck.
export default function ReflexBallPoster(props) {
  return <svg viewBox="0 0 120 160" width="100%" height="100%" fill="currentColor" role="img" aria-label="Reflex Ball run" {...props}>
    <circle cx="60" cy="52" r="30"/>
    <rect x="56" y="82" width="8" height="52"/>
    <rect x="34" y="134" width="52" height="10"/>
    <path d="M10 46h18v6H10zM6 60h20v6H6zM12 74h16v6H12z" opacity=".6"/>
  </svg>;
}
