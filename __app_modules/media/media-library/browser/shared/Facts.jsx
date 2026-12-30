// shared/Facts.jsx
// A line of facts ("19 min left · Living Room TV"): it breaks between facts and never inside
// one, and where it breaks no separator is left hanging at the end or the start of a line.
import React from 'react';
import './Facts.scss';

/** `children` stand after the last fact, on its line. */
export function Facts({ line, children = null }) {
  if (typeof line !== 'string' || !line.includes(' · ')) return <>{line}{children}</>;
  return (
    <span className="media-facts">
      {line.split(' · ').map((part, i) => (
        <span key={i} className="media-fact">{i > 0 && <span className="media-fact__sep">{' · '}</span>}{part}</span>
      ))}
      {children}
    </span>
  );
}

export default Facts;
