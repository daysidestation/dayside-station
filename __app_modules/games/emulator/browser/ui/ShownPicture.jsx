import React, { useState } from 'react';

/** A picture that may not exist: when its address has none, `fallback` stands there, never a broken image. */
export function ShownPicture({ src, className, fallback = null }) {
  const [missing, setMissing] = useState(null);
  if (!src || missing === src) return fallback;
  return <img src={src} alt="" className={className} onError={() => setMissing(src)} />;
}
