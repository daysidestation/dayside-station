import { useState } from 'react';
import './identity.scss';

/**
 * Round avatar — user image, falling back to initials on a colour from the id.
 * Requests a server-resized variant (`?w=`, static router) — avatars render at
 * ~2.5rem, so shipping the full-resolution portrait wastes bandwidth and
 * aliases on the downscale. `size` is the requested pixel width (2× the
 * largest on-screen use).
 */
export default function ProfileAvatar({ id, name, size = 96, showInitialsWhileLoading = false }) {
  // The picture that failed, not a flag: the next person gets their own try.
  const [failedSrc, setFailedSrc] = useState(null);
  const [loadedSrc, setLoadedSrc] = useState(null);
  const initials = (name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const src = id ? `/api/v1/static/img/users/${id}?w=${size}` : null;
  if (!src || failedSrc === src) {
    return <span className="piano-avatar piano-avatar--fallback" data-initials={initials}>{initials}</span>;
  }
  if (showInitialsWhileLoading) {
    return (
      <span className="piano-avatar piano-avatar--fallback piano-avatar--loading">
        <span aria-hidden="true">{initials}</span>
        <img src={src} alt={name} data-loaded={loadedSrc === src}
          onLoad={() => setLoadedSrc(src)} onError={() => setFailedSrc(src)} />
      </span>
    );
  }
  return <img className="piano-avatar" src={src} alt={name} onError={() => setFailedSrc(src)} />;
}
