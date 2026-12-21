import React from 'react';

// Original fingerprint glyph, authored for Dayside Station. The nested open
// loops are drawn here and do not reuse an imported SVG path.
export default function FingerprintIcon({ size = '1em', ...rest }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <path d="M12 3.25a8.75 8.75 0 0 0-8.75 8.75v1.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M12 6.1a5.9 5.9 0 0 0-5.9 5.9v2.1c0 2.05.48 3.9 1.38 5.4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M12 8.95a3.05 3.05 0 0 0-3.05 3.05v2.2c0 2.55.73 4.7 2.1 6.55" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M12 11.8v2.05c0 2.4.72 4.35 2.12 5.95" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M14.95 21.2c-1.3-2.05-1.9-4.4-1.9-7.35v-1.1a1.05 1.05 0 0 1 2.1 0v1.1c0 1.55.24 2.9.73 4.08" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M17.25 4.7a8.65 8.65 0 0 0-3.5-1.35M18.8 6.15a8.7 8.7 0 0 1 2 5.85v1.15c0 1.02.1 1.95.3 2.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}
