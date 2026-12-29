import { useState } from 'react';
import './identity.scss';

// The household's stand-in portrait, the same one Fitness and Gratitude show.
const HOUSE_PICTURE = '/api/v1/static/img/users/user';

/**
 * Round avatar: the person's own picture, or the house picture when they
 * have none or it fails to load. It never draws initials.
 * Requests a server-resized variant (`?w=`, static router): avatars render at
 * about 2.5rem, so the full-resolution portrait wastes bandwidth and aliases
 * on the downscale. `size` is the requested pixel width (twice the largest
 * on-screen use).
 */
export default function ProfileAvatar({ id, name, size = 96 }) {
  // The pictures that failed, not a flag: the next person gets their own try.
  const [failed, setFailed] = useState([]);
  const candidates = [id && `/api/v1/static/img/users/${id}?w=${size}`, `${HOUSE_PICTURE}?w=${size}`];
  const src = candidates.find(candidate => candidate && !failed.includes(candidate));
  if (!src) return <span className="piano-avatar" />;
  return <img className="piano-avatar" src={src} alt={name} onError={() => setFailed(previous => [...previous, src])} />;
}
